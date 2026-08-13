import { rows, one, q } from './db.js';
import { METRIC_BY_KEY, metricLabel, hydrateMetrics } from './metrics.js';
import { SEGMENTS } from './roster.js';
import {
  delta,
  rowSummary,
  vsTargets,
  maturity,
  volumeGuard,
  standupAgenda,
  num,
} from './insights.js';
import { detectAnomalies, summariseAnomalies } from './anomalies.js';

// Metric structure lives in lib/metrics.js; definitions, baselines, targets and
// commentary live in the `metrics` table (written by the seed from the private
// data file). Merged here so callers get one complete object.
let metricCache = null;

export async function getMetrics() {
  if (metricCache) return metricCache;
  let dbRows = [];
  try {
    dbRows = await rows(
      `SELECT key, definition, source, brain, baseline_json, target_json,
              baseline_note, target_note, brain_note, watch, active
         FROM metrics`
    );
  } catch {
    // Table not migrated yet — fall back to bare structure rather than 500.
    dbRows = [];
  }
  metricCache = hydrateMetrics(dbRows);
  return metricCache;
}

/** Call after a seed or a metrics edit within the same process. */
export function clearMetricCache() {
  metricCache = null;
}

export async function getRepAliases() {
  try {
    return await rows(
      `SELECT a.alias, r.name FROM rep_aliases a JOIN reps r ON r.id = a.rep_id`
    );
  } catch {
    return [];
  }
}

export async function getWeeks() {
  return rows(
    `SELECT id, month, week_no, start_date, end_date, label,
            submitted_at, submitted_by, reopened_at, edited_after_submit
       FROM weeks
      ORDER BY month, week_no`
  );
}

export async function getWeek(id) {
  return one(`SELECT * FROM weeks WHERE id = $1`, [id]);
}

export async function getWeekByLabel(label) {
  return one(`SELECT * FROM weeks WHERE label = $1`, [label]);
}

export async function getReps({ activeOnly = true } = {}) {
  return rows(
    `SELECT id, name, lead, manager, active, sort FROM reps
      ${activeOnly ? 'WHERE active' : ''}
      ORDER BY sort, name`
  );
}

export async function getSegments() {
  const r = await rows(`SELECT * FROM segments ORDER BY sort`);
  return r.length ? r : SEGMENTS.map((s) => ({ ...s, code: s.code }));
}

export async function getFlagsByRep() {
  const r = await rows(
    `SELECT f.kind, f.note, f.start_date, r.name
       FROM rep_flags f JOIN reps r ON r.id = f.rep_id
      ORDER BY r.sort`
  );
  const map = new Map();
  for (const f of r) {
    if (!map.has(f.name)) map.set(f.name, []);
    map.get(f.name).push(f);
  }
  return map;
}

/**
 * Load every value for a list of weeks into lookup maps.
 * Keys:  rep  -> `${weekId}|${segment}|${metricKey}|${repId}`
 *        team -> `${weekId}|${segment}|${metricKey}`
 */
export async function loadValues(weekIds) {
  if (!weekIds.length) {
    return { repValues: new Map(), teamValues: new Map(), repNotes: new Map(), stuck: new Map() };
  }

  // Explicit placeholder list rather than `= ANY($1::int[])`. Both are valid
  // Postgres, but the array form returns zero rows *without erroring* on some
  // drivers, which turns a wiring bug into a silently blank page.
  const ids = weekIds.map((id) => Number(id)).filter((n) => Number.isInteger(n));
  if (!ids.length) {
    return { repValues: new Map(), teamValues: new Map(), repNotes: new Map(), stuck: new Map() };
  }
  const ph = ids.map((_, i) => `$${i + 1}`).join(',');

  const [rv, tv, st] = await Promise.all([
    rows(
      `SELECT week_id, segment_code, metric_key, rep_id, value, note
         FROM rep_values WHERE week_id IN (${ph})`,
      ids
    ),
    rows(
      `SELECT week_id, segment_code, metric_key, value, note
         FROM team_values WHERE week_id IN (${ph})`,
      ids
    ),
    rows(
      `SELECT week_id, segment_code, rep_id, note
         FROM stuck_accounts WHERE week_id IN (${ph})`,
      ids
    ),
  ]);

  const repValues = new Map();
  const repNotes = new Map();
  for (const r of rv) {
    const k = `${r.week_id}|${r.segment_code}|${r.metric_key}|${r.rep_id}`;
    repValues.set(k, r.value === null ? null : Number(r.value));
    if (r.note) repNotes.set(k, r.note);
  }

  const teamValues = new Map();
  for (const r of tv) {
    const k = `${r.week_id}|${r.segment_code}|${r.metric_key}`;
    teamValues.set(k, r.value === null ? null : Number(r.value));
  }

  const stuck = new Map();
  for (const r of st) {
    stuck.set(`${r.week_id}|${r.segment_code}|${r.rep_id}`, r.note);
  }

  return { repValues, teamValues, repNotes, stuck };
}

/**
 * The grid for one segment + one metric, across every week of a month.
 * This is both the entry surface and the read surface — same shape.
 */
export function buildGrid({
  metric,
  segment,
  reps,
  monthWeeks,
  repValues,
  teamValues,
  repNotes,
  flagsByRep,
  asOf = new Date(),
}) {
  const weekCols = monthWeeks.map((w) => ({
    id: w.id,
    label: w.label,
    week_no: w.week_no,
    submitted: Boolean(w.submitted_at),
  }));

  const rowsOut = reps.map((rep) => {
    const series = monthWeeks.map((w) => ({
      week: w.label,
      weekId: w.id,
      value: repValues.get(`${w.id}|${segment.code}|${metric.key}|${rep.id}`) ?? null,
      note: repNotes.get(`${w.id}|${segment.code}|${metric.key}|${rep.id}`) ?? null,
      accounts:
        repValues.get(`${w.id}|${segment.code}|accounts|${rep.id}`) ?? null,
    }));

    const cells = series.map((s, i) => {
      const prev = i > 0 ? series[i - 1].value : null;
      const d = i > 0 ? delta(metric, prev, s.value) : delta(metric, null, null);
      return {
        ...s,
        delta: d,
        volume: volumeGuard(metric, s.value, s.accounts),
        targets: vsTargets(metric, segment.code, s.value),
      };
    });

    return {
      rep,
      cells,
      summary: rowSummary(metric, series),
      flags: flagsByRep.get(rep.name) ?? [],
      hasAnyData: series.some((s) => num(s.value) !== null),
    };
  });

  // Team footer: the entered value, plus a computed suggestion so drift shows.
  const footer = monthWeeks.map((w) => {
    const entered = teamValues.get(`${w.id}|${segment.code}|${metric.key}`) ?? null;

    const present = reps
      .map((rep) => ({
        v: repValues.get(`${w.id}|${segment.code}|${metric.key}|${rep.id}`) ?? null,
        n: repValues.get(`${w.id}|${segment.code}|accounts|${rep.id}`) ?? null,
      }))
      .filter((x) => num(x.v) !== null);

    let computed = null;
    if (present.length) {
      if (metric.teamAggregate === 'sum') {
        computed = present.reduce((a, x) => a + Number(x.v), 0);
      } else {
        // Account-weighted where we have denominators, plain mean otherwise —
        // this is what the dashboard's segment aggregate approximates.
        const weighted = present.filter((x) => num(x.n) !== null && Number(x.n) > 0);
        computed = weighted.length
          ? weighted.reduce((a, x) => a + Number(x.v) * Number(x.n), 0) /
            weighted.reduce((a, x) => a + Number(x.n), 0)
          : present.reduce((a, x) => a + Number(x.v), 0) / present.length;
      }
    }

    const drift =
      entered !== null && computed !== null
        ? Math.abs(Number(entered) - computed)
        : null;

    return {
      weekId: w.id,
      label: w.label,
      entered,
      computed,
      drift,
      // Only shout about drift on percentages where it exceeds the dot rule.
      driftWarning:
        drift !== null && metric.unit !== 'count' && drift >= 5
          ? `Entered ${entered} vs account-weighted ${Math.round(computed * 10) / 10} from the rep rows.`
          : null,
    };
  });

  const footerSeries = footer.map((f) => ({ label: f.label, value: f.entered }));
  const footerSummary = rowSummary(
    metric,
    footer.map((f) => ({ week: f.label, value: f.entered }))
  );

  return {
    metric,
    segment,
    label: metricLabel(metric, segment.code),
    weekCols,
    rows: rowsOut,
    footer,
    footerSummary,
    footerSeries,
    aggregateLabel: metric.teamAggregate === 'sum' ? 'Team Total' : 'Team Avg',
    maturity: monthWeeks.map((w) => ({ label: w.label, ...maturity(metric, w, asOf) })),
  };
}

export async function monthWeeksFor(month) {
  return rows(`SELECT * FROM weeks WHERE month = $1 ORDER BY week_no`, [month]);
}

/**
 * Everything needed to render a month for one segment: 17 grids + stuck notes.
 */
export async function buildSegmentMonth({ segmentCode, month, asOf = new Date() }) {
  const [segments, reps, monthWeeks, flagsByRep] = await Promise.all([
    getSegments(),
    getReps(),
    monthWeeksFor(month),
    getFlagsByRep(),
  ]);
  const segment = segments.find((s) => s.code === segmentCode);
  if (!segment) throw new Error(`Unknown segment ${segmentCode}`);

  const { repValues, teamValues, repNotes, stuck } = await loadValues(
    monthWeeks.map((w) => w.id)
  );

  const metrics = await getMetrics();
  const grids = metrics.filter((m) => m.active !== false).map((metric) =>
    buildGrid({
      metric,
      segment,
      reps,
      monthWeeks,
      repValues,
      teamValues,
      repNotes,
      flagsByRep,
      asOf,
    })
  );

  const stuckRows = reps.map((rep) => ({
    rep,
    cells: monthWeeks.map((w) => ({
      weekId: w.id,
      label: w.label,
      note: stuck.get(`${w.id}|${segment.code}|${rep.id}`) ?? '',
    })),
  }));

  return { segment, segments, reps, monthWeeks, grids, stuckRows };
}

/**
 * The Monday agenda for a submitted week.
 */
export async function buildInsights({ weekId, asOf = new Date() }) {
  const week = await getWeek(weekId);
  if (!week) throw new Error('Unknown week');

  const [allWeeks, segments, reps, flagsByRep] = await Promise.all([
    getWeeks(),
    getSegments(),
    getReps(),
    getFlagsByRep(),
  ]);

  const { repValues, teamValues } = await loadValues(allWeeks.map((w) => w.id));

  const agenda = standupAgenda({
    metrics: (await getMetrics()).filter((m) => m.active !== false),
    segments,
    reps,
    weeks: allWeeks,
    currentWeek: week,
    repValues,
    teamValues,
    flagsByRep,
    asOf,
  });

  // Coverage: how much of the grid is actually filled for this week.
  const allMetrics = await getMetrics();
  const coverage = [];
  for (const seg of segments) {
    for (const metric of allMetrics) {
      const filled = reps.filter(
        (r) =>
          num(repValues.get(`${week.id}|${seg.code}|${metric.key}|${r.id}`)) !== null
      ).length;
      coverage.push({
        segment: seg,
        metric,
        filled,
        total: reps.length,
        teamFilled: num(teamValues.get(`${week.id}|${seg.code}|${metric.key}`)) !== null,
      });
    }
  }

  // Highlights / lowlights: biggest improvements and deteriorations.
  const moves = agenda.filter((i) => i.scope === 'rep' && i.delta.improvement !== null);
  const highlights = moves.filter((i) => i.delta.improvement).slice(0, 8);
  const lowlights = moves.filter((i) => !i.delta.improvement).slice(0, 8);

  const teamMoves = agenda.filter((i) => i.scope === 'team');

  return {
    week,
    weeks: allWeeks,
    segments,
    reps,
    agenda,
    highlights,
    lowlights,
    teamMoves,
    coverage,
    repValues,
    teamValues,
    flagsByRep,
  };
}

/**
 * One rep, every metric, every week they carry accounts in — the 1:1 view.
 */
export async function buildRepView({ repId, month, asOf = new Date() }) {
  const [segments, monthWeeks, flagsByRep, rep] = await Promise.all([
    getSegments(),
    monthWeeksFor(month),
    getFlagsByRep(),
    one(`SELECT * FROM reps WHERE id = $1`, [repId]),
  ]);
  if (!rep) throw new Error('Unknown rep');

  const { repValues, repNotes, stuck } = await loadValues(monthWeeks.map((w) => w.id));

  const repMetrics = await getMetrics();
  const bySegment = segments.map((segment) => {
    const metricRows = repMetrics.map((metric) => {
      const series = monthWeeks.map((w) => ({
        week: w.label,
        weekId: w.id,
        value: repValues.get(`${w.id}|${segment.code}|${metric.key}|${rep.id}`) ?? null,
        accounts: repValues.get(`${w.id}|${segment.code}|accounts|${rep.id}`) ?? null,
      }));
      const cells = series.map((s, i) => ({
        ...s,
        delta: i > 0 ? delta(metric, series[i - 1].value, s.value) : delta(metric, null, null),
        targets: vsTargets(metric, segment.code, s.value),
        volume: volumeGuard(metric, s.value, s.accounts),
      }));
      return {
        metric,
        label: metricLabel(metric, segment.code),
        cells,
        summary: rowSummary(metric, series),
        hasAnyData: series.some((s) => num(s.value) !== null),
      };
    });

    return {
      segment,
      metricRows,
      // A rep only appears in a segment if they have any data there.
      carries: metricRows.some((r) => r.hasAnyData),
      stuckNotes: monthWeeks.map((w) => ({
        label: w.label,
        note: stuck.get(`${w.id}|${segment.code}|${rep.id}`) ?? '',
      })),
    };
  });

  return {
    rep,
    flags: flagsByRep.get(rep.name) ?? [],
    monthWeeks,
    bySegment,
    segmentsCarried: bySegment.filter((s) => s.carries),
  };
}

/**
 * Month-over-month at matching week numbers.
 */
export async function buildTrends({ asOf = new Date() } = {}) {
  const [allWeeks, segments] = await Promise.all([getWeeks(), getSegments()]);
  const { teamValues } = await loadValues(allWeeks.map((w) => w.id));

  const months = [...new Set(allWeeks.map((w) => w.month))].sort();

  const trendMetrics = await getMetrics();
  const series = [];
  for (const seg of segments) {
    for (const metric of trendMetrics) {
      const points = allWeeks.map((w) => ({
        week: w,
        value: teamValues.get(`${w.id}|${seg.code}|${metric.key}`) ?? null,
      }));
      if (!points.some((p) => num(p.value) !== null)) continue;

      // Same-week-number comparison across months.
      const byWeekNo = {};
      for (const p of points) {
        byWeekNo[p.week.week_no] ??= {};
        byWeekNo[p.week.week_no][p.week.month] = p.value;
      }

      series.push({
        segment: seg,
        metric,
        label: metricLabel(metric, seg.code),
        points,
        byWeekNo,
        months,
        maturityWarning:
          metric.timing === 'm3'
            ? 'Cohort metric — only compare months at equal maturity (30/60/90/120d), and remember pre-August numbers were recorded while the brain migration was still moving.'
            : null,
      });
    }
  }

  return { allWeeks, months, segments, series };
}

/**
 * Detected anomalies for a week, plus the context the Ask tab needs.
 */
export async function buildAnomalyView({ weekId, asOf = new Date() }) {
  const week = await getWeek(weekId);
  if (!week) throw new Error('Unknown week');

  const [allWeeks, segments, reps, flagsByRep, metrics] = await Promise.all([
    getWeeks(), getSegments(), getReps(), getFlagsByRep(), getMetrics(),
  ]);
  const { repValues, teamValues } = await loadValues(allWeeks.map((w) => w.id));

  const anomalies = detectAnomalies({
    metrics, segments, reps, weeks: allWeeks, week,
    repValues, teamValues, flagsByRep, asOf,
  });

  return {
    week, weeks: allWeeks, segments, reps, metrics,
    repValues, teamValues, flagsByRep,
    anomalies,
    summary: summariseAnomalies(anomalies),
  };
}

/**
 * Every stored value as a flat, filterable list — the "see all the data" view.
 * Filters are applied in SQL so a month of data never has to be held in memory
 * just to be thrown away.
 */
export async function buildDataRows({
  month, segment, metric, rep, scope, weekId, limit = 3000,
} = {}) {
  const clauses = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    clauses.push(sql.replace('?', `$${params.length}`));
  };

  if (month) add('w.month = ?', month);
  if (weekId) add('w.id = ?', Number(weekId));
  if (segment) add('v.segment_code = ?', segment);
  if (metric) add('v.metric_key = ?', metric);

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const repWhere = rep
    ? `${where ? where + ' AND' : 'WHERE'} v.rep_id = $${params.length + 1}`
    : where;
  const repParams = rep ? [...params, Number(rep)] : params;

  const wantRep = !scope || scope === 'rep';
  const wantTeam = (!scope || scope === 'team') && !rep;

  const [repRows, teamRows] = await Promise.all([
    wantRep
      ? rows(
          `SELECT w.month, w.week_no, w.label AS week, v.segment_code AS segment,
                  v.metric_key AS metric, p.name AS rep, v.value, v.note,
                  v.filled_by, v.filled_at
             FROM rep_values v
             JOIN weeks w ON w.id = v.week_id
             JOIN reps p ON p.id = v.rep_id
            ${repWhere}
            ORDER BY w.month, w.week_no, v.segment_code, v.metric_key, p.sort
            LIMIT ${Number(limit)}`,
          repParams
        )
      : [],
    wantTeam
      ? rows(
          `SELECT w.month, w.week_no, w.label AS week, v.segment_code AS segment,
                  v.metric_key AS metric, NULL AS rep, v.value, v.note,
                  v.filled_by, v.filled_at
             FROM team_values v
             JOIN weeks w ON w.id = v.week_id
            ${where}
            ORDER BY w.month, w.week_no, v.segment_code, v.metric_key
            LIMIT ${Number(limit)}`,
          params
        )
      : [],
  ]);

  const all = [...teamRows, ...repRows].sort(
    (a, b) =>
      a.month.localeCompare(b.month) ||
      a.week_no - b.week_no ||
      a.segment.localeCompare(b.segment) ||
      a.metric.localeCompare(b.metric) ||
      String(a.rep ?? '').localeCompare(String(b.rep ?? ''))
  );

  return { rows: all, truncated: all.length >= Number(limit) };
}

export async function getActionItems() {
  return rows(
    `SELECT a.*, r.name AS rep_name, s.name AS segment_name
       FROM action_items a
       LEFT JOIN reps r ON r.id = a.rep_id
       LEFT JOIN segments s ON s.code = a.segment_code
      ORDER BY
        CASE a.status WHEN 'Open' THEN 0 WHEN 'In progress' THEN 1 ELSE 2 END,
        a.due_date NULLS LAST, a.id`
  );
}

export async function getReferenceNotes() {
  return rows(`SELECT * FROM reference_notes ORDER BY kind, sort`);
}

export async function getMeetingNote(weekId) {
  return one(`SELECT * FROM meeting_notes WHERE week_id = $1`, [weekId]);
}

export async function getEditTrail(weekId) {
  return rows(
    `SELECT e.*, r.name AS rep_name
       FROM value_edits e LEFT JOIN reps r ON r.id = e.rep_id
      WHERE e.week_id = $1
      ORDER BY e.edited_at DESC
      LIMIT 200`,
    [weekId]
  );
}

/**
 * Data-gap report: what is empty because the brain cannot supply it, which is
 * the list to post in #weekly-onboarding-reporting.
 */
export async function buildGapReport({ weekId }) {
  const week = await getWeek(weekId);
  const [segments, reps] = await Promise.all([getSegments(), getReps()]);
  const { repValues, teamValues } = await loadValues([weekId]);

  const gapMetrics = await getMetrics();
  const gaps = [];
  for (const metric of gapMetrics) {
    const perSegment = segments.map((seg) => {
      const filled = reps.filter(
        (r) => num(repValues.get(`${weekId}|${seg.code}|${metric.key}|${r.id}`)) !== null
      ).length;
      return {
        segment: seg,
        filled,
        teamFilled: num(teamValues.get(`${weekId}|${seg.code}|${metric.key}`)) !== null,
      };
    });
    const totalFilled = perSegment.reduce((a, s) => a + s.filled, 0);
    gaps.push({
      metric,
      perSegment,
      totalFilled,
      empty: totalFilled === 0,
      blocked: metric.brain !== 'in',
    });
  }

  return {
    week,
    segments,
    gaps,
    blockedAndEmpty: gaps.filter((g) => g.empty && g.blocked),
    emptyButAvailable: gaps.filter((g) => g.empty && !g.blocked),
  };
}

export { METRIC_BY_KEY, metricLabel, num };
