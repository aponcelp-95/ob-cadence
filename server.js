import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

import { q, one, rows, tx, pool } from './lib/db.js';
import { metricLabel, metricBaseline, metricTarget } from './lib/metrics.js';
import { delta, vsTargets, num } from './lib/insights.js';
import {
  getWeeks, getWeek, getReps, getSegments, getFlagsByRep, loadValues,
  buildSegmentMonth, buildInsights, buildRepView, buildTrends,
  getActionItems, getReferenceNotes, getMeetingNote, getEditTrail,
  buildGapReport, monthWeeksFor, getMetrics, getRepAliases, clearMetricCache,
  buildAnomalyView, buildDataRows,
} from './lib/queries.js';
import { ANOMALY_KINDS } from './lib/anomalies.js';
import { resolveQuestion, askClaude, EXAMPLE_QUESTIONS } from './lib/ask.js';
import { seed } from './db/seed.js';
import {
  segmentMonthToNotion, monthPreamble,
} from './lib/notion-export.js';
import * as V from './views/pages.js';
import { setAssetVersions } from './views/layout.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.static(path.join(here, 'public'), { maxAge: '1h' }));

// Apply the schema on boot. Every statement is CREATE TABLE / INDEX IF NOT
// EXISTS, so this is idempotent and safe to run on every start — it means a
// fresh database needs no shell access to become usable.
// Hash the static assets once so their URLs change whenever they do. Cheap at
// boot, and it makes the one-hour cache safe instead of dangerous.
async function hashAssets() {
  const short = async (file) => {
    try {
      const buf = await readFile(path.join(here, 'public', file));
      return createHash('sha1').update(buf).digest('hex').slice(0, 10);
    } catch {
      return '';
    }
  };
  const [css, js] = await Promise.all([short('app.css'), short('app.js')]);
  setAssetVersions({ css, js });
  console.log(`Assets: app.css@${css || 'unhashed'} app.js@${js || 'unhashed'}`);
}

async function ensureSchema() {
  try {
    const sql = await readFile(path.join(here, 'db', 'schema.sql'), 'utf8');
    await pool.query(sql);
    const r = await one(`SELECT count(*)::int AS n FROM weeks`);
    console.log(
      r?.n ? `Schema ready (${r.n} weeks present).` : 'Schema ready — no data yet, import a dataset.'
    );
    return true;
  } catch (err) {
    console.error('Could not apply schema on boot:', err.message);
    return false;
  }
}

// True when the schema exists but nothing has been seeded.
async function isEmpty() {
  try {
    const r = await one(`SELECT count(*)::int AS n FROM weeks`);
    return !r || r.n === 0;
  } catch {
    return true;
  }
}

const LATEST = async () => {
  // Default to the most recent week that has any data, else the latest week.
  const ws = await getWeeks();
  if (!ws.length) return null;
  const withData = await rows(
    `SELECT DISTINCT week_id FROM rep_values
     UNION SELECT DISTINCT week_id FROM team_values`
  );
  const ids = new Set(withData.map((r) => r.week_id));
  const populated = ws.filter((w) => ids.has(w.id));
  return populated.length ? populated[populated.length - 1] : ws[ws.length - 1];
};

async function resolveWeek(req) {
  if (req.query.week) {
    const w = await getWeek(Number(req.query.week));
    if (w) return w;
  }
  return LATEST();
}

function wrap(fn) {
  return (req, res, next) => fn(req, res, next).catch(next);
}

// Returns true (and renders the empty state) when there is no week to work
// with. Belt and braces: the middleware below normally catches this first.
function noWeek(res, week) {
  if (week) return false;
  res.send(V.emptyPage());
  return true;
}

// Until a dataset is imported there is nothing to render, so say so plainly
// instead of throwing on the first missing row. Checked once, then cached.
let seeded = false;
const EMPTY_EXEMPT = new Set(['/healthz', '/import', '/api/import']);
const GUARD_DISABLED = process.env.SKIP_EMPTY_GUARD === '1';
app.use(async (req, res, next) => {
  if (GUARD_DISABLED || seeded || EMPTY_EXEMPT.has(req.path)) return next();
  try {
    if (await isEmpty()) return res.send(V.emptyPage());
  } catch {
    return next();
  }
  seeded = true;
  next();
});

// ------------------------------------------------------------------- health

app.get('/healthz', wrap(async (_req, res) => {
  const r = await one('SELECT 1 AS ok');
  res.json({ ok: r?.ok === 1, ts: new Date().toISOString() });
}));

// --------------------------------------------------------------------- home

app.get('/', wrap(async (req, res) => {
  const weeks = await getWeeks();
  const current = await resolveWeek(req);
  if (noWeek(res, current)) return;

  const [segments, reps] = await Promise.all([getSegments(), getReps()]);
  const { repValues } = await loadValues([current.id]);

  let filled = 0;
  const metricsWithData = new Set();
  for (const [k, v] of repValues) {
    if (!k.startsWith(`${current.id}|`)) continue;
    if (num(v) === null) continue;
    filled++;
    metricsWithData.add(k.split('|')[2]);
  }

  const [openItems, anom, gapReport] = await Promise.all([
    getActionItems(),
    buildAnomalyView({ weekId: current.id }),
    buildGapReport({ weekId: current.id }),
  ]);

  res.send(
    V.dashboardPage({
      weeks, current,
      stats: {
        filled,
        possible: (await getMetrics()).length * segments.length * reps.length,
        metricsWithData: metricsWithData.size,
      },
      openActions: openItems.filter((a) => a.status !== 'Done').length,
      gapsCount: gapReport.blockedAndEmpty.length,
      anomalies: anom.anomalies,
    })
  );
}));

// --------------------------------------------------------------------- fill

app.get('/fill', wrap(async (req, res) => {
  const weeks = await getWeeks();
  const week = await resolveWeek(req);
  if (noWeek(res, week)) return;
  const segments = await getSegments();
  const segmentCode = req.query.segment || segments[0].code;

  const data = await buildSegmentMonth({ segmentCode, month: week.month });

  res.send(
    V.fillPage({
      week, weeks,
      segment: data.segment,
      segments,
      grids: data.grids,
      stuckRows: data.stuckRows,
      monthWeeks: data.monthWeeks,
      editable: true,
    })
  );
}));

// ---------------------------------------------------------------- save cell

app.post('/api/value', wrap(async (req, res) => {
  const { scope, week, segment, metric, rep, by } = req.body ?? {};
  if (!scope || !week || !segment) {
    return res.status(400).json({ error: 'scope, week and segment are required' });
  }

  const wk = await getWeek(Number(week));
  if (!wk) return res.status(404).json({ error: 'unknown week' });
  const afterSubmit = Boolean(wk.submitted_at);

  const raw = req.body.value;
  const parsed =
    raw === undefined || raw === null || raw === '' || raw === '—' || raw === '-'
      ? null
      : Number(String(raw).replace(/[%,\s]/g, ''));
  if (parsed !== null && Number.isNaN(parsed)) {
    return res.status(400).json({ error: `"${raw}" is not a number` });
  }

  await tx(async (c) => {
    if (scope === 'stuck') {
      const prev = await c.query(
        `SELECT note FROM stuck_accounts WHERE week_id=$1 AND segment_code=$2 AND rep_id=$3`,
        [wk.id, segment, rep]
      );
      await c.query(
        `INSERT INTO stuck_accounts (week_id,segment_code,rep_id,note,filled_by)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (week_id,segment_code,rep_id)
         DO UPDATE SET note=EXCLUDED.note, filled_by=EXCLUDED.filled_by, filled_at=now()`,
        [wk.id, segment, rep, req.body.note ?? '', by ?? null]
      );
      await c.query(
        `INSERT INTO value_edits (week_id,segment_code,rep_id,scope,old_note,new_note,after_submit,edited_by)
         VALUES ($1,$2,$3,'stuck',$4,$5,$6,$7)`,
        [wk.id, segment, rep, prev.rows[0]?.note ?? null, req.body.note ?? '', afterSubmit, by ?? null]
      );
    } else if (scope === 'team') {
      const prev = await c.query(
        `SELECT value FROM team_values WHERE week_id=$1 AND segment_code=$2 AND metric_key=$3`,
        [wk.id, segment, metric]
      );
      await c.query(
        `INSERT INTO team_values (week_id,segment_code,metric_key,value,filled_by)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (week_id,segment_code,metric_key)
         DO UPDATE SET value=EXCLUDED.value, filled_by=EXCLUDED.filled_by, filled_at=now()`,
        [wk.id, segment, metric, parsed, by ?? null]
      );
      await c.query(
        `INSERT INTO value_edits (week_id,segment_code,metric_key,scope,old_value,new_value,after_submit,edited_by)
         VALUES ($1,$2,$3,'team',$4,$5,$6,$7)`,
        [wk.id, segment, metric, prev.rows[0]?.value ?? null, parsed, afterSubmit, by ?? null]
      );
    } else {
      const prev = await c.query(
        `SELECT value FROM rep_values WHERE week_id=$1 AND segment_code=$2 AND metric_key=$3 AND rep_id=$4`,
        [wk.id, segment, metric, rep]
      );
      await c.query(
        `INSERT INTO rep_values (week_id,segment_code,metric_key,rep_id,value,filled_by)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (week_id,segment_code,metric_key,rep_id)
         DO UPDATE SET value=EXCLUDED.value, filled_by=EXCLUDED.filled_by, filled_at=now()`,
        [wk.id, segment, metric, rep, parsed, by ?? null]
      );
      await c.query(
        `INSERT INTO value_edits (week_id,segment_code,metric_key,rep_id,scope,old_value,new_value,after_submit,edited_by)
         VALUES ($1,$2,$3,$4,'rep',$5,$6,$7,$8)`,
        [wk.id, segment, metric, rep, prev.rows[0]?.value ?? null, parsed, afterSubmit, by ?? null]
      );
    }

    if (afterSubmit) {
      await c.query(`UPDATE weeks SET edited_after_submit = TRUE WHERE id = $1`, [wk.id]);
    }
  });

  res.json({ ok: true, afterSubmit });
}));

// ------------------------------------------------------------ submit/reopen

app.post('/week/:id/submit', wrap(async (req, res) => {
  await q(
    `UPDATE weeks SET submitted_at = now(), submitted_by = $2,
            reopened_at = NULL, edited_after_submit = FALSE
      WHERE id = $1`,
    [req.params.id, req.body.by || null]
  );
  res.redirect(`/insights?week=${req.params.id}`);
}));

app.post('/week/:id/reopen', wrap(async (req, res) => {
  await q(`UPDATE weeks SET submitted_at = NULL, reopened_at = now() WHERE id = $1`, [
    req.params.id,
  ]);
  res.redirect(`/fill?week=${req.params.id}`);
}));

app.post('/week/:id/note', wrap(async (req, res) => {
  await q(
    `INSERT INTO meeting_notes (week_id, body, attendees) VALUES ($1,$2,$3)
     ON CONFLICT (week_id) DO UPDATE SET body=EXCLUDED.body,
       attendees=EXCLUDED.attendees, updated_at=now()`,
    [req.params.id, req.body.body ?? '', req.body.attendees ?? '']
  );
  res.redirect(`/insights?week=${req.params.id}`);
}));

// ----------------------------------------------------------------- insights

app.get('/insights', wrap(async (req, res) => {
  const week = await resolveWeek(req);
  if (noWeek(res, week)) return;
  const ins = await buildInsights({ weekId: week.id });
  const [meetingNote, editTrail, anom] = await Promise.all([
    getMeetingNote(week.id),
    getEditTrail(week.id),
    buildAnomalyView({ weekId: week.id }),
  ]);

  // Attach weekId so agenda links can deep-link into the grid.
  for (const item of ins.agenda) item.weekId = week.id;

  res.send(
    V.insightsPage({
      week, weeks: ins.weeks,
      agenda: ins.agenda,
      highlights: ins.highlights,
      lowlights: ins.lowlights,
      teamMoves: ins.teamMoves,
      coverage: ins.coverage,
      meetingNote, editTrail,
      anomalies: anom.anomalies,
      anomalySummary: anom.summary,
      anomalyKinds: ANOMALY_KINDS,
    })
  );
}));

// ---------------------------------------------------------------------- ask

app.get('/ask', wrap(async (req, res) => {
  const week = await resolveWeek(req);
  if (noWeek(res, week)) return;
  const weeks = await getWeeks();
  const question = (req.query.q ?? '').toString().trim();

  const view = await buildAnomalyView({ weekId: week.id });
  const aliases = await getRepAliases();
  const ctx = { ...view, aliases, week };

  let result = null;
  let llm = null;
  if (question) {
    result = resolveQuestion(question, ctx);
    if (!result) {
      const out = await askClaude(question, ctx);
      llm = out.available ? out : null;
    }
  }

  res.send(
    V.askPage({
      week, weeks, question, result, llm,
      examples: EXAMPLE_QUESTIONS,
      llmAvailable: Boolean(process.env.ANTHROPIC_API_KEY),
    })
  );
}));

// --------------------------------------------------------------------- data

function dataFilters(req) {
  return {
    month: (req.query.month ?? '').toString() || null,
    week: (req.query.week ?? '').toString() || null,
    segment: (req.query.segment ?? '').toString() || null,
    metric: (req.query.metric ?? '').toString() || null,
    rep: (req.query.rep ?? '').toString() || null,
    scope: (req.query.scope ?? '').toString() || null,
  };
}

app.get('/data', wrap(async (req, res) => {
  const filters = dataFilters(req);
  const [allWeeks, segments, reps, metrics] = await Promise.all([
    getWeeks(), getSegments(), getReps(), getMetrics(),
  ]);
  const months = [...new Set(allWeeks.map((w) => w.month))].sort();

  const { rows: dataRows, truncated } = await buildDataRows({
    month: filters.month, weekId: filters.week, segment: filters.segment,
    metric: filters.metric, rep: filters.rep, scope: filters.scope,
  });

  const qs = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v)
  ).toString();

  res.send(
    V.dataPage({
      rows: dataRows, truncated, filters, months, segments, metrics, reps,
      weeks: allWeeks, queryString: qs,
    })
  );
}));

app.get('/data.csv', wrap(async (req, res) => {
  const filters = dataFilters(req);
  const { rows: dataRows } = await buildDataRows({
    month: filters.month, weekId: filters.week, segment: filters.segment,
    metric: filters.metric, rep: filters.rep, scope: filters.scope,
    limit: 100000,
  });

  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['month', 'week', 'segment', 'metric', 'level', 'value', 'note', 'entered_by', 'entered_at'];
  const body = dataRows.map((r) =>
    [r.month, r.week, r.segment, r.metric, r.rep ?? 'TEAM', r.value, r.note, r.filled_by, r.filled_at]
      .map(esc)
      .join(',')
  );

  res.type('text/csv')
    .set('Content-Disposition', 'attachment; filename="ob-cadence-data.csv"')
    .send([header.join(','), ...body].join('\n'));
}));

// --------------------------------------------------------------------- team

app.get('/team', wrap(async (req, res) => {
  const allWeeks = await getWeeks();
  const months = [...new Set(allWeeks.map((w) => w.month))].sort();
  const month = req.query.month && months.includes(req.query.month)
    ? req.query.month
    : months[months.length - 1];
  if (!month) return res.send(V.emptyPage());

  const segments = await getSegments();
  const weeks = await monthWeeksFor(month);
  const { teamValues } = await loadValues(weeks.map((w) => w.id));

  const teamMetrics = await getMetrics();
  const table = {};
  for (const seg of segments) {
    table[seg.code] = teamMetrics.map((metric) => {
      const series = weeks.map((w) => ({
        label: w.label,
        value: teamValues.get(`${w.id}|${seg.code}|${metric.key}`) ?? null,
      }));
      const cells = series.map((s, i) => ({
        ...s,
        delta: i > 0 ? delta(metric, series[i - 1].value, s.value) : delta(metric, null, null),
      }));
      const lastVal = [...series].reverse().find((s) => num(s.value) !== null)?.value ?? null;
      const t = vsTargets(metric, seg.code, lastVal);
      return {
        metric,
        label: metricLabel(metric, seg.code),
        cells,
        baseline: metricBaseline(metric, seg.code),
        target: metricTarget(metric, seg.code),
        status: t.target ? t.target.meets : null,
      };
    });
  }

  res.send(V.teamPage({ month, months, segments, weeks, table }));
}));

// --------------------------------------------------------------------- reps

app.get('/reps', wrap(async (_req, res) => {
  const [reps, flagsByRep] = await Promise.all([getReps(), getFlagsByRep()]);
  res.send(V.repsListPage({ reps, flagsByRep }));
}));

app.get('/rep/:id', wrap(async (req, res) => {
  const allWeeks = await getWeeks();
  const months = [...new Set(allWeeks.map((w) => w.month))].sort();
  const month = req.query.month && months.includes(req.query.month)
    ? req.query.month
    : months[months.length - 1];
  if (!month) return res.send(V.emptyPage());

  const view = await buildRepView({ repId: Number(req.params.id), month });
  res.send(V.repPage({ ...view, month, months }));
}));

// ------------------------------------------------------------------- trends

app.get('/trends', wrap(async (req, res) => {
  const t = await buildTrends();
  if (!t.allWeeks.length) return res.send(V.emptyPage());
  res.send(
    V.trendsPage({
      series: t.series,
      months: t.months,
      segments: t.segments,
      segmentFilter: req.query.segment || null,
    })
  );
}));

// ------------------------------------------------------------------ actions

app.get('/actions', wrap(async (_req, res) => {
  const [items, reps, segments, weeks] = await Promise.all([
    getActionItems(), getReps(), getSegments(), getWeeks(),
  ]);
  res.send(V.actionsPage({ items, reps, segments, metrics: await getMetrics(), weeks }));
}));

app.post('/actions', wrap(async (req, res) => {
  const b = req.body;
  await q(
    `INSERT INTO action_items
      (week_id,category,title,hypothesis,detail,owner,due_date,rep_id,metric_key,segment_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      b.week_id || null, b.category || 'Operational', b.title,
      b.hypothesis || null, b.detail || null, b.owner || null,
      b.due_date || null, b.rep_id || null, b.metric_key || null,
      b.segment_code || null,
    ]
  );
  res.redirect('/actions');
}));

app.post('/actions/:id', wrap(async (req, res) => {
  await q(
    `UPDATE action_items SET status=$2, owner=$3, due_date=$4, updated_at=now() WHERE id=$1`,
    [req.params.id, req.body.status, req.body.owner || null, req.body.due_date || null]
  );
  res.redirect('/actions');
}));

// --------------------------------------------------------------------- gaps

app.get('/gaps', wrap(async (req, res) => {
  const week = await resolveWeek(req);
  if (noWeek(res, week)) return;
  const weeks = await getWeeks();
  const report = await buildGapReport({ weekId: week.id });
  res.send(V.gapsPage({ ...report, weeks }));
}));

// ---------------------------------------------------------------- reference

app.get('/reference', wrap(async (_req, res) => {
  const notes = await getReferenceNotes();
  res.send(V.referencePage({ notes, metrics: await getMetrics() }));
}));

// -------------------------------------------------------------------- paste

app.get('/paste', wrap(async (req, res) => {
  const week = await resolveWeek(req);
  if (noWeek(res, week)) return;
  const weeks = await getWeeks();
  const segments = await getSegments();
  const segment = segments.find((s) => s.code === (req.query.segment || segments[0].code));
  const reps = await getReps();
  res.send(V.pastePage({ week, weeks, segment, segments, metrics: await getMetrics(), reps, result: null }));
}));

app.post('/paste', wrap(async (req, res) => {
  const week = await getWeek(Number(req.body.week));
  const segments = await getSegments();
  const segment = segments.find((s) => s.code === req.body.segment);
  const reps = await getReps();
  const weeks = await getWeeks();

  const columns = String(req.body.columns || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const metrics = await getMetrics();
  const validKeys = new Set(metrics.map((m) => m.key));
  const badKeys = columns.filter((c) => !validKeys.has(c));

  const errors = [...badKeys.map((k) => `Unknown metric key "${k}"`)];
  const matched = [];
  let saved = 0;

  // Rep lookup by exact name, lowercase name, alias and last name.
  const lookup = new Map();
  for (const r of reps) {
    lookup.set(r.name.toLowerCase(), r);
    const last = r.name.split(' ').pop().toLowerCase();
    if (!lookup.has(last)) lookup.set(last, r);
  }
  for (const { alias, name } of await getRepAliases()) {
    const r = reps.find((x) => x.name === name);
    if (r) lookup.set(String(alias).toLowerCase(), r);
  }

  if (!badKeys.length) {
    const lines = String(req.body.data || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    await tx(async (c) => {
      for (const line of lines) {
        const parts = line.split(/\t|\s{2,}|,/).map((s) => s.trim()).filter((s) => s !== '');
        if (parts.length < 2) continue;

        const nameRaw = parts[0];
        const rep = lookup.get(nameRaw.toLowerCase());
        if (!rep) {
          errors.push(`No rep matched "${nameRaw}"`);
          continue;
        }
        matched.push(rep.name);

        for (let i = 0; i < columns.length; i++) {
          const cellRaw = parts[i + 1];
          if (cellRaw === undefined) continue;
          const isBlank = cellRaw === '—' || cellRaw === '-' || cellRaw === '';
          const value = isBlank ? null : Number(cellRaw.replace(/[%,\s]/g, ''));
          if (value !== null && Number.isNaN(value)) {
            errors.push(`"${cellRaw}" for ${rep.name} / ${columns[i]} is not a number`);
            continue;
          }
          await c.query(
            `INSERT INTO rep_values (week_id,segment_code,metric_key,rep_id,value,filled_by)
             VALUES ($1,$2,$3,$4,$5,'bulk paste')
             ON CONFLICT (week_id,segment_code,metric_key,rep_id)
             DO UPDATE SET value=EXCLUDED.value, filled_by=EXCLUDED.filled_by, filled_at=now()`,
            [week.id, segment.code, columns[i], rep.id, value]
          );
          saved++;
        }
      }
      if (week.submitted_at && saved) {
        await c.query(`UPDATE weeks SET edited_after_submit = TRUE WHERE id = $1`, [week.id]);
      }
    });
  }

  res.send(
    V.pastePage({
      week, weeks, segment, segments, metrics, reps,
      result: { saved, errors, matched: [...new Set(matched)] },
    })
  );
}));

// ------------------------------------------------------------------- import
//
// The database lives inside the platform's network and is not reachable from
// outside, so the dataset is loaded through the browser instead: the operator is
// already authenticated by the platform's SSO, pastes or uploads the JSON, and
// the app writes it from the inside.

app.get('/import', wrap(async (_req, res) => {
  const [w, r] = await Promise.all([
    one(`SELECT count(*)::int AS n FROM weeks`).catch(() => null),
    one(`SELECT count(*)::int AS n FROM reps`).catch(() => null),
  ]);
  res.send(V.importPage({ weeks: w?.n ?? 0, reps: r?.n ?? 0, result: null }));
}));

app.post('/api/import', wrap(async (req, res) => {
  const data = req.body;
  if (!data || typeof data !== 'object' || !Array.isArray(data.REPS) || !Array.isArray(data.WEEKS)) {
    return res
      .status(400)
      .json({ error: 'Payload must be the dataset JSON, including REPS and WEEKS arrays.' });
  }
  try {
    const result = await seed({ verbose: false, data, sourceName: 'browser import' });
    clearMetricCache();
    seeded = false; // re-check the empty state on the next request
    const counts = await one(
      `SELECT (SELECT count(*)::int FROM reps) AS reps,
              (SELECT count(*)::int FROM weeks) AS weeks,
              (SELECT count(*)::int FROM rep_values) AS rep_values,
              (SELECT count(*)::int FROM team_values) AS team_values`
    );
    res.json({ ok: true, ...result, counts });
  } catch (err) {
    console.error('Import failed:', err);
    res.status(400).json({ error: err.message });
  }
}));

// ------------------------------------------------------------------- export

app.get('/export/notion', wrap(async (req, res) => {
  const allWeeks = await getWeeks();
  const months = [...new Set(allWeeks.map((w) => w.month))].sort();
  const month = req.query.month && months.includes(req.query.month)
    ? req.query.month
    : months[months.length - 1];
  if (!month) return res.send(V.emptyPage());

  const segments = await getSegments();
  const segmentCode = req.query.segment || segments[0].code;
  const data = await buildSegmentMonth({ segmentCode, month });

  const owners = [data.segment.manager, data.segment.lead]
    .filter(Boolean)
    .join(' · ');
  const markdown = [monthPreamble({ owners }), segmentMonthToNotion(data)].join('\n');
  const week = allWeeks.filter((w) => w.month === month).pop();

  if (req.query.format === 'text') {
    res.type('text/plain').send(markdown);
    return;
  }

  res.send(
    V.exportPage({ month, segment: data.segment, segments, markdown, weeks: allWeeks, week })
  );
}));

// ------------------------------------------------------------------- errors

app.use((_req, res) => {
  res.status(404).send(V.errorPage({ code: 404, message: 'No such page.' }));
});

app.use((err, req, res, _next) => {
  // Body-parser and similar errors already carry a 4xx status; reporting them as
  // 500 hides a caller's mistake behind what looks like a server fault.
  const status = err.status ?? err.statusCode;
  const code = Number.isInteger(status) && status >= 400 && status < 500 ? status : 500;
  if (code === 500) console.error(err);

  const wantsJson =
    req.path.startsWith('/api/') || (req.get('accept') ?? '').includes('application/json');
  if (wantsJson) {
    return res.status(code).json({ error: err.message || 'Request failed.' });
  }
  res
    .status(code)
    .send(V.errorPage({ code, message: err.message || 'Something went wrong.' }));
});

const port = process.env.PORT || 3000;

// Listen FIRST. Schema work must never gate the port opening: if the database is
// slow or briefly unreachable the process would otherwise never bind, the
// platform health check would fail, and the pod would crash-loop.
await hashAssets();

const server = app.listen(port, () => {
  console.log(`OB Cadence listening on :${port}`);
});

// Then bring the schema up in the background, retrying a few times so a database
// that is still waking up does not leave the app permanently unusable.
(async () => {
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (await ensureSchema()) return;
    const wait = Math.min(2000 * attempt, 10000);
    console.log(`Retrying schema in ${wait}ms (attempt ${attempt} of 5)…`);
    await new Promise((r) => setTimeout(r, wait));
  }
  console.error('Schema could not be applied. The app will serve an error page.');
})();

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
