// Anomaly detection, written to be read by a human in a meeting.
//
// The standup agenda (lib/insights.js) answers "what should we walk through".
// This answers the broader question — "what looks wrong here" — across five
// kinds of anomaly, each with a plain-language explanation of what it means and
// what to do about it. No jargon, no bare deltas.
//
//   wow       a rep or team moved a lot since last week
//   spread    reps in the same sub-team are far apart on the same metric
//   mom       a month is materially different from the month before
//   sustained a metric has moved the same way several weeks running
//   drift     an entered team figure disagrees with the rep rows behind it
//
// Every anomaly carries a `severity` (0-100) so the whole set can be ranked
// against each other regardless of kind, unit, or metric.

import {
  THRESHOLDS,
  metricLabel,
  metricBaseline,
  metricTarget,
  formatValue,
  formatDelta,
} from './metrics.js';
import { delta, volumeGuard, maturity, num } from './insights.js';

const MIN_PEERS = 4;

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function discussFor(metric) {
  return THRESHOLDS.discuss[metric.unit] ?? 10;
}

/** Normalise "how big is this" onto 0-100 so kinds can be ranked together. */
function severityFrom(magnitude, threshold, { cap = 3, weight = 1 } = {}) {
  const ratio = Math.min(Math.abs(magnitude) / threshold, cap) / cap;
  return Math.round(ratio * 100 * weight);
}

/** "higher"/"lower" phrased so it reads correctly for lower-is-better metrics. */
function directionWords(metric) {
  return metric.direction === 'down_good'
    ? { up: 'worse', down: 'better', goodWay: 'down' }
    : { up: 'better', down: 'worse', goodWay: 'up' };
}

export function detectAnomalies({
  metrics,
  segments,
  reps,
  weeks,
  week,
  repValues,
  teamValues,
  flagsByRep = new Map(),
  asOf = new Date(),
}) {
  const out = [];
  const idx = weeks.findIndex((w) => w.id === week.id);
  const prevWeek = idx > 0 ? weeks[idx - 1] : null;
  const monthWeeks = weeks.filter((w) => w.month === week.month);
  const prevMonth = [...new Set(weeks.map((w) => w.month))]
    .sort()
    .filter((m) => m < week.month)
    .pop();
  const prevMonthWeeks = prevMonth ? weeks.filter((w) => w.month === prevMonth) : [];

  const repVal = (w, seg, key, rep) => repValues.get(`${w.id}|${seg}|${key}|${rep}`) ?? null;
  const teamVal = (w, seg, key) => teamValues.get(`${w.id}|${seg}|${key}`) ?? null;

  for (const metric of metrics) {
    if (metric.active === false) continue;
    const threshold = discussFor(metric);
    const words = directionWords(metric);

    for (const seg of segments) {
      const label = metricLabel(metric, seg.code);
      const mat = maturity(metric, week, asOf);

      // Usable rep values this week: real numbers on a denominator big enough
      // for the percentage to mean anything.
      const usable = [];
      for (const rep of reps) {
        const v = repVal(week, seg.code, metric.key, rep.id);
        if (num(v) === null) continue;
        const acc = repVal(week, seg.code, 'accounts', rep.id);
        const vg = volumeGuard(metric, v, acc);
        if (vg && (vg.level === 'low' || vg.level === 'empty')) continue;
        usable.push({ rep, value: Number(v), accounts: acc });
      }

      // ---------------------------------------------------------- 1. week over week
      if (prevWeek) {
        for (const { rep } of usable) {
          const prev = repVal(prevWeek, seg.code, metric.key, rep.id);
          const curr = repVal(week, seg.code, metric.key, rep.id);
          const d = delta(metric, prev, curr);
          if (!d.discuss) continue;

          const context = (flagsByRep.get(rep.name) ?? []).map((f) => f.note);
          const worse = d.improvement === false;
          out.push({
            kind: 'wow',
            scope: 'rep',
            severity: severityFrom(d.abs, threshold, { weight: context.length ? 0.7 : 1 }),
            segment: seg,
            metric,
            rep,
            short: `${rep.name} — ${label}`,
            move: `${formatValue(prev, metric.unit)} → ${formatValue(curr, metric.unit)}`,
            title: `${rep.name} moved ${Math.abs(Math.round(d.value * 10) / 10)}${
              metric.unit === 'pct' ? ' points' : ''
            } ${worse ? 'the wrong way' : 'the right way'} on ${label}`,
            plain:
              `Last week ${formatValue(prev, metric.unit)}, this week ${formatValue(curr, metric.unit)}` +
              ` — a ${formatDelta(d.value, metric.unit)} swing in one week.` +
              (worse
                ? ` That is a real deterioration, not noise.`
                : ` Worth understanding why so it can be repeated elsewhere.`),
            soWhat: worse
              ? `Find the process reason before the next cohort closes.`
              : `Ask what changed and whether the rest of the sub-team can copy it.`,
            evidence: [
              { label: prevWeek.label, value: formatValue(prev, metric.unit) },
              { label: week.label, value: formatValue(curr, metric.unit) },
              { label: 'Change', value: formatDelta(d.value, metric.unit) },
            ],
            context,
            maturity: mat.warning ?? null,
            good: d.improvement === true,
          });
        }

        const tPrev = teamVal(prevWeek, seg.code, metric.key);
        const tCurr = teamVal(week, seg.code, metric.key);
        const dTeam = delta(metric, tPrev, tCurr);
        if (dTeam.discuss) {
          out.push({
            kind: 'wow',
            scope: 'team',
            severity: severityFrom(dTeam.abs, threshold, { weight: 1.3 }),
            segment: seg,
            metric,
            rep: null,
            short: `All of ${seg.name} — ${label}`,
            move: `${formatValue(tPrev, metric.unit)} → ${formatValue(tCurr, metric.unit)}`,
            title: `${seg.name} as a whole moved ${formatDelta(dTeam.value, metric.unit)} on ${label}`,
            plain:
              `The whole sub-team figure went from ${formatValue(tPrev, metric.unit)} to ` +
              `${formatValue(tCurr, metric.unit)}. A team-level move of this size is not one rep — ` +
              `something changed in how the segment is working.`,
            soWhat: `Look for a shared cause: an intake change, a reassignment, a process or product change.`,
            evidence: [
              { label: prevWeek.label, value: formatValue(tPrev, metric.unit) },
              { label: week.label, value: formatValue(tCurr, metric.unit) },
              { label: 'Change', value: formatDelta(dTeam.value, metric.unit) },
            ],
            context: [],
            maturity: mat.warning ?? null,
            good: dTeam.improvement === true,
          });
        }
      }

      // ------------------------------------------------- 2. spread inside a sub-team
      if (usable.length >= MIN_PEERS && metric.direction !== 'context') {
        const values = usable.map((u) => u.value);
        const lo = Math.min(...values);
        const hi = Math.max(...values);
        const range = hi - lo;
        const mid = median(values);

        if (range >= threshold * 2) {
          const worst = usable.find(
            (u) => u.value === (metric.direction === 'down_good' ? hi : lo)
          );
          const best = usable.find(
            (u) => u.value === (metric.direction === 'down_good' ? lo : hi)
          );
          out.push({
            kind: 'spread',
            scope: 'segment',
            severity: severityFrom(range, threshold * 2, { weight: 1.1 }),
            segment: seg,
            metric,
            rep: null,
            short: `${seg.name} reps are far apart — ${label}`,
            move: `${formatValue(lo, metric.unit)} to ${formatValue(hi, metric.unit)}`,
            title: `${seg.name} reps are ${Math.round(range)}${
              metric.unit === 'pct' ? ' points' : ''
            } apart on ${label}`,
            plain:
              `Across ${usable.length} reps carrying enough accounts to count, ${label} runs from ` +
              `${formatValue(lo, metric.unit)} to ${formatValue(hi, metric.unit)}, with the middle of the ` +
              `group at ${formatValue(mid, metric.unit)}. Reps in the same sub-team are working the same ` +
              `kind of account, so a gap this wide is about how they work, not who they got.`,
            soWhat:
              `${best?.rep.name ?? 'The strongest rep'} is doing something ${
                worst?.rep.name ?? 'the weakest'
              } is not. Find out what, and make it the standard.`,
            evidence: [
              { label: `Best (${best?.rep.name ?? '—'})`, value: formatValue(best?.value, metric.unit) },
              { label: 'Middle of the group', value: formatValue(mid, metric.unit) },
              { label: `Worst (${worst?.rep.name ?? '—'})`, value: formatValue(worst?.value, metric.unit) },
              { label: 'Reps counted', value: String(usable.length) },
            ],
            context: [],
            maturity: mat.warning ?? null,
            good: false,
            spread: { lo, hi, range, median: mid, reps: usable.length },
          });
        }
      }

      // ------------------------------------------------------- 3. month over month
      if (prevMonthWeeks.length) {
        const avgOf = (ws) => {
          const vals = ws
            .map((w) => teamVal(w, seg.code, metric.key))
            .filter((v) => num(v) !== null)
            .map(Number);
          return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
        };
        const thisAvg = avgOf(monthWeeks);
        const prevAvg = avgOf(prevMonthWeeks);
        const d = delta(metric, prevAvg, thisAvg);

        if (d.discuss) {
          out.push({
            kind: 'mom',
            scope: 'team',
            severity: severityFrom(d.abs, threshold, { weight: 1.2 }),
            segment: seg,
            metric,
            rep: null,
            short: `${seg.name} vs last month — ${label}`,
            move: `${formatValue(prevAvg, metric.unit)} → ${formatValue(thisAvg, metric.unit)}`,
            title: `${seg.name} is running ${formatDelta(d.value, metric.unit)} on ${label} versus last month`,
            plain:
              `Averaged across the weeks recorded, ${label} for ${seg.name} was ` +
              `${formatValue(prevAvg, metric.unit)} last month and ${formatValue(thisAvg, metric.unit)} ` +
              `this month. Month-over-month is steadier than week-over-week, so a gap here is more ` +
              `likely to be real.`,
            soWhat:
              metric.timing === 'm3'
                ? `Confirm both months are compared at the same cohort maturity before acting on it.`
                : `Treat this as the trend, and check whether the weekly numbers agree with it.`,
            evidence: [
              { label: 'Last month average', value: formatValue(prevAvg, metric.unit) },
              { label: 'This month average', value: formatValue(thisAvg, metric.unit) },
              { label: 'Change', value: formatDelta(d.value, metric.unit) },
            ],
            context: [],
            maturity:
              metric.timing === 'm3'
                ? 'Cohort metric — only comparable month to month at equal maturity.'
                : null,
            good: d.improvement === true,
          });
        }
      }

      // --------------------------------------------- 4. sustained direction of travel
      const series = monthWeeks
        .map((w) => ({ w, v: teamVal(w, seg.code, metric.key) }))
        .filter((x) => num(x.v) !== null);
      if (series.length >= 3) {
        let run = 1;
        let bestRun = 1;
        let runDir = 0;
        for (let i = 1; i < series.length; i++) {
          const step = Number(series[i].v) - Number(series[i - 1].v);
          const dir = Math.sign(step);
          if (dir !== 0 && dir === runDir) run++;
          else {
            runDir = dir;
            run = dir === 0 ? 1 : 2;
          }
          bestRun = Math.max(bestRun, run);
        }
        const total = Number(series[series.length - 1].v) - Number(series[0].v);
        if (bestRun >= 3 && Math.abs(total) >= threshold / 2) {
          const improving =
            metric.direction === 'down_good' ? total < 0 : total > 0;
          out.push({
            kind: 'sustained',
            scope: 'team',
            severity: severityFrom(Math.abs(total), threshold, { weight: 0.9 }),
            segment: seg,
            metric,
            rep: null,
            short: `${seg.name} ${bestRun} weeks in a row — ${label}`,
            move: `${formatValue(series[0].v, metric.unit)} → ${formatValue(series[series.length - 1].v, metric.unit)}`,
            title: `${seg.name} has moved the same way ${bestRun} weeks running on ${label}`,
            plain:
              `${label} has gone ${improving ? 'the right way' : 'the wrong way'} for ` +
              `${bestRun} consecutive weeks, ${formatValue(series[0].v, metric.unit)} to ` +
              `${formatValue(series[series.length - 1].v, metric.unit)} across the month. ` +
              `A single week can be noise; a run in one direction usually is not.`,
            soWhat: improving
              ? `Whatever changed is working — write it down before it gets lost.`
              : `This is a trend, not a blip. It will not fix itself.`,
            evidence: series.map((s) => ({
              label: s.w.label,
              value: formatValue(s.v, metric.unit),
            })),
            context: [],
            maturity: mat.warning ?? null,
            good: improving,
          });
        }
      }

      // ------------------------------------------ 5. team figure vs the rep rows
      const entered = teamVal(week, seg.code, metric.key);
      if (num(entered) !== null && usable.length >= MIN_PEERS && metric.unit === 'pct') {
        const weighted = usable.filter((u) => num(u.accounts) !== null && Number(u.accounts) > 0);
        const computed = weighted.length
          ? weighted.reduce((a, u) => a + u.value * Number(u.accounts), 0) /
            weighted.reduce((a, u) => a + Number(u.accounts), 0)
          : usable.reduce((a, u) => a + u.value, 0) / usable.length;
        const gap = Number(entered) - computed;
        if (Math.abs(gap) >= threshold) {
          out.push({
            kind: 'drift',
            scope: 'segment',
            severity: severityFrom(Math.abs(gap), threshold, { weight: 0.8 }),
            segment: seg,
            metric,
            rep: null,
            short: `${seg.name} totals don't add up — ${label}`,
            move: `${formatValue(entered, metric.unit)} vs ${formatValue(computed, metric.unit)}`,
            title: `${seg.name}'s ${label} team figure does not match its rep rows`,
            plain:
              `The team figure entered is ${formatValue(entered, metric.unit)}, but weighting the ` +
              `${usable.length} rep rows by their account counts gives ` +
              `${formatValue(computed, metric.unit)} — a gap of ${formatDelta(gap, metric.unit)}. ` +
              `Some gap is expected because the dashboard weights differently, but a gap this big ` +
              `usually means one of the two numbers came from the wrong place.`,
            soWhat: `Check which is right before either number is used in a decision.`,
            evidence: [
              { label: 'Entered team figure', value: formatValue(entered, metric.unit) },
              { label: 'From the rep rows', value: formatValue(computed, metric.unit) },
              { label: 'Gap', value: formatDelta(gap, metric.unit) },
            ],
            context: [],
            maturity: null,
            good: false,
          });
        }
      }
    }
  }

  out.sort((a, b) => b.severity - a.severity);
  out.forEach((a, i) => {
    a.id = `${a.kind}-${a.segment.code}-${a.metric.key}-${a.rep?.id ?? 'team'}-${i}`;
  });
  return out;
}

export const ANOMALY_KINDS = {
  wow: {
    label: 'Moved sharply since last week',
    blurb:
      'A rep or a whole sub-team changed by 10 points or more in one week. Big single-week moves are either a real process change or a data problem — both are worth a minute.',
  },
  spread: {
    label: 'Reps in the same sub-team are far apart',
    blurb:
      'Within one sub-team, the gap between the best and worst rep is more than twice the discuss threshold. Same segment means comparable accounts, so a wide gap points at how people work rather than what they were given.',
  },
  mom: {
    label: 'This month differs from last month',
    blurb:
      'Comparing the average of the weeks recorded in each month. Steadier than week-over-week, so treat these as the more trustworthy signal — at equal cohort maturity.',
  },
  sustained: {
    label: 'Moving the same way several weeks running',
    blurb:
      'Three or more consecutive weeks in one direction. Individually below the discuss threshold, together a trend.',
  },
  drift: {
    label: 'Team figure disagrees with its rep rows',
    blurb:
      'The entered sub-team percentage is far from what the rep rows imply once weighted by account count. Usually means one of the two came from the wrong view.',
  },
};

export function summariseAnomalies(anomalies) {
  const byKind = {};
  for (const a of anomalies) {
    byKind[a.kind] ??= { total: 0, bad: 0, good: 0, top: null };
    byKind[a.kind].total++;
    if (a.good) byKind[a.kind].good++;
    else byKind[a.kind].bad++;
    if (!byKind[a.kind].top) byKind[a.kind].top = a;
  }
  return {
    total: anomalies.length,
    bad: anomalies.filter((a) => !a.good).length,
    good: anomalies.filter((a) => a.good).length,
    byKind,
    worst: anomalies.filter((a) => !a.good).slice(0, 5),
  };
}
