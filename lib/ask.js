// "Ask a question about the data".
//
// Two layers, and the first one always works:
//
//   1. A deterministic resolver that recognises the question shapes people
//      actually ask in this meeting and answers them from the database. No API
//      key, no cost, no chance of a made-up number.
//   2. If ANTHROPIC_API_KEY is set, anything the resolver does not recognise is
//      answered by Claude, given a compact digest of the same data plus the
//      detected anomalies. The digest is built here so the model never has to
//      guess a figure — every number it can cite is in front of it.
//
// Layer 2 degrades silently: no key, or no SDK installed, and the page simply
// says which question shapes it can answer.

import { metricLabel, metricBaseline, metricTarget, formatValue, formatDelta } from './metrics.js';
import { num } from './insights.js';

const MODEL = 'claude-opus-5';

// ---------------------------------------------------------------- resolvers

const norm = (s) => String(s ?? '').toLowerCase().trim();

function findMetric(q, metrics) {
  const t = norm(q);
  // Longest label first so "data entry + stripe" wins over "data entry".
  const candidates = metrics
    .flatMap((m) => {
      const labels = typeof m.label === 'string' ? [m.label] : Object.values(m.label);
      return labels.map((l) => ({ metric: m, label: norm(l) }));
    })
    .sort((a, b) => b.label.length - a.label.length);
  for (const c of candidates) if (t.includes(c.label)) return c.metric;

  const aliases = [
    [['setup complete', 'setup'], 'setup_complete_30d'],
    [['data entry and stripe', 'data entry + stripe'], 'data_entry_stripe_30d'],
    [['data entry'], 'data_entry_30d'],
    [['stripe'], 'stripe_30d'],
    [['first payment', 'payment'], 'first_payment_60d'],
    [['engagement', 'engaged'], 'engagement'],
    [['cancellation request', 'cr rate'], 'cancellation_request_90d'],
    [['cancellation', 'churn', 'churned'], 'cancellation_90d'],
    [['touchpoint', 'no contact', 'not contacted'], 'no_touchpoints_7d'],
    [['closed', 'ob closed', 'successful'], 'ob_closed_successful'],
    [['risk'], 'risk_or_cr_last_week'],
    [['tenure', 'age of accounts'], 'avg_tenure_days'],
    [['calendar', 'availability', 'days out', 'capacity'], 'calendar_days_out'],
    [['first session', 'first attended', 'time to first'], 'days_to_first_session'],
    [['csat', 'satisfaction'], 'csat'],
    [['new accounts', 'added'], 'new_accounts_last_week'],
    [['accounts', 'book', 'volume'], 'accounts'],
  ];
  for (const [words, key] of aliases) {
    if (words.some((w) => t.includes(w))) {
      const m = metrics.find((x) => x.key === key);
      if (m) return m;
    }
  }
  return null;
}

function findSegment(q, segments) {
  const t = norm(q);
  for (const s of segments) {
    if (t.includes(norm(s.name))) return s;
    if (s.code === 'MM' && (t.includes('mid market') || t.includes('mid-market') || t.includes('mm')))
      return s;
    if (s.code === 'EM' && t.includes('emerging')) return s;
    if (s.code === 'SMB' && t.includes('smb')) return s;
  }
  return null;
}

function findRep(q, reps, aliases) {
  const t = norm(q);
  let best = null;
  for (const r of reps) {
    const full = norm(r.name);
    const last = norm(r.name.split(' ').pop());
    if (t.includes(full)) return r;
    if (t.includes(last) && last.length > 3) best ??= r;
  }
  for (const { alias, name } of aliases ?? []) {
    const a = norm(alias);
    if (a.length > 2 && new RegExp(`\\b${a}\\b`).test(t)) {
      const r = reps.find((x) => x.name === name);
      if (r) return r;
    }
  }
  return best;
}

// ------------------------------------------------------------------ answers

/**
 * Answer a question deterministically where possible.
 * Returns null when nothing matched, so the caller can fall through to Claude.
 */
export function resolveQuestion(question, ctx) {
  const q = norm(question);
  const { metrics, segments, reps, aliases, week, weeks, repValues, teamValues, anomalies } = ctx;
  if (!q) return null;

  const metric = findMetric(q, metrics);
  const segment = findSegment(q, segments);
  const rep = findRep(q, reps, aliases);

  const repVal = (w, seg, key, r) => repValues.get(`${w.id}|${seg}|${key}|${r}`) ?? null;
  const teamValFor = (w, seg, key) => teamValues.get(`${w.id}|${seg}|${key}`) ?? null;

  // ---- what changed / what's wrong / anomalies
  if (/what (changed|moved|happened|is wrong|looks wrong)|anomal|outlier|concern|worry|red flag/.test(q)) {
    const bad = anomalies.filter((a) => !a.good).slice(0, 8);
    if (!bad.length) {
      return {
        kind: 'anomalies',
        headline: `Nothing crosses the threshold in ${week.label}.`,
        body: 'No rep or sub-team moved 10+ points, no sub-team is unusually spread, and no month-over-month gap is large enough to call out.',
        anomalies: [],
      };
    }
    return {
      kind: 'anomalies',
      headline: `${bad.length} thing${bad.length === 1 ? '' : 's'} worth attention in ${week.label}.`,
      body: bad.map((a) => `• ${a.title} — ${a.plain}`).join('\n\n'),
      anomalies: bad,
    };
  }

  // ---- missing data
  if (/missing|empty|blank|no data|gap|not in the brain|unavailable/.test(q)) {
    const blocked = metrics.filter((m) => m.brain !== 'in');
    const emptyNow = metrics.filter((m) =>
      segments.every((s) => reps.every((r) => num(repVal(week, s.code, m.key, r.id)) === null))
    );
    return {
      kind: 'gaps',
      headline: `${emptyNow.length} of ${metrics.length} metrics have no rep data in ${week.label}.`,
      body:
        `Blocked because the source cannot supply them yet: ` +
        `${blocked.map((m) => metricLabel(m, 'SMB')).join(', ') || 'none'}.\n\n` +
        `Empty this week: ${emptyNow.map((m) => metricLabel(m, 'SMB')).join(', ') || 'none'}.`,
      rows: emptyNow.map((m) => ({
        metric: metricLabel(m, 'SMB'),
        source: m.source ?? '—',
        status: m.brain,
        why: m.brainNote ?? '',
      })),
    };
  }

  // ---- best / worst on a metric
  if (metric && /best|worst|top|bottom|highest|lowest|strongest|weakest|who is/.test(q)) {
    const wantWorst = /worst|bottom|lowest|weakest/.test(q);
    const segs = segment ? [segment] : segments;
    const rows = [];
    for (const s of segs) {
      for (const r of reps) {
        const v = repVal(week, s.code, metric.key, r.id);
        if (num(v) === null) continue;
        const acc = repVal(week, s.code, 'accounts', r.id);
        rows.push({ rep: r, segment: s, value: Number(v), accounts: acc });
      }
    }
    if (!rows.length) {
      return {
        kind: 'ranking',
        headline: `No ${metricLabel(metric, segment?.code ?? 'SMB')} data for ${week.label}${
          segment ? ` in ${segment.name}` : ''
        }.`,
        body: metric.brain !== 'in' ? `That metric is ${metric.brain.replace('_', ' ')} at source.` : '',
        rows: [],
      };
    }
    const lowerIsBetter = metric.direction === 'down_good';
    const sorted = [...rows].sort((a, b) =>
      lowerIsBetter ? a.value - b.value : b.value - a.value
    );
    const ordered = wantWorst ? [...sorted].reverse() : sorted;
    const lead = ordered[0];
    return {
      kind: 'ranking',
      headline:
        `${lead.rep.name} is ${wantWorst ? 'weakest' : 'strongest'} on ` +
        `${metricLabel(metric, lead.segment.code)}${segment ? '' : ` (${lead.segment.name})`} ` +
        `at ${formatValue(lead.value, metric.unit)}.`,
      body:
        (lowerIsBetter ? 'Lower is better on this metric. ' : '') +
        (segment
          ? `Ranked within ${segment.name} only — reps are never compared across segments.`
          : `Shown across all sub-teams, but only compare reps inside the same one.`) +
        (metric.timing === 'm3'
          ? ' This is a cohort metric, so read it as a trend rather than a snapshot.'
          : ''),
      metric,
      rows: ordered.map((r) => ({
        rep: r.rep.name,
        segment: r.segment.name,
        value: formatValue(r.value, metric.unit),
        accounts: r.accounts === null ? '—' : String(r.accounts),
      })),
    };
  }

  // ---- one rep, across everything
  if (rep && !/best|worst|top|bottom/.test(q)) {
    const lines = [];
    for (const s of segments) {
      const has = metrics.some((m) => num(repVal(week, s.code, m.key, rep.id)) !== null);
      if (!has) continue;
      for (const m of metrics) {
        const v = repVal(week, s.code, m.key, rep.id);
        if (num(v) === null) continue;
        const t = metricTarget(m, s.code);
        lines.push({
          segment: s.name,
          metric: metricLabel(m, s.code),
          value: formatValue(v, m.unit),
          target: t === null ? '—' : formatValue(t, m.unit),
          meets:
            t === null
              ? null
              : m.direction === 'down_good'
                ? Number(v) <= t
                : Number(v) >= t,
        });
      }
    }
    const flags = (ctx.flagsByRep?.get(rep.name) ?? []).map((f) => f.note);
    const theirAnomalies = anomalies.filter((a) => a.rep?.id === rep.id);
    return {
      kind: 'rep',
      headline: `${rep.name} in ${week.label} — ${lines.length} populated cells across ${
        new Set(lines.map((l) => l.segment)).size
      } sub-team(s).`,
      body:
        (flags.length ? `Context to read these with: ${flags.join(' ')}\n\n` : '') +
        (theirAnomalies.length
          ? theirAnomalies.map((a) => `• ${a.title}`).join('\n')
          : 'Nothing on this rep crosses the discuss threshold this week.'),
      rows: lines,
      rep,
    };
  }

  // ---- a metric across the sub-teams
  if (metric) {
    const monthWeeks = weeks.filter((w) => w.month === week.month);
    const rows = segments.map((s) => ({
      segment: s.name,
      baseline: (() => {
        const b = metricBaseline(metric, s.code);
        return b === null ? '—' : formatValue(b, metric.unit);
      })(),
      target: (() => {
        const t = metricTarget(metric, s.code);
        return t === null ? '—' : formatValue(t, metric.unit);
      })(),
      weeks: monthWeeks.map((w) => ({
        label: w.label,
        value: formatValue(teamValFor(w, s.code, metric.key), metric.unit),
      })),
    }));
    return {
      kind: 'metric',
      headline: `${metricLabel(metric, 'SMB')} by sub-team, ${week.month}.`,
      body:
        `${metric.definition ?? ''}\n\n` +
        (metric.direction === 'down_good' ? 'Lower is better on this metric. ' : '') +
        (metric.brain !== 'in'
          ? `Source status: ${metric.brain.replace('_', ' ')}. ${metric.brainNote ?? ''}`
          : ''),
      metric,
      rows,
      weekLabels: monthWeeks.map((w) => w.label),
    };
  }

  return null;
}

// -------------------------------------------------------------------- Claude

/**
 * Compact digest of the data, so the model answers from figures rather than
 * guessing. Team values for the whole month, rep values for the current week,
 * plus every detected anomaly.
 */
export function buildDigest(ctx) {
  const { metrics, segments, reps, week, weeks, repValues, teamValues, anomalies } = ctx;
  const monthWeeks = weeks.filter((w) => w.month === week.month);
  const lines = [];

  lines.push(`CURRENT WEEK: ${week.label} (month ${week.month})`);
  lines.push(`SUB-TEAMS: ${segments.map((s) => s.name).join(', ')}`);
  lines.push('');
  lines.push('METRIC REFERENCE (name | unit | better direction | baseline | target | source status)');
  for (const m of metrics) {
    lines.push(
      [
        metricLabel(m, 'SMB'),
        m.unit,
        m.direction === 'down_good' ? 'lower' : m.direction === 'up_good' ? 'higher' : 'context only',
        JSON.stringify(m.baseline ?? null),
        JSON.stringify(m.target ?? null),
        m.brain,
      ].join(' | ')
    );
  }

  lines.push('');
  lines.push(`TEAM VALUES BY WEEK (sub-team | metric | ${monthWeeks.map((w) => w.label).join(' | ')})`);
  for (const s of segments) {
    for (const m of metrics) {
      const vals = monthWeeks.map((w) => {
        const v = teamValues.get(`${w.id}|${s.code}|${m.key}`);
        return num(v) === null ? '' : String(v);
      });
      if (vals.every((v) => v === '')) continue;
      lines.push([s.name, metricLabel(m, s.code), ...vals].join(' | '));
    }
  }

  lines.push('');
  lines.push(`REP VALUES FOR ${week.label} (sub-team | rep | metric | value | accounts)`);
  for (const s of segments) {
    for (const r of reps) {
      for (const m of metrics) {
        const v = repValues.get(`${week.id}|${s.code}|${m.key}|${r.id}`);
        if (num(v) === null) continue;
        const acc = repValues.get(`${week.id}|${s.code}|accounts|${r.id}`);
        lines.push([s.name, r.name, metricLabel(m, s.code), v, acc ?? ''].join(' | '));
      }
    }
  }

  if (anomalies.length) {
    lines.push('');
    lines.push('DETECTED ANOMALIES (already computed — reuse rather than recomputing)');
    for (const a of anomalies.slice(0, 40)) {
      lines.push(`${a.kind} | ${a.segment.name} | ${a.rep?.name ?? 'team'} | ${a.title}`);
    }
  }

  return lines.join('\n');
}

const SYSTEM = `You answer questions about a weekly onboarding metrics dataset for a customer-success team. You are given the full relevant data as text; every number you cite must come from it.

Rules that matter here:
- Never invent or estimate a figure. If the data does not contain the answer, say exactly what is missing.
- Reps are only comparable inside the same sub-team. Never rank a rep against someone in a different sub-team.
- Six metrics are better when LOWER: Calendar Days Out, Avg Tenure of Accounts, % No Touchpoints, # Accts w/ Risk or CR, and both cancellation rates. The reference table states the direction for each — use it.
- A percentage resting on very few accounts is not a signal. If an account count is small, say so rather than treating the percentage as meaningful.
- Cohort metrics (30/60/90/120-day windows) are trends, not snapshots, and are only comparable month-to-month at equal maturity.
- Empty cells are usually deliberate: the source cannot supply that metric yet. Do not read a blank as a zero.

Answer in plain language for a manager reading between meetings. Lead with the answer. Give the numbers that support it. Keep it short — no preamble, no restating the question, no markdown headers.`;

export async function askClaude(question, ctx) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { available: false, reason: 'no_key' };

  let Anthropic;
  try {
    ({ default: Anthropic } = await import('@anthropic-ai/sdk'));
  } catch {
    return { available: false, reason: 'no_sdk' };
  }

  const client = new Anthropic();
  const digest = buildDigest(ctx);

  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      // Thinking is on by default on this model; low effort is plenty for
      // question-answering over a small dataset and keeps cost predictable.
      output_config: { effort: 'low' },
      // Safety classifiers can decline a request; let the API retry on its
      // recommended fallback rather than surfacing a refusal to the user.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Here is the dataset:\n\n${digest}\n\n---\n\nQuestion: ${question}`,
        },
      ],
    });

    if (response.stop_reason === 'refusal') {
      return {
        available: true,
        error: 'The model declined to answer that. Try rephrasing it as a question about the metrics.',
      };
    }

    const text = (response.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();

    return {
      available: true,
      answer: text || 'No answer came back.',
      model: response.model,
      usage: response.usage,
    };
  } catch (err) {
    return { available: true, error: err.message };
  }
}

export const EXAMPLE_QUESTIONS = [
  'What changed this week?',
  'Who is weakest on Setup Complete in SMB?',
  'Who is strongest on Data Entry?',
  'How is Setup Complete doing by sub-team?',
  'Which metrics are missing data?',
  'Show me engagement across the sub-teams',
];
