# OB / IMP Operational Cadence

Weekly per-rep and team KPI entry, comparison and insights for the DoorLoop
Onboarding / Implementation cadence. Replaces the Notion per-rep tables that
could not be scrolled, sorted or computed on.

## The flow

1. **Enter** — the segment owners fill the week's grid (`/fill`), one segment at
   a time, 17 metrics per segment. Cells autosave as you type; `Enter` and the
   arrow keys move down a column so a column can be filled without the mouse.
   Or use **Bulk paste** (`/paste`) to drop a block copied out of the dashboard.
2. **Submit** — one button per week. Submitting unlocks the insights, reports
   and comparisons for that week.
3. **Read** — `/insights` gives the Monday agenda: only what deserves airtime.
4. **Edit anything, any time** — submitting is a soft gate, not a lock. Later
   edits re-run the analysis and are recorded, so "this number changed after we
   submitted" is answerable instead of arguable.

## What it will and will not tell you

Two separate thresholds, because they are not the same number:

| | Threshold | Effect |
|---|---|---|
| Dot | ±5 (5pp / 5 count / 5 days) | Colours the cell 🟢 / 🔴 |
| Discuss | ±10 | Earns a place on the Monday agenda |

The agenda deliberately **hides** anything at baseline. It surfaces:

- Week-over-week moves of 10+ points, at rep and team level.
- Reps who are 10+ points away from their **own sub-team's median** — in either
  direction, because the cadence asks both "why is this bad so we can fix it"
  and "why is this good so we can replicate it".

It deliberately does **not** surface "below target", because on most funnel
metrics the entire sub-team is below target — that is a team-level story, and
listing every rep would defeat the whole point of the ±10 rule.

Guards built in:

- **Direction awareness.** For Calendar Days Out, Avg Tenure, % No Touchpoints,
  Risk/CR and both cancellation rates, *down* is the good outcome.
- **Low-volume suppression.** A percentage resting on fewer than 10 accounts is
  kept off the agenda and out of the peer median. 100% of one account is not a
  signal.
- **Cohort maturity.** Cohort metrics warn rather than assert, and month-over-
  month is only claimed at equal maturity. If the current month has fewer than
  7 days of maturity, use last month's number.
- **Segment isolation.** Reps are only ever compared inside a sub-team.
- **Context, not filtering.** A rep who is out sick or inherited a book gets the
  reason attached to their delta and ranks lower on the agenda — the number is
  never removed from the data.

## Pages

| Path | What it is |
|---|---|
| `/` | Week picker, submit state, top of the agenda |
| `/fill` | The entry grid — 17 metrics × the month's weeks, per segment |
| `/paste` | Bulk paste from the dashboard |
| `/insights` | The Monday agenda, highlights, lowlights, meeting notes, post-submit edit trail |
| `/team` | All 17 KPIs at segment level vs baseline and target |
| `/reps`, `/rep/:id` | The 1:1 view — one rep, every metric, every week |
| `/trends` | Week over week, and the same week number across months |
| `/actions` | Coaching / Operational / Data Review items, each with a hypothesis |
| `/gaps` | What is empty because the source cannot supply it, ready to paste into Slack |
| `/reference` | Metric definitions, thresholds, known anomalies, data-quality findings |
| `/export/notion` | "Copy for Notion" — emits the existing table format |

## Data model

The grain is **rep × segment × metric × week**. Every rep appears in every
segment they carry accounts in, so most cells are legitimately empty — this
mirrors the live Notion page rather than inventing a tidier shape.

- `rep_values` / `team_values` — the numbers. Team rows are entered by hand (as
  in Notion) and shown next to an account-weighted value computed from the rep
  rows, so real drift is visible without pretending the two must match.
- `weeks` — `submitted_at`, `reopened_at`, `edited_after_submit`.
- `value_edits` — full audit trail of every change.
- `rep_flags` — standing context that changes how a number should be read.
- `action_items`, `meeting_notes`, `stuck_accounts`, `reference_notes`.

## Running it

```bash
npm install
export DATABASE_URL='postgres://…'   # from the DeployBay database page
npm run migrate                       # apply schema
npm run seed                          # reference data + values from db/seed-data.js
npm start                             # http://localhost:3000
```

`npm run reset` drops and rebuilds everything.

## Tests

```bash
npm test          # logic assertions + full end-to-end run
npm run test:logic
npm run test:smoke
```

`test/logic.mjs` covers the insight engine — direction awareness, both
thresholds, sparse-week roll-ups, the low-volume guard, cohort maturity, and the
agenda gating rules (including that a whole sub-team below target must not flood
the agenda).

`test/smoke.mjs` boots the real Express app against an in-process Postgres
(`pg-mem`), runs the real migration and seed, then exercises every route and
every write path. Every expectation is derived from whichever dataset is loaded,
so it passes against the committed example data and against a private
`db/seed-data.js` unchanged. Among other things it reconciles every count-metric
team row against the sum of its rep rows, and asserts that metrics the dataset
leaves empty are genuinely empty.

## Deploying to DeployBay

DeployBay builds from the committed `Dockerfile` (not buildpacks).

1. Provision a Postgres instance on the DeployBay **Databases** page.
2. Deploy this repo as a Node app and set `DATABASE_URL` as an env var — never
   commit it.
3. Run the migration and seed once against that database.

DeployBay sits behind the DoorLoop VPN and Google SSO, so the app needs no
login of its own.

## Data-quality findings

Transcribing a real source into this shape tends to surface problems in the
source. The ones found are recorded in the private dataset and rendered at
`/reference` in the app. The recurring categories are worth knowing about:

- **A column duplicated from a neighbouring table** — values that are really
  account counts pasted into a capacity column. Seeded as empty rather than
  carried forward as though they were real.
- **Headings carrying a cohort suffix on non-cohort metrics**, so names stop
  matching the warehouse.
- **A lead column filled with a single default value** for a whole section,
  where only one section had it right. The app derives lead from the rep record
  instead, so it cannot drift per section.
- **A footer labelled "Avg" that is really a Total** for count metrics.
- **Team percentages are account-weighted**, so they will never equal the mean
  of the rep rows. Correct, but it means the team row cannot be sanity-checked
  by eye — the app shows a computed weighted value beside the entered one.
- **Roster drift** between a written team doc and the live tables, in both
  directions.

## Privacy

`db/seed-data.js` is git-ignored. Real names, performance figures, per-rep
commentary and internal baselines live only there and in the database — never in
this repository. `db/seed-data.example.js` is the committed stand-in: same shape,
invented content, so a fresh clone runs and the tests have something to work
with.

If you fork or clone this, `npm run seed` will use the example data until you
create your own `db/seed-data.js`.
