// The insight engine.
//
// Design constraints taken straight from how the cadence actually runs:
//
//  1. Two thresholds, not one. ±5 colours a cell. ±10 is what earns airtime in
//     the Monday standup. At ±5 "we spend the entire meeting" on noise.
//  2. Direction awareness. For Calendar Days Out, Avg Tenure, No Touchpoints,
//     Risk/CR and both cancellation rates, DOWN is good. A naive +/- colouring
//     gets these exactly backwards.
//  3. Compare within segment only. Mid-Market and Emerging are different worlds.
//  4. Cohort metrics (timing 'm3') cannot be read week-over-week early in a
//     month — the cohort has not matured. Warn instead of asserting.
//  5. Percentages over tiny denominators are noise. 100% of one account is not
//     a win. Gate on the account count for that rep+segment+week.
//  6. Rep context (out sick, overloaded, inherited a book) annotates a delta
//     rather than suppressing it. Handoffs are context, not a filter.

import {
  THRESHOLDS,
  LOW_VOLUME_ACCOUNTS,
  metricBaseline,
  metricTarget,
  formatValue,
  formatDelta,
} from './metrics.js';

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// Below this many usable peers, "this rep is an outlier in their sub-team" is
// not a claim the data can support.
const MIN_PEERS = 4;

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Compare two values for a metric, returning a fully-annotated delta.
 */
export function delta(metric, prev, curr) {
  const a = num(prev);
  const b = num(curr);
  if (a === null || b === null) {
    return {
      value: null,
      abs: null,
      improvement: null,
      magnitude: 'none',
      dot: '',
      discuss: false,
      text: '',
    };
  }

  const d = b - a;
  const abs = Math.abs(d);
  const t = THRESHOLDS;
  const unit = metric.unit;

  let magnitude = 'below';
  if (abs >= (t.discuss[unit] ?? 10)) magnitude = 'discuss';
  else if (abs >= (t.dot[unit] ?? 5)) magnitude = 'dot';
  else if (abs < (t.flat[unit] ?? 1)) magnitude = 'flat';

  let improvement = null;
  if (metric.direction === 'up_good') improvement = d > 0;
  else if (metric.direction === 'down_good') improvement = d < 0;

  const showsDot = magnitude === 'dot' || magnitude === 'discuss';
  const dot = !showsDot || improvement === null ? '' : improvement ? '🟢' : '🔴';

  return {
    value: d,
    abs,
    improvement,
    magnitude,
    dot,
    discuss: magnitude === 'discuss',
    text: formatDelta(d, unit),
  };
}

/**
 * Where does a value sit against its baseline and target?
 */
export function vsTargets(metric, segmentCode, value) {
  const v = num(value);
  if (v === null) return { baseline: null, target: null };

  const baseline = metricBaseline(metric, segmentCode);
  const target = metricTarget(metric, segmentCode);
  const better = (x, y) =>
    metric.direction === 'down_good' ? x <= y : x >= y;

  return {
    baseline:
      baseline === null
        ? null
        : {
            value: baseline,
            delta: v - baseline,
            meets: better(v, baseline),
            text: formatDelta(v - baseline, metric.unit),
          },
    target:
      target === null
        ? null
        : {
            value: target,
            delta: v - target,
            meets: better(v, target),
            text: formatDelta(v - target, metric.unit),
          },
  };
}

/**
 * Row-level roll-up across the weeks of a month.
 * series is an ordered array of {week, value} — index 0 is W1.
 */
export function rowSummary(metric, series) {
  const present = series.filter((s) => num(s.value) !== null);
  const values = present.map((s) => Number(s.value));

  const first = present[0] ?? null;
  const last = present[present.length - 1] ?? null;

  const monthAvg =
    values.length === 0
      ? null
      : metric.teamAggregate === 'sum'
        ? values.reduce((a, b) => a + b, 0) / values.length
        : values.reduce((a, b) => a + b, 0) / values.length;

  // Δ is first-populated to last-populated, not literally W4−W1, so a rep who
  // only has W2 and W3 data still gets a meaningful trend.
  const span =
    first && last && first !== last ? delta(metric, first.value, last.value) : null;

  // Week-over-week chain, for sparkline + per-cell dots.
  const steps = [];
  for (let i = 1; i < series.length; i++) {
    steps.push({
      from: series[i - 1].week,
      to: series[i].week,
      ...delta(metric, series[i - 1].value, series[i].value),
    });
  }

  return {
    monthAvg,
    monthAvgText: monthAvg === null ? '—' : formatValue(monthAvg, metric.unit),
    span,
    spanLabel:
      first && last && first !== last
        ? `Δ (${first.week}→${last.week})`
        : 'Δ',
    steps,
    weeksFilled: values.length,
    weeksTotal: series.length,
  };
}

/**
 * Is a cohort metric mature enough to read this week?
 *
 * Cadence rule from Jun 1: if the current month has fewer than 7 days of
 * maturity, use the previous month's number instead.
 * Aug 10 refinement: cohort windows (30/60/90/120d) are now exposed, so
 * month-over-month is only valid at EQUAL maturity.
 */
export function maturity(metric, week, asOf = new Date()) {
  if (metric.timing !== 'm3') return { applies: false };

  const start = new Date(week.start_date);
  const daysElapsed = Math.floor((asOf - start) / 86400000);

  const windowDays =
    /120d/.test(JSON.stringify(metric.label)) ? 120
    : /90d/.test(JSON.stringify(metric.label)) ? 90
    : /60d/.test(JSON.stringify(metric.label)) ? 60
    : 30;

  return {
    applies: true,
    windowDays,
    daysElapsed,
    // Under 7 days of maturity: fall back to last month per the Jun 1 rule.
    usePreviousMonth: daysElapsed < 7,
    immature: daysElapsed < windowDays,
    warning:
      daysElapsed < 7
        ? `Fewer than 7 days of maturity — use last month’s number instead (Jun 1 rule).`
        : daysElapsed < windowDays
          ? `Cohort is still maturing (${daysElapsed}d of a ${windowDays}d window). Read the trend, not the snapshot, and only compare month-over-month at equal maturity.`
          : null,
  };
}

/**
 * Low-volume guard. accountCount is metric #1 for the same rep+segment+week.
 */
export function volumeGuard(metric, value, accountCount) {
  if (metric.unit !== 'pct') return null;
  const n = num(accountCount);
  if (n === null) {
    return {
      level: 'unknown',
      text: 'No account count for this cell — percentage has no denominator context.',
    };
  }
  if (n === 0) return { level: 'empty', text: 'No accounts in this segment.' };
  if (n < LOW_VOLUME_ACCOUNTS) {
    const v = num(value);
    const extreme = v === 0 || v === 100;
    return {
      level: 'low',
      text: extreme
        ? `${formatValue(value, metric.unit)} on ${n} account${n === 1 ? '' : 's'} — an artefact of the denominator, not a signal.`
        : `Only ${n} account${n === 1 ? '' : 's'} behind this percentage.`,
    };
  }
  return null;
}

/**
 * Build the Monday standup agenda: only what actually deserves airtime.
 *
 * Returns items sorted so the biggest, best-evidenced moves come first.
 */
export function standupAgenda({
  metrics,
  segments,
  reps,
  weeks,
  currentWeek,
  repValues,   // Map: `${weekId}|${seg}|${metricKey}|${repId}` -> value
  teamValues,  // Map: `${weekId}|${seg}|${metricKey}` -> value
  flagsByRep,  // Map: repName -> [{kind, note}]
  asOf = new Date(),
}) {
  const idx = weeks.findIndex((w) => w.id === currentWeek.id);
  const prevWeek = idx > 0 ? weeks[idx - 1] : null;
  const items = [];

  const repById = Object.fromEntries(reps.map((r) => [r.id, r]));

  for (const seg of segments) {
    for (const metric of metrics) {
      // Opt-out, not opt-in: definitions omit `active` and are live by default.
      if (metric.active === false) continue;

      // ---- team-level move
      if (prevWeek) {
        const tPrev = teamValues.get(`${prevWeek.id}|${seg.code}|${metric.key}`);
        const tCurr = teamValues.get(`${currentWeek.id}|${seg.code}|${metric.key}`);
        const dTeam = delta(metric, tPrev, tCurr);
        if (dTeam.discuss) {
          items.push({
            scope: 'team',
            segment: seg,
            metric,
            rep: null,
            prev: tPrev,
            curr: tCurr,
            delta: dTeam,
            maturity: maturity(metric, currentWeek, asOf),
            volume: null,
            context: [],
            priority: dTeam.abs * 2, // team moves outrank single-rep moves
          });
        }
      }

      // ---- peer set for this segment+metric+week.
      //
      // Built BEFORE the per-rep loop so a rep can be compared against their
      // own sub-team. Reps whose percentage rests on a handful of accounts are
      // excluded from the peer set as well as from the agenda — otherwise a
      // single 100%-of-one-account row drags the median around.
      const peers = [];
      for (const rep of reps) {
        const v = repValues.get(`${currentWeek.id}|${seg.code}|${metric.key}|${rep.id}`);
        if (num(v) === null) continue;
        const acc = repValues.get(`${currentWeek.id}|${seg.code}|accounts|${rep.id}`);
        const vg = volumeGuard(metric, v, acc);
        if (vg && (vg.level === 'low' || vg.level === 'empty')) continue;
        peers.push(Number(v));
      }
      const peerMedian = median(peers);
      // Need a real sub-team to compare against before calling anyone an outlier.
      const peersUsable = peers.length >= MIN_PEERS && peerMedian !== null;

      // ---- per-rep items
      for (const rep of reps) {
        const curr = repValues.get(
          `${currentWeek.id}|${seg.code}|${metric.key}|${rep.id}`
        );
        if (num(curr) === null) continue;

        const prev = prevWeek
          ? repValues.get(`${prevWeek.id}|${seg.code}|${metric.key}|${rep.id}`)
          : null;
        const d = delta(metric, prev, curr);

        const accountCount = repValues.get(
          `${currentWeek.id}|${seg.code}|accounts|${rep.id}`
        );
        const vol = volumeGuard(metric, curr, accountCount);
        // Suppress percentages built on a handful of accounts.
        if (vol && (vol.level === 'low' || vol.level === 'empty')) continue;

        const t = vsTargets(metric, seg.code, curr);

        // A rep who is flat but sits well away from the rest of their sub-team
        // still deserves airtime — in EITHER direction. The cadence asks both
        // "why is this bad so we can fix it" and "why is this good so we can
        // replicate it". Being uniformly below target alongside the whole
        // sub-team is a team-level story, not a per-rep one, so it is not
        // surfaced here.
        let peerGap = null;
        if (peersUsable && metric.direction !== 'context') {
          const gap = Number(curr) - peerMedian;
          if (Math.abs(gap) >= (THRESHOLDS.discuss[metric.unit] ?? 10)) {
            const better =
              metric.direction === 'down_good' ? gap < 0 : gap > 0;
            peerGap = {
              median: peerMedian,
              gap,
              better,
              peers: peers.length,
              text: `${formatDelta(gap, metric.unit)} vs a sub-team median of ${
                Math.round(peerMedian * 10) / 10
              } across ${peers.length} reps — ${better ? 'ahead of' : 'behind'} their peers.`,
            };
          }
        }

        if (!d.discuss && !peerGap) continue;

        const context = (flagsByRep.get(rep.name) ?? []).map((f) => f.note);

        items.push({
          scope: 'rep',
          segment: seg,
          metric,
          rep,
          prev,
          curr,
          delta: d,
          targets: t,
          peerGap,
          maturity: maturity(metric, currentWeek, asOf),
          volume: vol,
          context,
          reason: d.discuss
            ? 'week-over-week move'
            : peerGap.better
              ? 'ahead of sub-team'
              : 'behind sub-team',
          priority:
            (d.discuss ? d.abs : Math.abs(peerGap.gap) * 0.8) *
            (metric.northStar ? 1.5 : 1) *
            (context.length ? 0.6 : 1), // explained moves rank lower
        });
      }
    }
  }

  items.sort((a, b) => b.priority - a.priority);
  return items;
}

/**
 * Same week, previous month. Only meaningful once two months of equal-maturity
 * data exist — August is the first month with 3–4 comparable weeks.
 */
export function sameWeekLastMonth({ weeks, week, getValue }) {
  const prevMonthWeek = weeks.find(
    (w) => w.week_no === week.week_no && w.month < week.month
  );
  if (!prevMonthWeek) {
    return {
      available: false,
      note: 'No matching week in a previous month yet.',
    };
  }
  return {
    available: true,
    week: prevMonthWeek,
    value: getValue(prevMonthWeek),
    caveat:
      'Earlier months were recorded while the brain migration was still moving underneath the numbers. Treat pre-August month-over-month comparisons as directional only.',
  };
}

export { num };
