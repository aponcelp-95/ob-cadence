// Seed loader. Contains no data itself.
//
// Reads `db/seed-data.js` (git-ignored, real content) and falls back to
// `db/seed-data.example.js` (committed, invented content) so a fresh clone of
// the public repo is runnable and the tests have something to work with.
//
// Safe to re-run: everything upserts on its natural key.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool, tx } from '../lib/db.js';
import { METRICS } from '../lib/metrics.js';
import { SEGMENTS } from '../lib/roster.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function loadSeedData() {
  const privatePath = path.join(here, 'seed-data.js');
  const usePrivate = existsSync(privatePath);
  const mod = await import(usePrivate ? './seed-data.js' : './seed-data.example.js');
  return { data: mod, source: usePrivate ? 'seed-data.js' : 'seed-data.example.js' };
}

/**
 * Seed the database.
 *
 * Pass `data` to seed from an in-memory dataset (used by the browser import,
 * where the app writes the data from inside the network rather than requiring
 * database access from outside). Otherwise the local seed-data file is used.
 */
export async function seed({ verbose = true, data: provided, sourceName } = {}) {
  const { data, source } = provided
    ? { data: provided, source: sourceName ?? 'browser import' }
    : await loadSeedData();

  const {
    SEGMENT_META = {}, REPS = [], REP_ALIASES = {}, METRIC_DETAIL = {},
    RETIRED_METRICS = [], REP_CONTEXT = [], LEAD_CONTEXT = [],
    KNOWN_ANOMALIES = [], ROSTER_DISCREPANCIES = [], DATA_QUALITY = [],
    WEEKS = [], REP_CODES = {}, VALUE_WEEKS = [], VALUES = {},
    ACTION_ITEMS = [], MEETING_NOTES = [],
  } = data;

  if (!REPS.length) throw new Error(`${source} exports no REPS`);
  if (!WEEKS.length) throw new Error(`${source} exports no WEEKS`);

  // Fail loudly on a metric key typo rather than silently dropping a column.
  const validKeys = new Set(METRICS.map((m) => m.key));
  for (const key of Object.keys(METRIC_DETAIL)) {
    if (!validKeys.has(key)) throw new Error(`${source}: METRIC_DETAIL has unknown metric key "${key}"`);
  }
  for (const [segCode, byMetric] of Object.entries(VALUES)) {
    if (!SEGMENTS.some((s) => s.code === segCode)) {
      throw new Error(`${source}: VALUES has unknown segment "${segCode}"`);
    }
    for (const key of Object.keys(byMetric)) {
      if (!validKeys.has(key)) throw new Error(`${source}: VALUES.${segCode} has unknown metric key "${key}"`);
    }
  }

  const counts = { repCells: 0, teamCells: 0 };

  await tx(async (c) => {
    // ---- segments (structure from lib/, people and commentary from data)
    for (const s of SEGMENTS) {
      const meta = SEGMENT_META[s.code] ?? {};
      await c.query(
        `INSERT INTO segments (code,name,label,emoji,color,manager,lead,engagement_window,ob_closed_window,note,sort)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (code) DO UPDATE SET
           name=EXCLUDED.name, label=EXCLUDED.label, emoji=EXCLUDED.emoji,
           color=EXCLUDED.color, manager=EXCLUDED.manager, lead=EXCLUDED.lead,
           engagement_window=EXCLUDED.engagement_window,
           ob_closed_window=EXCLUDED.ob_closed_window,
           note=EXCLUDED.note, sort=EXCLUDED.sort`,
        [s.code, s.name, s.label, s.emoji, s.color, meta.manager ?? null,
         meta.lead ?? null, s.engagementWindow, s.obClosedWindow,
         meta.note ?? null, s.sort]
      );
    }

    // ---- reps
    for (const r of REPS) {
      await c.query(
        `INSERT INTO reps (name,lead,manager,sort) VALUES ($1,$2,$3,$4)
         ON CONFLICT (name) DO UPDATE SET
           lead=EXCLUDED.lead, manager=EXCLUDED.manager, sort=EXCLUDED.sort`,
        [r.name, r.lead ?? null, r.manager ?? null, r.sort ?? 0]
      );
    }

    const repIds = Object.fromEntries(
      (await c.query('SELECT id,name FROM reps')).rows.map((r) => [r.name, r.id])
    );

    // ---- aliases
    await c.query('DELETE FROM rep_aliases');
    for (const [alias, full] of Object.entries(REP_ALIASES)) {
      if (!repIds[full]) throw new Error(`${source}: alias "${alias}" points at unknown rep "${full}"`);
      await c.query(
        `INSERT INTO rep_aliases (alias, rep_id) VALUES ($1,$2)
         ON CONFLICT (alias) DO UPDATE SET rep_id=EXCLUDED.rep_id`,
        [alias.toLowerCase(), repIds[full]]
      );
    }

    // ---- metrics: structure from lib/, content from METRIC_DETAIL
    for (const m of METRICS) {
      const d = METRIC_DETAIL[m.key] ?? {};
      await c.query(
        `INSERT INTO metrics (key,n,grp,unit,direction,timing,brain,source,definition,
            team_aggregate,label_json,label_suffix,baseline_json,target_json,
            baseline_note,target_note,brain_note,watch)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (key) DO UPDATE SET
           n=EXCLUDED.n, grp=EXCLUDED.grp, unit=EXCLUDED.unit,
           direction=EXCLUDED.direction, timing=EXCLUDED.timing,
           brain=EXCLUDED.brain, source=EXCLUDED.source,
           definition=EXCLUDED.definition, team_aggregate=EXCLUDED.team_aggregate,
           label_json=EXCLUDED.label_json, label_suffix=EXCLUDED.label_suffix,
           baseline_json=EXCLUDED.baseline_json, target_json=EXCLUDED.target_json,
           baseline_note=EXCLUDED.baseline_note, target_note=EXCLUDED.target_note,
           brain_note=EXCLUDED.brain_note, watch=EXCLUDED.watch`,
        [m.key, m.n, m.group, m.unit, m.direction, m.timing,
         d.brain ?? 'in', d.source ?? null, d.definition ?? null,
         m.teamAggregate ?? 'avg',
         JSON.stringify(m.label), m.labelSuffix ?? null,
         d.baseline === undefined || d.baseline === null ? null : JSON.stringify(d.baseline),
         d.target === undefined || d.target === null ? null : JSON.stringify(d.target),
         d.baselineNote ?? null, d.targetNote ?? null, d.brainNote ?? null,
         d.watch ?? null]
      );
    }

    // ---- weeks
    for (const w of WEEKS) {
      await c.query(
        `INSERT INTO weeks (month,week_no,start_date,end_date,label)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (month,week_no) DO UPDATE SET
           start_date=EXCLUDED.start_date, end_date=EXCLUDED.end_date,
           label=EXCLUDED.label`,
        [w.month, w.week_no, w.start, w.end, w.label]
      );
    }

    const weekIds = Object.fromEntries(
      (await c.query('SELECT id,label FROM weeks')).rows.map((r) => [r.label, r.id])
    );

    // ---- values
    for (const [segCode, byMetric] of Object.entries(VALUES)) {
      for (const [metricKey, block] of Object.entries(byMetric)) {
        for (const [i, label] of VALUE_WEEKS.entries()) {
          const weekId = weekIds[label];
          if (!weekId) throw new Error(`${source}: VALUE_WEEKS references unknown week "${label}"`);

          const teamVal = block.team?.[i] ?? null;
          if (teamVal !== null && teamVal !== undefined) {
            await c.query(
              `INSERT INTO team_values (week_id,segment_code,metric_key,value,filled_by)
               VALUES ($1,$2,$3,$4,$5)
               ON CONFLICT (week_id,segment_code,metric_key)
               DO UPDATE SET value=EXCLUDED.value, filled_by=EXCLUDED.filled_by`,
              [weekId, segCode, metricKey, teamVal, `seed:${source}`]
            );
            counts.teamCells++;
          }

          const per = i === 0 ? block.w1 : i === 1 ? block.w2 : block[`w${i + 1}`];
          for (const [code, value] of Object.entries(per ?? {})) {
            const repName = REP_CODES[code] ?? code;
            if (!repIds[repName]) {
              throw new Error(`${source}: unknown rep code "${code}" in VALUES.${segCode}.${metricKey}`);
            }
            if (value === null || value === undefined) continue;
            await c.query(
              `INSERT INTO rep_values (week_id,segment_code,metric_key,rep_id,value,filled_by)
               VALUES ($1,$2,$3,$4,$5,$6)
               ON CONFLICT (week_id,segment_code,metric_key,rep_id)
               DO UPDATE SET value=EXCLUDED.value, filled_by=EXCLUDED.filled_by`,
              [weekId, segCode, metricKey, repIds[repName], value, `seed:${source}`]
            );
            counts.repCells++;
          }
        }
      }
    }

    // ---- rep flags
    await c.query('DELETE FROM rep_flags');
    for (const f of REP_CONTEXT) {
      if (!repIds[f.rep]) throw new Error(`${source}: REP_CONTEXT references unknown rep "${f.rep}"`);
      await c.query(
        `INSERT INTO rep_flags (rep_id,kind,note,start_date) VALUES ($1,$2,$3,$4)`,
        [repIds[f.rep], f.kind, f.note, f.from ?? null]
      );
    }

    // ---- reference notes
    await c.query('DELETE FROM reference_notes');
    let sort = 0;
    const ref = async (kind, subject, body, extra = null) => {
      await c.query(
        `INSERT INTO reference_notes (kind,subject,body,extra,sort) VALUES ($1,$2,$3,$4,$5)`,
        [kind, subject, body, extra, sort++]
      );
    };
    for (const a of KNOWN_ANOMALIES) await ref('anomaly', a.period, a.note);
    for (const d of ROSTER_DISCREPANCIES) await ref('discrepancy', d.rep, d.issue, d.resolution);
    for (const d of DATA_QUALITY) await ref('data_quality', d.subject, d.body, d.extra);
    for (const l of LEAD_CONTEXT) await ref('lead_context', l.person, l.note);
    for (const r of RETIRED_METRICS) await ref('retired_metric', r.label, r.reason);

    // ---- action items
    await c.query('DELETE FROM action_items');
    for (const a of ACTION_ITEMS) {
      if (a.rep && !repIds[a.rep]) throw new Error(`${source}: action item references unknown rep "${a.rep}"`);
      await c.query(
        `INSERT INTO action_items
           (week_id,category,title,hypothesis,detail,owner,status,rep_id,metric_key,segment_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [a.week ? weekIds[a.week] : null, a.category, a.title,
         a.hypothesis ?? null, a.detail ?? null, a.owner ?? null,
         a.status ?? 'Open', a.rep ? repIds[a.rep] : null,
         a.metric ?? null, a.segment ?? null]
      );
    }

    // ---- meeting notes
    for (const n of MEETING_NOTES) {
      if (!weekIds[n.week]) throw new Error(`${source}: meeting note references unknown week "${n.week}"`);
      await c.query(
        `INSERT INTO meeting_notes (week_id,body,attendees) VALUES ($1,$2,$3)
         ON CONFLICT (week_id) DO UPDATE SET
           body=EXCLUDED.body, attendees=EXCLUDED.attendees, updated_at=now()`,
        [weekIds[n.week], n.body ?? '', n.attendees ?? '']
      );
    }

    if (verbose) {
      console.log(
        `Seeded from ${source}: ${SEGMENTS.length} segments, ${REPS.length} reps, ` +
        `${METRICS.length} metrics, ${WEEKS.length} weeks, ${counts.repCells} rep cells, ` +
        `${counts.teamCells} team cells, ${ACTION_ITEMS.length} action items.`
      );
      if (source !== 'seed-data.js') {
        console.log(
          'NOTE: using the example dataset. Create db/seed-data.js for the real roster and numbers.'
        );
      }
    }
  });

  return { source, ...counts };
}

// Only self-run when invoked as a script, so tests can await seed() directly.
const invokedDirectly =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (invokedDirectly) {
  seed()
    .then(() => pool.end())
    .catch(async (err) => {
      console.error(err);
      await pool.end().catch(() => {});
      process.exit(1);
    });
}
