// The 17 KPIs of the OB / IMP Operational Cadence — STRUCTURE ONLY.
//
// This file is public. It declares what each metric *is* (its unit, which way is
// good, whether it is a cohort metric, how the team row aggregates) because the
// insight engine cannot work without that.
//
// It deliberately contains NO definitions, baselines, targets, data-source names
// or commentary. Those are content, they are company-internal, and they live in
// the git-ignored `db/seed-data.js`, get written to the `metrics` table by the
// seed, and are merged back on at read time by `hydrateMetrics()`.
//
// unit       pct | count | days | score
// direction  up_good | down_good | context   (context = volume signal, no good/bad)
// timing     weekly | m3                     (m3 = cohort metric, matures over 30/60/90/120d)
//
// `label` may vary by segment: Mid-Market uses 120d windows, SMB/Emerging 90d.

export const GROUPS = {
  pipeline: 'Pipeline',
  stage: 'Stage progress',
  revenue: 'Revenue / activation',
  risk: 'Ongoing engagement / risk',
  churn: 'Churn',
};

export const METRICS = [
  // ---------------------------------------------------------------- pipeline
  {
    n: 1, key: 'accounts', label: '# of Accounts',
    group: 'pipeline', unit: 'count', direction: 'context', timing: 'weekly',
    // Team row is a SUM, not an average — the rep values genuinely add up.
    teamAggregate: 'sum',
    isVolumeAnchor: true, // supplies the denominator for the low-volume guard
  },
  {
    n: 2, key: 'calendar_days_out', label: 'Calendar Days Out',
    group: 'pipeline', unit: 'days', direction: 'down_good', timing: 'weekly',
    teamAggregate: 'avg',
  },
  {
    n: 3, key: 'new_accounts_last_week', label: 'New Accounts Added Last Week',
    group: 'pipeline', unit: 'count', direction: 'context', timing: 'weekly',
    teamAggregate: 'sum',
  },
  {
    n: 4, key: 'avg_tenure_days', label: 'Avg Tenure of Accounts (days)',
    group: 'pipeline', unit: 'days', direction: 'down_good', timing: 'weekly',
    teamAggregate: 'avg',
  },

  // ------------------------------------------------------------------- stage
  {
    n: 5, key: 'days_to_first_session',
    label: {
      MM: 'Median Days to First Attended Session',
      SMB: 'Time to First Attended Session',
      EM: 'Time to First Attended Session',
    },
    labelSuffix: '(invoice past 30d)',
    group: 'stage', unit: 'days', direction: 'down_good', timing: 'weekly',
    teamAggregate: 'avg',
  },
  {
    n: 6, key: 'csat', label: 'Avg weekly CSAT for OB events',
    group: 'stage', unit: 'score', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
  },
  {
    n: 7, key: 'data_entry_30d', label: 'Data Entry Complete @ 30d',
    group: 'stage', unit: 'pct', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
  },
  {
    n: 8, key: 'stripe_30d', label: 'Stripe Approved @ 30d',
    group: 'stage', unit: 'pct', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
  },
  {
    n: 9, key: 'setup_complete_30d', label: 'Setup Complete @ 30d',
    group: 'stage', unit: 'pct', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
    northStar: true,
  },
  {
    n: 10, key: 'data_entry_stripe_30d', label: 'Data Entry + Stripe @ 30d',
    group: 'stage', unit: 'pct', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
  },

  // ----------------------------------------------------------------- revenue
  {
    n: 11, key: 'first_payment_60d', label: 'First Payment % @ 60d',
    group: 'revenue', unit: 'pct', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
    leading: true,
  },
  {
    n: 12, key: 'engagement',
    label: { MM: 'Engagement @ 120d', SMB: 'Engagement @ 90d', EM: 'Engagement @ 90d' },
    group: 'revenue', unit: 'pct', direction: 'up_good', timing: 'm3',
    teamAggregate: 'avg',
  },

  // -------------------------------------------------------------------- risk
  {
    n: 13, key: 'no_touchpoints_7d', label: '% No Touchpoints (7d) during OB',
    group: 'risk', unit: 'pct', direction: 'down_good', timing: 'weekly',
    teamAggregate: 'avg',
  },
  {
    n: 14, key: 'ob_closed_successful',
    label: {
      MM: 'OB Closed — % Successful @ 120d',
      SMB: 'OB Closed — % Successful @ 90d',
      EM: 'OB Closed — % Successful @ 90d',
    },
    group: 'risk', unit: 'pct', direction: 'up_good', timing: 'weekly',
    teamAggregate: 'avg',
  },
  {
    n: 15, key: 'risk_or_cr_last_week', label: '# Accts w/ Risk or CR last week',
    group: 'risk', unit: 'count', direction: 'down_good', timing: 'weekly',
    teamAggregate: 'sum',
    mmCritical: true,
  },

  // ------------------------------------------------------------------- churn
  {
    n: 16, key: 'cancellation_request_90d', label: '90-Day Cancellation Request Rate',
    group: 'churn', unit: 'pct', direction: 'down_good', timing: 'm3',
    teamAggregate: 'avg',
  },
  {
    n: 17, key: 'cancellation_90d', label: '90-Day Cancellation Rate',
    group: 'churn', unit: 'pct', direction: 'down_good', timing: 'm3',
    teamAggregate: 'avg',
  },
];

// ---------------------------------------------------------------- thresholds

// Two separate thresholds, and they are NOT the same number:
//   dot     — colour the cell (±5).
//   discuss — actually raise it in the Monday standup (±10). At ±5 the meeting
//             drowns in noise.
export const THRESHOLDS = {
  dot: { pct: 5, count: 5, days: 5, score: 0.5 },
  discuss: { pct: 10, count: 10, days: 10, score: 1 },
  flat: { pct: 1, count: 1, days: 1, score: 0.1 },
};

// A rep row with fewer than this many accounts in the segment produces
// meaningless percentages (one account = 0% or 100%). Flag, don't alarm.
export const LOW_VOLUME_ACCOUNTS = 10;

// ------------------------------------------------------------------ hydration

const DEFAULTS = { brain: 'in', active: true };

/**
 * Merge the content columns from the `metrics` table onto the structural
 * definitions above. Unknown keys in the database are ignored; metrics with no
 * matching row still work, they just carry no definition or targets.
 */
export function hydrateMetrics(dbRows = []) {
  const byKey = new Map(dbRows.map((r) => [r.key, r]));
  return METRICS.map((m) => {
    const r = byKey.get(m.key);
    if (!r) return { ...DEFAULTS, ...m };
    return {
      ...DEFAULTS,
      ...m,
      definition: r.definition ?? null,
      source: r.source ?? null,
      brain: r.brain ?? DEFAULTS.brain,
      baseline: parseJson(r.baseline_json),
      target: parseJson(r.target_json),
      baselineNote: r.baseline_note ?? null,
      targetNote: r.target_note ?? null,
      brainNote: r.brain_note ?? null,
      watch: r.watch ?? null,
      active: r.active ?? true,
    };
  });
}

function parseJson(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return Number.isNaN(Number(v)) ? null : Number(v);
  }
}

// ------------------------------------------------------------------ helpers

export const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m]));

export function metricLabel(metric, segmentCode) {
  const base =
    typeof metric.label === 'string'
      ? metric.label
      : metric.label[segmentCode] ?? metric.label.SMB;
  return metric.labelSuffix ? `${base} ${metric.labelSuffix}` : base;
}

export function metricBaseline(metric, segmentCode) {
  const b = metric.baseline;
  if (b === null || b === undefined) return null;
  return typeof b === 'object' ? (b[segmentCode] ?? null) : b;
}

export function metricTarget(metric, segmentCode) {
  const t = metric.target;
  if (t === null || t === undefined) return null;
  return typeof t === 'object' ? (t[segmentCode] ?? null) : t;
}

export function formatValue(value, unit) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  switch (unit) {
    case 'pct':
      return `${trim(n)}%`;
    case 'days':
      return `${trim(n)}d`;
    case 'score':
      return trim(n);
    default:
      return trim(n);
  }
}

export function formatDelta(delta, unit) {
  if (delta === null || delta === undefined) return '';
  const sign = delta > 0 ? '+' : '';
  switch (unit) {
    case 'pct':
      return `${sign}${trim(delta)}pp`;
    case 'days':
      return `${sign}${trim(delta)}d`;
    default:
      return `${sign}${trim(delta)}`;
  }
}

function trim(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}
