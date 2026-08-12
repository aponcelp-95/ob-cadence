// Segment structure — STRUCTURE ONLY. This file is public.
//
// No rep names, no leads, no managers, no commentary. Those are content and
// live in the git-ignored `db/seed-data.js`; the app reads them from the
// database at runtime (`reps`, `rep_aliases`, `rep_flags`, `reference_notes`).
//
// IMPORTANT — the grain is rep × segment × metric × week, not rep × metric ×
// week. Every rep appears in every segment they carry accounts in, so most
// cells are legitimately empty. This mirrors the source of truth rather than
// inventing a tidier shape.

export const SEGMENTS = [
  {
    code: 'MM',
    name: 'Mid-Market',
    label: '🟣 Mid-Market — Onboarding',
    emoji: '🟣',
    color: '#8b5cf6',
    engagementWindow: 120,
    obClosedWindow: 120,
    sort: 1,
  },
  {
    code: 'SMB',
    name: 'SMB',
    label: '🔵 SMB — Onboarding',
    emoji: '🔵',
    color: '#3b82f6',
    engagementWindow: 90,
    obClosedWindow: 90,
    sort: 2,
  },
  {
    code: 'EM',
    name: 'Emerging',
    label: '🟢 Emerging — Onboarding',
    emoji: '🟢',
    color: '#22c55e',
    engagementWindow: 90,
    obClosedWindow: 90,
    sort: 3,
  },
];

export const SEGMENT_BY_CODE = Object.fromEntries(SEGMENTS.map((s) => [s.code, s]));

// Kinds of standing context a rep row can carry. The insight engine attaches
// these to a delta rather than suppressing it — a handoff is context, not a
// filter. The note text itself comes from the database.
export const FLAG_KINDS = [
  'out_medical',
  'pto',
  'new_hire',
  'overloaded',
  'under_assigned',
  'segment_move',
  'account_mgmt',
  'coverage',
  'handoff_in',
  'handoff_out',
  'recovered',
  'watch',
];
