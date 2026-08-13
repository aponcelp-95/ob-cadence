import assert from 'node:assert/strict';
import {
  METRICS, hydrateMetrics, metricLabel, metricBaseline, metricTarget,
  formatValue, formatDelta, THRESHOLDS,
} from '../lib/metrics.js';
import {
  delta, vsTargets, rowSummary, volumeGuard, maturity, standupAgenda,
} from '../lib/insights.js';
import { SEGMENTS } from '../lib/roster.js';
import { METRIC_DETAIL, REPS } from '../db/seed-data.example.js';

// Metric structure is public; definitions/baselines/targets are content and
// arrive from the database. Hydrate from the example dataset so these tests
// exercise the same merged objects the app sees at runtime.
const M = Object.fromEntries(
  hydrateMetrics(
    Object.entries(METRIC_DETAIL).map(([key, d]) => ({
      key,
      definition: d.definition ?? null,
      source: d.source ?? null,
      brain: d.brain ?? 'in',
      baseline_json: d.baseline ?? null,
      target_json: d.target ?? null,
      baseline_note: d.baselineNote ?? null,
      target_note: d.targetNote ?? null,
      brain_note: d.brainNote ?? null,
      watch: d.watch ?? null,
      active: true,
    }))
  ).map((m) => [m.key, m])
);
const HYDRATED = Object.values(M);
import { gridToNotion } from '../lib/notion-export.js';
import { detectAnomalies, ANOMALY_KINDS, summariseAnomalies } from '../lib/anomalies.js';

let pass = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; }
};

console.log('\n== metric definitions ==');
t('17 metrics, numbered 1..17 with no gaps', () => {
  assert.equal(METRICS.length, 17);
  assert.deepEqual(METRICS.map(m => m.n), Array.from({length:17},(_,i)=>i+1));
});
t('every key unique', () => {
  assert.equal(new Set(METRICS.map(m => m.key)).size, 17);
});
t('segment-specific labels resolve per segment', () => {
  const eng = M.engagement;
  assert.equal(metricLabel(eng, 'MM'), 'Engagement @ 120d');
  assert.equal(metricLabel(eng, 'SMB'), 'Engagement @ 90d');
  assert.equal(metricLabel(eng, 'EM'), 'Engagement @ 90d');
});
t('labelSuffix appends', () => {
  assert.match(metricLabel(M.days_to_first_session, 'MM'), /Median Days.*invoice past 30d/);
});
t('per-segment baselines resolve', () => {
  const eng = M.engagement;
  const d = METRIC_DETAIL.engagement;
  assert.equal(metricBaseline(eng, 'MM'), d.baseline.MM);
  assert.equal(metricBaseline(eng, 'SMB'), d.baseline.SMB);
  assert.equal(metricTarget(eng, 'MM'), d.target);
});
t('scalar baseline resolves for all segments', () => {
  assert.equal(
    metricBaseline(M.setup_complete_30d, 'EM'),
    METRIC_DETAIL.setup_complete_30d.baseline
  );
});

console.log('\n== direction awareness (the easy thing to get backwards) ==');
t('up_good: increase is green', () => {
  const d = delta(M.setup_complete_30d, 40, 50);
  assert.equal(d.improvement, true); assert.equal(d.dot, '🟢');
});
t('up_good: decrease is red', () => {
  const d = delta(M.setup_complete_30d, 50, 40);
  assert.equal(d.improvement, false); assert.equal(d.dot, '🔴');
});
t('down_good (cancellation rate): DECREASE is green', () => {
  const d = delta(M.cancellation_90d, 20, 8);
  assert.equal(d.improvement, true); assert.equal(d.dot, '🟢');
});
t('down_good (cancellation rate): increase is red', () => {
  const d = delta(M.cancellation_90d, 8, 20);
  assert.equal(d.improvement, false); assert.equal(d.dot, '🔴');
});
t('down_good (calendar days out): decrease is green', () => {
  assert.equal(delta(M.calendar_days_out, 12, 2).improvement, true);
});
t('down_good (avg tenure): decrease is green', () => {
  assert.equal(delta(M.avg_tenure_days, 80, 40).improvement, true);
});
t('down_good (no touchpoints): decrease is green', () => {
  assert.equal(delta(M.no_touchpoints_7d, 30, 5).improvement, true);
});
t('context metric gets no dot at all', () => {
  const d = delta(M.accounts, 10, 90);
  assert.equal(d.improvement, null); assert.equal(d.dot, '');
});

console.log('\n== the two thresholds ==');
t('below 5 => no dot, magnitude below', () => {
  const d = delta(M.setup_complete_30d, 50, 53);
  assert.equal(d.magnitude, 'below'); assert.equal(d.dot, ''); assert.equal(d.discuss, false);
});
t('exactly 5 => dot, not discussed', () => {
  const d = delta(M.setup_complete_30d, 50, 55);
  assert.equal(d.magnitude, 'dot'); assert.equal(d.dot, '🟢'); assert.equal(d.discuss, false);
});
t('exactly 10 => discussed', () => {
  const d = delta(M.setup_complete_30d, 50, 60);
  assert.equal(d.magnitude, 'discuss'); assert.equal(d.discuss, true);
});
t('under 1 => flat', () => {
  assert.equal(delta(M.setup_complete_30d, 25.9, 25.9).magnitude, 'flat');
  assert.equal(delta(M.stripe_30d, 24, 24.2).magnitude, 'flat');
});
t('missing value => no delta, no crash', () => {
  assert.equal(delta(M.setup_complete_30d, null, 50).value, null);
  assert.equal(delta(M.setup_complete_30d, 50, null).value, null);
});

console.log('\n== vs baseline / target, direction aware ==');
t('up_good below target does not meet', () => {
  const v = vsTargets(M.setup_complete_30d, 'SMB', 25.9);
  assert.equal(v.target.meets, false);
  assert.equal(v.baseline.meets, false);
});
t('up_good above target meets', () => {
  assert.equal(vsTargets(M.setup_complete_30d, 'SMB', 60).target.meets, true);
});
t('down_good BELOW target meets (cancellation)', () => {
  const v = vsTargets(M.cancellation_90d, 'EM', 4.3);
  assert.equal(v.target.meets, true, 'a 4.3% churn rate must count as meeting a <10% target');
  assert.equal(v.baseline.meets, true);
});
t('down_good above target fails', () => {
  assert.equal(vsTargets(M.cancellation_90d, 'EM', 21).target.meets, false);
});
t('null value yields nulls', () => {
  assert.deepEqual(vsTargets(M.setup_complete_30d, 'MM', null), {baseline:null,target:null});
});

console.log('\n== row summary with sparse weeks (the real August shape) ==');
t('Δ spans first-populated to last-populated, not literally W4-W1', () => {
  const s = rowSummary(M.setup_complete_30d, [
    {week:'W1', value:null},{week:'W2', value:50},{week:'W3', value:65},{week:'W4', value:null},
  ]);
  assert.equal(s.span.value, 15);
  assert.equal(s.spanLabel, 'Δ (W2→W3)');
  assert.equal(s.weeksFilled, 2);
});
t('month avg ignores empty weeks', () => {
  const s = rowSummary(M.setup_complete_30d, [
    {week:'W1', value:null},{week:'W2', value:20},{week:'W3', value:40},{week:'W4', value:null},
  ]);
  assert.equal(s.monthAvg, 30);
  assert.equal(s.monthAvgText, '30%');
});
t('all-empty row is safe', () => {
  const s = rowSummary(M.csat, [{week:'W1',value:null},{week:'W2',value:null}]);
  assert.equal(s.monthAvg, null); assert.equal(s.monthAvgText, '—'); assert.equal(s.span, null);
});
t('single populated week gives no span', () => {
  const s = rowSummary(M.accounts, [{week:'W1',value:null},{week:'W2',value:59}]);
  assert.equal(s.span, null);
});

console.log('\n== low-volume guard (Nico 100% on 1 account) ==');
t('100% on 1 account is flagged as an artefact', () => {
  const g = volumeGuard(M.engagement, 100, 1);
  assert.equal(g.level, 'low'); assert.match(g.text, /artefact/);
});
t('0% on 2 accounts flagged', () => {
  assert.equal(volumeGuard(M.ob_closed_successful, 0, 2).level, 'low');
});
t('mid value on small n still flagged, softer wording', () => {
  const g = volumeGuard(M.engagement, 33.3, 6);
  assert.equal(g.level, 'low'); assert.match(g.text, /Only 6 accounts/);
});
t('healthy denominator => no flag', () => {
  assert.equal(volumeGuard(M.engagement, 28.9, 76), null);
});
t('count metrics are never volume-guarded', () => {
  assert.equal(volumeGuard(M.accounts, 1, 1), null);
});
t('unknown denominator is reported as unknown', () => {
  assert.equal(volumeGuard(M.engagement, 50, null).level, 'unknown');
});
t('zero accounts => empty', () => {
  assert.equal(volumeGuard(M.engagement, 0, 0).level, 'empty');
});

console.log('\n== cohort maturity ==');
t('weekly metric has no maturity concept', () => {
  assert.equal(maturity(M.accounts, {start_date:'2026-08-10'}).applies, false);
});
t('fewer than 7 days => use previous month (Jun 1 rule)', () => {
  const m = maturity(M.setup_complete_30d, {start_date:'2026-08-10'}, new Date('2026-08-12'));
  assert.equal(m.usePreviousMonth, true);
  assert.match(m.warning, /Fewer than 7 days/);
});
t('immature cohort warns with window size', () => {
  const m = maturity(M.engagement, {start_date:'2026-08-10'}, new Date('2026-09-01'));
  assert.equal(m.usePreviousMonth, false);
  assert.equal(m.immature, true);
  assert.match(m.warning, /equal maturity/);
});
t('MM engagement reads a 120d window, SMB 90d', () => {
  assert.equal(maturity(M.engagement, {start_date:'2026-08-10'}, new Date('2026-08-30')).windowDays, 120);
  assert.equal(maturity(M.setup_complete_30d, {start_date:'2026-08-10'}, new Date('2026-08-30')).windowDays, 30);
});
t('matured cohort has no warning', () => {
  const m = maturity(M.setup_complete_30d, {start_date:'2026-08-10'}, new Date('2026-10-01'));
  assert.equal(m.immature, false); assert.equal(m.warning, null);
});

console.log('\n== standup agenda gating ==');
const segs = SEGMENTS;
const reps = REPS.map((r, i) => ({ ...r, id: i + 1 }));
const weeks = [
  { id: 5, month: '2026-08', week_no: 1, start_date: '2026-08-03', label: 'Aug W1' },
  { id: 6, month: '2026-08', week_no: 2, start_date: '2026-08-10', label: 'Aug W2' },
];
// Reps are addressed by position, not by name, so these tests hold for any
// roster. N1..N9 are just "the first rep", "the second rep", and so on.
const [N1, N2, N3, N4, N5, N6, N7, N8, N9] = reps.map((r) => r.name);
const repOf = (name) => reps.find((r) => r.name === name);

function agendaFor(entries, teamEntries = []) {
  const repValues = new Map(entries);
  const teamValues = new Map(teamEntries);
  return standupAgenda({
    metrics: HYDRATED, segments: segs, reps, weeks,
    currentWeek: weeks[1], repValues, teamValues,
    flagsByRep: new Map(), asOf: new Date('2026-10-01'),
  });
}

t('a 25-point drop with a healthy denominator is on the agenda', () => {
  const id = repOf(N1).id;
  const a = agendaFor([
    [`5|SMB|setup_complete_30d|${id}`, 38.2],
    [`6|SMB|setup_complete_30d|${id}`, 12.5],
    [`6|SMB|accounts|${id}`, 76],
  ]);
  const hit = a.find(i => i.rep?.name === N1 && i.metric.key === 'setup_complete_30d');
  assert.ok(hit, 'expected the 25-point setup drop on the agenda');
  assert.equal(hit.delta.discuss, true);
  assert.equal(hit.delta.improvement, false);
});
t('a flat week on one rep alone is NOT on the agenda', () => {
  const id = repOf(N2).id;
  const a = agendaFor([
    [`5|SMB|first_payment_60d|${id}`, 29.2],
    [`6|SMB|first_payment_60d|${id}`, 29.2],
    [`6|SMB|accounts|${id}`, 62],
  ]);
  assert.equal(a.filter(i => i.rep?.name === N2 && i.metric.key === 'first_payment_60d').length, 0);
});
t('a huge move on 1 account is suppressed', () => {
  const id = repOf(N3).id;
  const a = agendaFor([
    [`5|MM|engagement|${id}`, 0],
    [`6|MM|engagement|${id}`, 100],
    [`6|MM|accounts|${id}`, 1],
  ]);
  assert.equal(a.filter(i => i.rep?.name === N3).length, 0,
    '100% on one account must not reach the agenda');
});

// A whole sub-team sitting far below target — the shape that must NOT flood the
// agenda, or the +/-10 rule is pointless. Every week here is flat.
const SUBTEAM_SETUP = [
  [N1, 12.5, 76], [N2, 16.7, 62], [N3, 33.3, 6],  [N4, 28, 62],
  [N5, 36.4, 73], [N6, 33.3, 64], [N7, 0, 24],    [N8, 0, 9],
  [N9, 28.6, 56],
];
function subteamAgenda() {
  const entries = [];
  for (const [name, v, acc] of SUBTEAM_SETUP) {
    const id = repOf(name).id;
    entries.push([`5|SMB|setup_complete_30d|${id}`, v]);
    entries.push([`6|SMB|setup_complete_30d|${id}`, v]);
    entries.push([`6|SMB|accounts|${id}`, acc]);
  }
  return agendaFor(entries).filter(i => i.metric.key === 'setup_complete_30d');
}
t('a whole sub-team below target does NOT flood the agenda', () => {
  const a = subteamAgenda();
  assert.ok(a.length <= 3,
    `expected at most 3 outliers out of 9 reps, got ${a.length}: ${a.map(i => i.rep?.name).join(', ')}`);
});
t('the worst sub-team outlier IS surfaced, flat week or not', () => {
  const a = subteamAgenda();
  const worst = a.find(i => i.rep?.name === N7); // 0% against a median of ~28%
  assert.ok(worst, 'a rep at 0% against a sub-team median of ~28% should surface');
  assert.equal(worst.delta.discuss, false, 'their week was flat');
  assert.equal(worst.reason, 'behind sub-team');
  assert.match(worst.peerGap.text, /sub-team median/);
  assert.equal(worst.peerGap.better, false);
});
t('low-volume reps are excluded from the peer median', () => {
  const a = subteamAgenda();
  // N3 (6 accounts) and N8 (9 accounts) fall under the volume floor.
  assert.equal(a.filter(i => [N3, N8].includes(i.rep?.name)).length, 0);
  const withGap = a.find(i => i.peerGap);
  assert.ok(withGap.peerGap.peers <= 7, 'peer count should exclude the low-volume rows');
});
t('a good-side outlier is surfaced too, labelled as ahead', () => {
  const entries = [];
  const flat = [[N1, 30], [N2, 32], [N4, 28], [N5, 31], [N6, 78]];
  for (const [name, v] of flat) {
    const id = repOf(name).id;
    entries.push([`5|EM|data_entry_30d|${id}`, v]);
    entries.push([`6|EM|data_entry_30d|${id}`, v]);
    entries.push([`6|EM|accounts|${id}`, 40]);
  }
  const a = agendaFor(entries).filter(i => i.metric.key === 'data_entry_30d');
  const ahead = a.find(i => i.rep?.name === N6);
  assert.ok(ahead, 'a rep far ahead of their sub-team should surface for replication');
  assert.equal(ahead.peerGap.better, true);
  assert.equal(ahead.reason, 'ahead of sub-team');
});
t('a single populated rep is never called an outlier', () => {
  const id = repOf(N5).id;
  const a = agendaFor([
    [`5|SMB|setup_complete_30d|${id}`, 36.4],
    [`6|SMB|setup_complete_30d|${id}`, 36.4],
    [`6|SMB|accounts|${id}`, 73],
  ]);
  assert.equal(a.filter(i => i.metric.key === 'setup_complete_30d').length, 0,
    'one rep is not a sub-team to be an outlier against');
});
t('context metrics never produce peer-gap items', () => {
  const entries = [];
  for (const [name, v] of [[N1, 76], [N2, 62], [N4, 62], [N5, 73], [N6, 2]]) {
    const id = repOf(name).id;
    entries.push([`5|SMB|accounts|${id}`, v]);
    entries.push([`6|SMB|accounts|${id}`, v]);
  }
  assert.equal(agendaFor(entries).filter(i => i.metric.key === 'accounts').length, 0);
});
t('team-level move outranks an equal rep move', () => {
  const id = repOf(N5).id;
  const a = agendaFor(
    [[`5|MM|data_entry_30d|${id}`, 58.8], [`6|MM|data_entry_30d|${id}`, 22.7], [`6|MM|accounts|${id}`, 59]],
    [[`5|MM|data_entry_30d`, 58.8], [`6|MM|data_entry_30d`, 22.7]]
  );
  assert.equal(a[0].scope, 'team');
});
t('explained moves rank below unexplained ones of equal size', () => {
  const explained = repOf(N7).id, unexplained = repOf(N1).id;
  const repValues = new Map([
    [`5|SMB|setup_complete_30d|${explained}`, 34.1],
    [`6|SMB|setup_complete_30d|${explained}`, 0],
    [`6|SMB|accounts|${explained}`, 24],
    [`5|SMB|data_entry_30d|${unexplained}`, 50],
    [`6|SMB|data_entry_30d|${unexplained}`, 15.9],
    [`6|SMB|accounts|${unexplained}`, 76],
  ]);
  const flags = new Map([[N7, [{ kind: 'out_medical', note: 'On medical leave.' }]]]);
  const a = standupAgenda({
    metrics: HYDRATED, segments: segs, reps, weeks, currentWeek: weeks[1],
    repValues, teamValues: new Map(), flagsByRep: flags, asOf: new Date('2026-10-01'),
  });
  const iExplained = a.findIndex(i => i.rep?.name === N7 && i.metric.key === 'setup_complete_30d');
  const iUnexplained = a.findIndex(i => i.rep?.name === N1 && i.metric.key === 'data_entry_30d');
  assert.ok(iExplained > iUnexplained,
    'the explained 34pt drop should rank below the unexplained 34pt drop');
  assert.match(a[iExplained].context.join(' '), /medical leave/);
});
t('empty grid produces an empty agenda, no crash', () => {
  assert.deepEqual(agendaFor([]), []);
});

console.log('\n== anomaly detection ==');

const A_WEEKS = [
  { id: 1, month: '2026-07', week_no: 1, start_date: '2026-07-06', label: 'Jul W1' },
  { id: 2, month: '2026-07', week_no: 2, start_date: '2026-07-13', label: 'Jul W2' },
  { id: 3, month: '2026-07', week_no: 3, start_date: '2026-07-20', label: 'Jul W3' },
  { id: 4, month: '2026-08', week_no: 1, start_date: '2026-08-03', label: 'Aug W1' },
  { id: 5, month: '2026-08', week_no: 2, start_date: '2026-08-10', label: 'Aug W2' },
  { id: 6, month: '2026-08', week_no: 3, start_date: '2026-08-17', label: 'Aug W3' },
];
const A_SEG = [SEGMENTS[1]]; // SMB only, to keep fixtures readable

function detect(repEntries, teamEntries, { week = A_WEEKS[5], flags = new Map() } = {}) {
  return detectAnomalies({
    metrics: HYDRATED, segments: A_SEG, reps, weeks: A_WEEKS, week,
    repValues: new Map(repEntries), teamValues: new Map(teamEntries),
    flagsByRep: flags, asOf: new Date('2026-12-01'),
  });
}
// Give every rep a healthy account count so nothing is volume-suppressed.
const accounts = (weekId, n = 60) =>
  reps.map((r) => [`${weekId}|SMB|accounts|${r.id}`, n]);

t('every anomaly kind has a label and a plain-language blurb', () => {
  for (const k of ['wow', 'spread', 'mom', 'sustained', 'drift']) {
    assert.ok(ANOMALY_KINDS[k]?.label, `${k} missing label`);
    assert.ok(ANOMALY_KINDS[k]?.blurb.length > 40, `${k} blurb too thin`);
  }
});

t('a 25-point one-week drop is reported with plain language and a next step', () => {
  const id = reps[0].id;
  const a = detect([
    ...accounts(5), ...accounts(6),
    [`5|SMB|setup_complete_30d|${id}`, 40],
    [`6|SMB|setup_complete_30d|${id}`, 15],
  ], []);
  const hit = a.find((x) => x.kind === 'wow' && x.rep?.id === id);
  assert.ok(hit, 'expected a week-over-week anomaly');
  assert.equal(hit.good, false);
  assert.match(hit.plain, /Last week 40%, this week 15%/);
  assert.match(hit.plain, /real deterioration/);
  assert.ok(hit.soWhat.length > 10, 'should say what to do');
  assert.ok(hit.severity > 0 && hit.severity <= 100);
  assert.equal(hit.evidence.length, 3);
});

t('a one-week move in the good direction is labelled good, not a problem', () => {
  const id = reps[0].id;
  const a = detect([
    ...accounts(5), ...accounts(6),
    [`5|SMB|cancellation_90d|${id}`, 25],
    [`6|SMB|cancellation_90d|${id}`, 8],
  ], []);
  const hit = a.find((x) => x.kind === 'wow' && x.rep?.id === id);
  assert.ok(hit, 'a big churn improvement should still be surfaced');
  assert.equal(hit.good, true, 'churn falling 17 points is good, not bad');
  assert.match(hit.soWhat, /repeated|copy/i);
});

t('wide spread within a sub-team is detected and names best and worst', () => {
  // Range 0 -> 60 = 60 points, well over 2x the 10-point threshold.
  const vals = [0, 10, 20, 30, 45, 60];
  const entries = [...accounts(6)];
  vals.forEach((v, i) => entries.push([`6|SMB|setup_complete_30d|${reps[i].id}`, v]));
  const a = detect(entries, []);
  const hit = a.find((x) => x.kind === 'spread');
  assert.ok(hit, 'expected a spread anomaly');
  assert.equal(hit.spread.reps, 6);
  assert.equal(hit.spread.range, 60);
  assert.match(hit.plain, /same kind of account/);
  assert.ok(hit.soWhat.includes(reps[5].name), 'should name the strongest rep');
  assert.ok(hit.soWhat.includes(reps[0].name), 'should name the weakest rep');
});

t('a tight sub-team produces no spread anomaly', () => {
  const entries = [...accounts(6)];
  [30, 32, 31, 33, 30, 34].forEach((v, i) =>
    entries.push([`6|SMB|setup_complete_30d|${reps[i].id}`, v])
  );
  assert.equal(detect(entries, []).filter((x) => x.kind === 'spread').length, 0);
});

t('spread respects direction — best is the LOWEST on a lower-is-better metric', () => {
  const entries = [...accounts(6)];
  [2, 10, 18, 26, 34, 42].forEach((v, i) =>
    entries.push([`6|SMB|cancellation_90d|${reps[i].id}`, v])
  );
  const hit = detect(entries, []).find((x) => x.kind === 'spread');
  assert.ok(hit);
  assert.ok(hit.soWhat.startsWith(reps[0].name), 'lowest churn is the best performer');
});

t('spread ignores reps whose percentage rests on too few accounts', () => {
  const entries = [];
  // Four solid reps, tightly grouped; one rep at 100% on a single account.
  [30, 31, 32, 33].forEach((v, i) => {
    entries.push([`6|SMB|setup_complete_30d|${reps[i].id}`, v]);
    entries.push([`6|SMB|accounts|${reps[i].id}`, 60]);
  });
  entries.push([`6|SMB|setup_complete_30d|${reps[4].id}`, 100]);
  entries.push([`6|SMB|accounts|${reps[4].id}`, 1]);
  const spread = detect(entries, []).filter((x) => x.kind === 'spread');
  assert.equal(spread.length, 0, '100% of one account must not create a fake spread');
});

t('month over month compares month averages at team level', () => {
  const team = [
    ['1|SMB|setup_complete_30d', 50], ['2|SMB|setup_complete_30d', 52], ['3|SMB|setup_complete_30d', 48],
    ['4|SMB|setup_complete_30d', 30], ['5|SMB|setup_complete_30d', 28], ['6|SMB|setup_complete_30d', 32],
  ];
  const hit = detect([], team).find((x) => x.kind === 'mom');
  assert.ok(hit, 'expected a month-over-month anomaly');
  assert.equal(hit.good, false);
  assert.match(hit.plain, /50% last month and 30% this month/);
  assert.match(hit.maturity ?? '', /equal maturity/);
});

t('three weeks moving the same way is flagged as a trend, not noise', () => {
  // Each step is only 4 points — under the discuss threshold on its own.
  const team = [
    ['4|SMB|setup_complete_30d', 40],
    ['5|SMB|setup_complete_30d', 36],
    ['6|SMB|setup_complete_30d', 32],
  ];
  const hit = detect([], team).find((x) => x.kind === 'sustained');
  assert.ok(hit, 'a consistent run should surface even when each step is small');
  assert.equal(hit.good, false);
  assert.match(hit.plain, /consecutive weeks/);
  assert.equal(hit.evidence.length, 3);
});

t('a team figure that contradicts its rep rows is flagged', () => {
  const entries = [...accounts(6)];
  [30, 31, 32, 33, 30].forEach((v, i) =>
    entries.push([`6|SMB|setup_complete_30d|${reps[i].id}`, v])
  );
  const hit = detect(entries, [['6|SMB|setup_complete_30d', 75]]).find((x) => x.kind === 'drift');
  assert.ok(hit, 'expected a drift anomaly');
  assert.match(hit.plain, /does not match|gap of/);
  assert.match(hit.soWhat, /which is right/);
});

t('a team figure close to its rep rows is not flagged', () => {
  const entries = [...accounts(6)];
  [30, 31, 32, 33, 30].forEach((v, i) =>
    entries.push([`6|SMB|setup_complete_30d|${reps[i].id}`, v])
  );
  assert.equal(
    detect(entries, [['6|SMB|setup_complete_30d', 33]]).filter((x) => x.kind === 'drift').length,
    0
  );
});

t('anomalies come back ranked worst-first and carry stable ids', () => {
  const id0 = reps[0].id, id1 = reps[1].id;
  const a = detect([
    ...accounts(5), ...accounts(6),
    [`5|SMB|setup_complete_30d|${id0}`, 60], [`6|SMB|setup_complete_30d|${id0}`, 10], // 50pt
    [`5|SMB|setup_complete_30d|${id1}`, 40], [`6|SMB|setup_complete_30d|${id1}`, 28], // 12pt
  ], []);
  const sev = a.map((x) => x.severity);
  assert.deepEqual(sev, [...sev].sort((x, y) => y - x), 'must be sorted by severity');
  assert.equal(new Set(a.map((x) => x.id)).size, a.length, 'ids must be unique');
});

t('explained moves are ranked below unexplained ones of the same size', () => {
  const explained = reps[0], plain = reps[1];
  const entries = [
    ...accounts(5), ...accounts(6),
    [`5|SMB|setup_complete_30d|${explained.id}`, 40], [`6|SMB|setup_complete_30d|${explained.id}`, 15],
    [`5|SMB|data_entry_30d|${plain.id}`, 40], [`6|SMB|data_entry_30d|${plain.id}`, 15],
  ];
  const flags = new Map([[explained.name, [{ kind: 'out_medical', note: 'On medical leave.' }]]]);
  const a = detect(entries, [], { flags });
  const iExplained = a.findIndex((x) => x.rep?.id === explained.id && x.kind === 'wow');
  const iPlain = a.findIndex((x) => x.rep?.id === plain.id && x.kind === 'wow');
  assert.ok(iExplained > iPlain, 'a medically-explained drop should rank lower');
  assert.match(a[iExplained].context.join(' '), /medical leave/);
});

t('summary splits good from bad and surfaces the five worst', () => {
  const entries = [...accounts(5), ...accounts(6)];
  reps.slice(0, 8).forEach((r, i) => {
    entries.push([`5|SMB|setup_complete_30d|${r.id}`, 60]);
    entries.push([`6|SMB|setup_complete_30d|${r.id}`, 60 - (i + 2) * 6]);
  });
  const a = detect(entries, []);
  const s = summariseAnomalies(a);
  assert.equal(s.total, a.length);
  assert.equal(s.bad + s.good, s.total);
  assert.ok(s.worst.length <= 5);
  assert.ok(s.worst.every((x) => !x.good), 'worst list must contain only problems');
  assert.ok(s.byKind.wow.total > 0);
});

t('an empty grid produces no anomalies', () => {
  assert.deepEqual(detect([], []), []);
});

t('context metrics never produce spread anomalies', () => {
  const entries = [];
  [1, 20, 40, 60, 90, 120].forEach((v, i) =>
    entries.push([`6|SMB|accounts|${reps[i].id}`, v])
  );
  assert.equal(detect(entries, []).filter((x) => x.kind === 'spread').length, 0);
});

console.log('\n== formatting ==');
t('units render correctly', () => {
  assert.equal(formatValue(25.9, 'pct'), '25.9%');
  assert.equal(formatValue(43, 'days'), '43d');
  assert.equal(formatValue(115, 'count'), '115');
  assert.equal(formatValue(null, 'pct'), '—');
  assert.equal(formatValue(28, 'pct'), '28%', 'integers should not gain a .0');
});
t('deltas carry sign and unit', () => {
  assert.equal(formatDelta(7, 'pct'), '+7pp');
  assert.equal(formatDelta(-25.7, 'pct'), '-25.7pp');
  assert.equal(formatDelta(3, 'days'), '+3d');
  assert.equal(formatDelta(-5, 'count'), '-5');
});

console.log('\n== Notion export round-trip ==');
t('grid renders a Notion table with header, reps, footer', () => {
  const metric = M.setup_complete_30d;
  const grid = {
    metric, segment: { code: 'SMB', name: 'SMB' },
    weekCols: [{ week_no: 1, label: 'Aug W1' }, { week_no: 2, label: 'Aug W2' }],
    aggregateLabel: 'Team Avg',
    rows: [{
      rep: { name: REPS[0].name, lead: REPS[0].lead },
      cells: [
        { value: 38.2, delta: delta(metric, null, null) },
        { value: 12.5, delta: delta(metric, 38.2, 12.5) },
      ],
      summary: rowSummary(metric, [{ week: 'Aug W1', value: 38.2 }, { week: 'Aug W2', value: 12.5 }]),
    }],
    footer: [{ entered: 25.9 }, { entered: 25.9 }],
    footerSummary: rowSummary(metric, [{ week: 'Aug W1', value: 25.9 }, { week: 'Aug W2', value: 25.9 }]),
  };
  const md = gridToNotion(grid);
  assert.match(md, /### Setup Complete @ 30d/);
  assert.match(md, /<table header-row="true">/);
  assert.ok(md.includes(`<td>${REPS[0].name}</td>`));
  assert.match(md, /12\.5% \(-25\.7pp\) 🔴/);
  assert.match(md, /\*\*Team Avg\*\*/);
  assert.match(md, /<td>W1<\/td>/);
});

console.log(`\n${pass} assertions passed${process.exitCode ? ' — WITH FAILURES' : ''}\n`);
