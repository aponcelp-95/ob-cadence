// Example seed data — entirely invented. Safe to commit.
//
// Copy to `db/seed-data.js` and replace with your real roster and numbers.
// `db/seed-data.js` is git-ignored so real names, performance figures and
// internal commentary never enter the repository.
//
// Every export here is required. `db/seed.js` reads this shape and nothing else,
// so the app's structure lives in lib/ and its content lives here.

export const SEGMENT_META = {
  MM:  { manager: 'Manager A', lead: 'Lead A', note: 'Mid-Market and Emerging behave nothing alike — never compare a rep across segments.' },
  SMB: { manager: 'Manager A + Manager B', lead: 'Lead A / Lead B', note: 'Unit-band segmentation is still arbitrary; behavioural breakpoints owed.' },
  EM:  { manager: 'Manager A', lead: 'Lead A', note: 'Shrinking segment. Open decision on whether it survives.' },
};

export const REPS = [
  { name: 'Ana Ruiz',       lead: 'Lead A', manager: 'Manager B', sort: 1 },
  { name: 'Ben Carter',     lead: 'Lead B', manager: 'Manager B', sort: 2 },
  { name: 'Cora Lin',       lead: 'Lead A', manager: 'Manager A', sort: 3 },
  { name: 'Dev Patel',      lead: 'Lead A', manager: 'Manager A', sort: 4 },
  { name: 'Elena Voss',     lead: 'Lead A', manager: 'Manager B', sort: 5 },
  { name: 'Farid Haddad',   lead: 'Lead A', manager: 'Manager A', sort: 6 },
  { name: 'Gina Okafor',    lead: 'Lead B', manager: 'Manager B', sort: 7 },
  { name: 'Hugo Bianchi',   lead: 'Lead A', manager: 'Manager A', sort: 8 },
  { name: 'Iris Mwangi',    lead: 'Lead B', manager: 'Manager B', sort: 9 },
  { name: 'Jonas Berg',     lead: 'Lead B', manager: 'Manager B', sort: 10 },
  { name: 'Kira Sandoval',  lead: 'Lead A', manager: 'Manager A', sort: 11 },
  { name: 'Liam Osei',      lead: 'Lead A', manager: 'Manager A', sort: 12 },
];

export const REP_ALIASES = {
  Ana: 'Ana Ruiz', Ben: 'Ben Carter', Cora: 'Cora Lin', Dev: 'Dev Patel',
  Elena: 'Elena Voss', Farid: 'Farid Haddad', Gina: 'Gina Okafor',
  Hugo: 'Hugo Bianchi', Iris: 'Iris Mwangi', Jonas: 'Jonas Berg',
  Kira: 'Kira Sandoval', Liam: 'Liam Osei',
};

export const METRIC_DETAIL = {
  accounts:                 { source: 'CRM', brain: 'partial', definition: 'Snapshot of accounts owned by the rep in this segment.', targetNote: 'Volume metric — context for every other row.', brainNote: 'Snapshot only; no week-over-week history at source.' },
  calendar_days_out:        { source: 'Scheduling tool', brain: 'partial', definition: "Days out to the rep's next available slot.", target: 2, targetNote: '48h SLA across all segments.' },
  new_accounts_last_week:   { source: 'CRM snapshot (not built)', brain: 'missing', definition: 'Inflow into the book during the review week.', brainNote: 'Needs a weekly ownership snapshot at source.' },
  avg_tenure_days:          { source: 'CRM (not built)', brain: 'missing', definition: 'Average age of accounts in the book.', targetNote: 'Anti-hoarding signal — flat or down.' },
  days_to_first_session:    { source: 'Meetings', brain: 'partial', definition: 'Median days from activation to first attended session.', target: 7, targetNote: '≤ 7 days.' },
  csat:                     { source: 'Not built', brain: 'not_built', definition: 'Average CSAT from post-event surveys.', brainNote: 'The survey instrument does not exist yet.' },
  data_entry_30d:           { source: 'Warehouse', brain: 'in', definition: '% of accounts with core data entered by day 30.', baseline: 50, target: 65 },
  stripe_30d:               { source: 'Warehouse', brain: 'in', definition: '% of accounts with payments approved by day 30.', baseline: 70, target: 85 },
  setup_complete_30d:       { source: 'Warehouse', brain: 'in', definition: 'Data entry complete plus risk approved. North-star-ish.', baseline: 40, target: 60, targetNote: 'Notably hard to move.' },
  data_entry_stripe_30d:    { source: 'Warehouse', brain: 'in', definition: 'Combined view, to isolate which half is dragging.', baseline: 45, target: 65 },
  first_payment_60d:        { source: 'Warehouse', brain: 'in', definition: '% processing a first payment within 60 days. Leading indicator.', baseline: 45, target: 60 },
  engagement:               { source: 'Warehouse', brain: 'in', definition: '% of accounts reaching the engagement threshold.', baseline: { MM: 55, SMB: 45, EM: 45 }, target: 65 },
  no_touchpoints_7d:        { source: 'Multi-source (not joined)', brain: 'missing', definition: '% of the book with no outbound contact in 7 days.', target: 10, targetNote: 'Below 10% of the book.' },
  ob_closed_successful:     { source: 'Warehouse', brain: 'in', definition: 'Of onboardings closed last week, % ending as Completed.', targetNote: 'Completed up, Stuck/Abandoned down.' },
  risk_or_cr_last_week:     { source: 'CRM', brain: 'partial', definition: 'Accounts with a risk or cancellation request raised this week.', brainNote: 'The risk object is not yet available at source.' },
  cancellation_request_90d: { source: 'CRM', brain: 'in', definition: 'Rate submitting a cancellation request within 90 days.', targetNote: 'Trend down.' },
  cancellation_90d:         { source: 'CRM', brain: 'in', definition: 'Rate actually churning within 90 days.', baseline: 12, target: 8 },
};

export const RETIRED_METRICS = [
  { label: 'Example retired metric', reason: 'Tracked for a while, never moved a decision. Kept here so nobody re-adds it.' },
];

export const REP_CONTEXT = [
  { rep: 'Jonas Berg', kind: 'out_medical', from: '2026-08-01', note: 'On leave — numbers are depressed because he is out, not because of performance. Accounts being reassigned after the bonus run.' },
  { rep: 'Elena Voss', kind: 'new_hire', note: 'Very new. Inheriting a reassigned book with a lead shadowing calls. Expect volatile early numbers.' },
  { rep: 'Ana Ruiz', kind: 'overloaded', note: 'Highest account count on the team. Setup metrics dipping; check whether volume is the cause.' },
  { rep: 'Farid Haddad', kind: 'under_assigned', note: 'Roughly half the accounts of his nearest peer while running more calls. Meeting load blocks assignment.' },
];

export const LEAD_CONTEXT = [
  { person: 'Lead A', note: 'Out this week; Lead B is covering the floor.' },
];

export const KNOWN_ANOMALIES = [
  { period: 'April cohort', note: 'Underperforms on engagement and churn. Product issues plus one overloaded pipeline dropping never-contacted accounts. Documented, not systemic.' },
  { period: 'Prior-year payment default change', note: 'A portal default changed how tenants pay; engagement dropped and never fully recovered. Open question with product.' },
];

export const ROSTER_DISCREPANCIES = [
  { rep: 'Elena Voss', issue: 'Appears in the live tables but is listed elsewhere as a different team.', resolution: 'Live page is right — she moved.' },
];

export const DATA_QUALITY = [
  {
    subject: 'One segment’s Calendar Days Out duplicates # of Accounts',
    body: 'Every cell matches the account count for the same rep — account numbers pasted into the wrong table. Seeded as empty.',
    extra: 'Fix at source, then re-enter.',
  },
  {
    subject: 'Team percentages are account-weighted',
    body: 'The team figure will not equal the mean of the rep rows, because it is weighted by account count. Correct, but it means the team row cannot be eyeballed.',
    extra: 'The app shows a computed weighted value beside the entered one.',
  },
];

export const WEEKS = [
  { month: '2026-07', week_no: 1, start: '2026-07-06', end: '2026-07-12', label: 'Jul W1' },
  { month: '2026-07', week_no: 2, start: '2026-07-13', end: '2026-07-19', label: 'Jul W2' },
  { month: '2026-07', week_no: 3, start: '2026-07-20', end: '2026-07-26', label: 'Jul W3' },
  { month: '2026-07', week_no: 4, start: '2026-07-27', end: '2026-08-02', label: 'Jul W4' },
  { month: '2026-08', week_no: 1, start: '2026-08-03', end: '2026-08-09', label: 'Aug W1' },
  { month: '2026-08', week_no: 2, start: '2026-08-10', end: '2026-08-16', label: 'Aug W2' },
  { month: '2026-08', week_no: 3, start: '2026-08-17', end: '2026-08-23', label: 'Aug W3' },
  { month: '2026-08', week_no: 4, start: '2026-08-24', end: '2026-08-30', label: 'Aug W4' },
];

export const REP_CODES = {
  AR: 'Ana Ruiz', BC: 'Ben Carter', CL: 'Cora Lin', DP: 'Dev Patel',
  EV: 'Elena Voss', FH: 'Farid Haddad', GO: 'Gina Okafor', HB: 'Hugo Bianchi',
  IM: 'Iris Mwangi', JB: 'Jonas Berg', KS: 'Kira Sandoval', LO: 'Liam Osei',
};

export const VALUE_WEEKS = ['Aug W1', 'Aug W2'];

// Values are generated deterministically so the demo dataset is complete
// without hand-typing 400 cells. No Math.random — the same numbers every run.
const CODES = Object.keys(REP_CODES);

const SHAPE = {
  // key:                   [unit-ish base, spread, who has data]
  accounts:                 ['count', 60, 30, 'all'],
  calendar_days_out:        ['days', 2, 1, 'none'],
  new_accounts_last_week:   ['count', 4, 3, 'none'],
  avg_tenure_days:          ['days', 42, 18, 'most'],
  days_to_first_session:    ['days', 4, 2, 'most'],
  csat:                     ['score', 4.3, 0.4, 'none'],
  data_entry_30d:           ['pct', 48, 22, 'most'],
  stripe_30d:               ['pct', 68, 20, 'most'],
  setup_complete_30d:       ['pct', 32, 18, 'most'],
  data_entry_stripe_30d:    ['pct', 40, 20, 'most'],
  first_payment_60d:        ['pct', 33, 15, 'most'],
  engagement:               ['pct', 35, 16, 'most'],
  no_touchpoints_7d:        ['pct', 12, 8, 'none'],
  ob_closed_successful:     ['pct', 55, 22, 'most'],
  risk_or_cr_last_week:     ['count', 2, 2, 'none'],
  cancellation_request_90d: ['pct', 12, 5, 'most'],
  cancellation_90d:         ['pct', 9, 4, 'most'],
};

// Small deterministic pseudo-random generator (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(...parts) {
  let h = 2166136261;
  for (const p of parts.join('|')) h = (Math.imul(h ^ p.charCodeAt(0), 16777619) >>> 0);
  return h;
}

function build() {
  const out = {};
  for (const [segIdx, seg] of ['MM', 'SMB', 'EM'].entries()) {
    out[seg] = {};
    for (const [key, [unit, base, spread, coverage]] of Object.entries(SHAPE)) {
      const perWeek = [{}, {}];
      if (coverage !== 'none') {
        for (const [i, code] of CODES.entries()) {
          // Mid-Market carries fewer reps; Emerging fewer still.
          const carries = segIdx === 0 ? i % 2 === 0 : segIdx === 1 ? true : i % 3 !== 2;
          if (!carries) continue;
          for (const w of [0, 1]) {
            // W1 is deliberately sparse, mirroring a mid-cycle template start.
            if (w === 0 && i % 3 !== 0) continue;
            const r = rng(hash(seg, key, code, String(w)));
            let v = base + (r() - 0.5) * 2 * spread;
            if (unit === 'pct') v = Math.max(0, Math.min(100, v));
            if (unit === 'count' || unit === 'days') v = Math.max(0, Math.round(v));
            else v = Math.round(v * 10) / 10;
            perWeek[w][code] = v;
          }
        }
      }
      const team = [0, 1].map((w) => {
        const vals = Object.values(perWeek[w]);
        if (!vals.length) return null;
        if (unit === 'count') return vals.reduce((a, b) => a + b, 0);
        return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
      });
      out[seg][key] = { team, w1: perWeek[0], w2: perWeek[1] };
    }
  }
  return out;
}

export const VALUES = build();

export const ACTION_ITEMS = [
  {
    week: 'Aug W2', category: 'Operational',
    title: 'Raise Farid Haddad’s account count toward his nearest peer',
    hypothesis: 'He holds about half the accounts while running more calls. Meeting load is blocking assignment — a scheduling problem, not an effort problem.',
    owner: 'Manager A', rep: 'Farid Haddad', metric: 'accounts', segment: 'MM', status: 'Open',
  },
  {
    week: 'Aug W2', category: 'Coaching',
    title: 'Review Ana Ruiz’s setup metrics against her account load',
    hypothesis: 'Highest account count on the team and dipping setup numbers. Volume is the likely driver.',
    owner: 'Manager A', rep: 'Ana Ruiz', metric: 'setup_complete_30d', segment: 'SMB', status: 'Open',
  },
  {
    week: 'Aug W2', category: 'Data Review',
    title: 'Add call / meeting count per rep',
    hypothesis: 'Outcome metrics cannot be explained without knowing how many calls a rep actually ran.',
    owner: 'Data team', status: 'Open',
  },
  {
    week: null, category: 'Data Review',
    title: 'Build the CSAT instrument',
    hypothesis: 'The metric is in the template but nothing populates it.',
    owner: 'Data team', metric: 'csat', status: 'Open',
  },
];

export const MEETING_NOTES = [
  {
    week: 'Aug W2',
    attendees: 'Manager A, Manager B, Lead A, Lead B',
    body: `Demo notes. Only variances of 10 points or more get raised — at ±5 the meeting drowns in noise.

Team-level numbers are flat. Highlights and lowlights are on the insights page.`,
  },
];
