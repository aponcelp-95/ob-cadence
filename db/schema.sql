-- OB / IMP Operational Cadence — schema
--
-- Grain reminder: values are keyed on (week, segment, metric, rep).
-- A rep appears in every segment they carry accounts in, so most (rep, segment)
-- pairs are sparse. NULL rep_id = the team-level row for that segment.

CREATE TABLE IF NOT EXISTS segments (
  code              TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  label             TEXT NOT NULL,
  emoji             TEXT,
  color             TEXT,
  manager           TEXT,
  lead              TEXT,
  engagement_window INT,
  ob_closed_window  INT,
  note              TEXT,
  sort              INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reps (
  id       SERIAL PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE,
  lead     TEXT,
  manager  TEXT,
  active   BOOLEAN NOT NULL DEFAULT TRUE,
  sort     INT NOT NULL DEFAULT 0
);

-- Nicknames heard in standups, so bulk paste resolves "George" to Jorge.
CREATE TABLE IF NOT EXISTS rep_aliases (
  alias  TEXT PRIMARY KEY,
  rep_id INT NOT NULL REFERENCES reps(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS metrics (
  key            TEXT PRIMARY KEY,
  n              INT NOT NULL,
  grp            TEXT NOT NULL,
  unit           TEXT NOT NULL,
  direction      TEXT NOT NULL,
  timing         TEXT NOT NULL,
  brain          TEXT NOT NULL,
  source         TEXT,
  definition     TEXT,
  team_aggregate TEXT NOT NULL DEFAULT 'avg',
  label_json     JSONB NOT NULL,
  label_suffix   TEXT,
  baseline_json  JSONB,
  target_json    JSONB,
  baseline_note  TEXT,
  target_note    TEXT,
  brain_note     TEXT,
  watch          TEXT,
  active         BOOLEAN NOT NULL DEFAULT TRUE
);

-- One row per reporting week. week_no 1-4 within a month, so "same week last
-- month" comparisons line up (W2 Aug vs W2 Jul).
CREATE TABLE IF NOT EXISTS weeks (
  id          SERIAL PRIMARY KEY,
  month       TEXT NOT NULL,           -- '2026-08'
  week_no     INT  NOT NULL,           -- 1..4 (5 tolerated)
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  label       TEXT NOT NULL,           -- 'Aug W2'
  -- Submitting a week is what unlocks insights / reports / charts for it.
  -- It is a soft gate, NOT a lock: values stay editable afterwards and any
  -- edit re-runs the analysis. reopened_at records that it happened.
  submitted_at TIMESTAMPTZ,
  submitted_by TEXT,
  reopened_at  TIMESTAMPTZ,
  edited_after_submit BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (month, week_no)
);

-- Per-rep values. rep_id NULL is not allowed here; team rows live in team_values.
CREATE TABLE IF NOT EXISTS rep_values (
  id           SERIAL PRIMARY KEY,
  week_id      INT  NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  segment_code TEXT NOT NULL REFERENCES segments(code),
  metric_key   TEXT NOT NULL REFERENCES metrics(key),
  rep_id       INT  NOT NULL REFERENCES reps(id) ON DELETE CASCADE,
  value        NUMERIC,                -- NULL = no data / not applicable
  note         TEXT,
  filled_by    TEXT,
  filled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (week_id, segment_code, metric_key, rep_id)
);

-- Team aggregate per segment. Entered by hand (Notion has no formulas) but the
-- app also computes a suggested value so drift is visible.
CREATE TABLE IF NOT EXISTS team_values (
  id           SERIAL PRIMARY KEY,
  week_id      INT  NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  segment_code TEXT NOT NULL REFERENCES segments(code),
  metric_key   TEXT NOT NULL REFERENCES metrics(key),
  value        NUMERIC,
  note         TEXT,
  filled_by    TEXT,
  filled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (week_id, segment_code, metric_key)
);

-- Free-text weekly note, one per rep per segment. Mirrors the
-- "🚧 Biggest Stuck Account" table at the bottom of each Notion section.
CREATE TABLE IF NOT EXISTS stuck_accounts (
  id           SERIAL PRIMARY KEY,
  week_id      INT  NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  segment_code TEXT NOT NULL REFERENCES segments(code),
  rep_id       INT  NOT NULL REFERENCES reps(id) ON DELETE CASCADE,
  note         TEXT,
  filled_by    TEXT,
  filled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (week_id, segment_code, rep_id)
);

-- Context that changes how a number should be read (PTO, medical, handoff,
-- overload, coverage). week_id NULL = standing/ongoing.
CREATE TABLE IF NOT EXISTS rep_flags (
  id         SERIAL PRIMARY KEY,
  rep_id     INT REFERENCES reps(id) ON DELETE CASCADE,
  week_id    INT REFERENCES weeks(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  note       TEXT NOT NULL,
  start_date DATE,
  end_date   DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Standup output: every discussed move should land here with a hypothesis.
CREATE TABLE IF NOT EXISTS action_items (
  id          SERIAL PRIMARY KEY,
  week_id     INT REFERENCES weeks(id) ON DELETE SET NULL,
  category    TEXT NOT NULL,           -- Coaching | Operational | Data Review
  title       TEXT NOT NULL,
  hypothesis  TEXT,                    -- the WHY. Required by the cadence rules.
  detail      TEXT,
  owner       TEXT,
  due_date    DATE,
  status      TEXT NOT NULL DEFAULT 'Open',
  rep_id      INT REFERENCES reps(id) ON DELETE SET NULL,
  metric_key  TEXT REFERENCES metrics(key) ON DELETE SET NULL,
  segment_code TEXT REFERENCES segments(code) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Meeting notes / highlights per week.
CREATE TABLE IF NOT EXISTS meeting_notes (
  id         SERIAL PRIMARY KEY,
  -- UNIQUE declared on the column, not as a table-level constraint, so
  -- ON CONFLICT (week_id) inference resolves it.
  week_id    INT NOT NULL UNIQUE REFERENCES weeks(id) ON DELETE CASCADE,
  body       TEXT,
  attendees  TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Reference content surfaced in the UI (anomalies, discrepancies, decisions).
CREATE TABLE IF NOT EXISTS reference_notes (
  id       SERIAL PRIMARY KEY,
  kind     TEXT NOT NULL,              -- anomaly | discrepancy | decision | lead_context
  subject  TEXT,
  body     TEXT NOT NULL,
  extra    TEXT,
  sort     INT NOT NULL DEFAULT 0
);

-- Every change to a value, so "this number moved after we submitted" is
-- answerable in the Monday meeting instead of being argued about.
CREATE TABLE IF NOT EXISTS value_edits (
  id           SERIAL PRIMARY KEY,
  week_id      INT  NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  segment_code TEXT,
  metric_key   TEXT,
  rep_id       INT REFERENCES reps(id) ON DELETE SET NULL,
  scope        TEXT NOT NULL,          -- rep | team | stuck
  old_value    NUMERIC,
  new_value    NUMERIC,
  old_note     TEXT,
  new_note     TEXT,
  after_submit BOOLEAN NOT NULL DEFAULT FALSE,
  edited_by    TEXT,
  edited_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS value_edits_week ON value_edits (week_id, edited_at DESC);

CREATE INDEX IF NOT EXISTS rep_values_lookup
  ON rep_values (week_id, segment_code, metric_key);
CREATE INDEX IF NOT EXISTS rep_values_by_rep
  ON rep_values (rep_id, metric_key);
CREATE INDEX IF NOT EXISTS team_values_lookup
  ON team_values (week_id, segment_code, metric_key);
CREATE INDEX IF NOT EXISTS action_items_open
  ON action_items (status, due_date);
