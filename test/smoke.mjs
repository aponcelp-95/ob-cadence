// End-to-end smoke test against an in-process Postgres (pg-mem).
//
// Patches pg.Pool before lib/db.js is imported, runs the real schema and the
// real seed, then exercises every route and every write path.
//
// Every expectation is DERIVED from whichever seed dataset is loaded, so this
// passes against the committed example data and against a private
// db/seed-data.js without edits.

import pg from 'pg';
import { newDb } from 'pg-mem';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

const mem = newDb({ autoCreateForeignKeyIndices: true });
mem.public.registerFunction({
  name: 'now', returns: 'timestamptz', implementation: () => new Date(),
});
const adapter = mem.adapters.createPg();
pg.Pool = adapter.Pool;
pg.Client = adapter.Client;

process.env.DATABASE_URL = 'postgres://mem/mem';
process.env.PORT = '4599';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + (e.message || e).toString().split('\n')[0]); }
};

// ---- schema
const { pool, rows } = await import(`${ROOT}/lib/db.js`);
try {
  await pool.query(await readFile(`${ROOT}/db/schema.sql`, 'utf8'));
  console.log('schema applied');
} catch (e) {
  console.log('SCHEMA FAILED: ' + e.message);
  process.exit(1);
}

// ---- seed, properly awaited
const { seed, loadSeedData } = await import(`${ROOT}/db/seed.js`);
const { data: D, source } = await loadSeedData();
let seedResult;
try {
  seedResult = await seed({ verbose: false });
  console.log(`seed committed from ${source}\n`);
} catch (e) {
  console.log('SEED FAILED — nothing was committed:\n');
  console.log(String(e.stack ?? e).split('\n').slice(0, 12).join('\n'));
  process.exit(1);
}

const { clearMetricCache, getMetrics } = await import(`${ROOT}/lib/queries.js`);
clearMetricCache();

const { METRICS } = await import(`${ROOT}/lib/metrics.js`);
const { SEGMENTS } = await import(`${ROOT}/lib/roster.js`);
const { esc } = await import(`${ROOT}/views/layout.js`);

// Resolve a rep short code (or bare name) the way the seed does.
const nameFor = (code) => D.REP_CODES?.[code] ?? code;
const VW = D.VALUE_WEEKS;

console.log('== data integrity ==');

await t('reference tables match the structure modules and the dataset', async () => {
  const [s, r, m, w] = await Promise.all([
    rows('SELECT count(*)::int n FROM segments'),
    rows('SELECT count(*)::int n FROM reps'),
    rows('SELECT count(*)::int n FROM metrics'),
    rows('SELECT count(*)::int n FROM weeks'),
  ]);
  if (s[0].n !== SEGMENTS.length) throw new Error(`segments=${s[0].n}, expected ${SEGMENTS.length}`);
  if (r[0].n !== D.REPS.length) throw new Error(`reps=${r[0].n}, expected ${D.REPS.length}`);
  if (m[0].n !== METRICS.length) throw new Error(`metrics=${m[0].n}, expected ${METRICS.length}`);
  if (w[0].n !== D.WEEKS.length) throw new Error(`weeks=${w[0].n}, expected ${D.WEEKS.length}`);
});

await t('17 metrics, numbered 1..17, all hydrated from the database', async () => {
  const ms = await getMetrics();
  if (ms.length !== 17) throw new Error('metrics=' + ms.length);
  const ns = ms.map((m) => m.n).sort((a, b) => a - b);
  if (JSON.stringify(ns) !== JSON.stringify([...Array(17)].map((_, i) => i + 1))) {
    throw new Error('numbering: ' + ns.join(','));
  }
  // Hydration must actually deliver content that is NOT in the public module.
  const detailed = Object.keys(D.METRIC_DETAIL ?? {});
  for (const key of detailed) {
    const m = ms.find((x) => x.key === key);
    const d = D.METRIC_DETAIL[key];
    if (d.definition && m.definition !== d.definition) {
      throw new Error(`${key}: definition did not hydrate`);
    }
    if (d.target !== undefined && JSON.stringify(m.target) !== JSON.stringify(d.target)) {
      throw new Error(`${key}: target did not hydrate (${JSON.stringify(m.target)})`);
    }
  }
  if (!detailed.length) throw new Error('dataset supplied no METRIC_DETAIL to hydrate');
});

await t('every seeded rep value round-trips exactly', async () => {
  const stored = await rows(`
    SELECT w.label, rv.segment_code AS seg, rv.metric_key AS key,
           p.name AS rep, rv.value::float AS v
      FROM rep_values rv
      JOIN weeks w ON w.id = rv.week_id
      JOIN reps p ON p.id = rv.rep_id`);
  const got = new Map(stored.map((r) => [`${r.label}|${r.seg}|${r.key}|${r.rep}`, r.v]));

  let expected = 0, checked = 0;
  for (const [seg, byMetric] of Object.entries(D.VALUES)) {
    for (const [key, block] of Object.entries(byMetric)) {
      VW.forEach((label, i) => {
        const per = i === 0 ? block.w1 : block.w2;
        for (const [code, val] of Object.entries(per ?? {})) {
          if (val === null || val === undefined) continue;
          expected++;
          const k = `${label}|${seg}|${key}|${nameFor(code)}`;
          if (!got.has(k)) throw new Error('missing ' + k);
          if (Math.abs(got.get(k) - val) > 1e-9) {
            throw new Error(`${k}: stored ${got.get(k)}, expected ${val}`);
          }
          checked++;
        }
      });
    }
  }
  if (checked !== expected) throw new Error(`checked ${checked} of ${expected}`);
  if (stored.length !== expected) throw new Error(`db has ${stored.length} rows, dataset declares ${expected}`);
  if (seedResult.repCells !== expected) throw new Error(`seed reported ${seedResult.repCells}`);
  console.log(`       (${checked} rep cells verified)`);
});

await t('count-metric team rows equal the sum of their rep rows', async () => {
  const sumMetrics = METRICS.filter((m) => m.teamAggregate === 'sum').map((m) => m.key);
  let checks = 0;
  for (const key of sumMetrics) {
    for (const seg of SEGMENTS.map((s) => s.code)) {
      const block = D.VALUES?.[seg]?.[key];
      if (!block) continue;
      for (const [i, label] of VW.entries()) {
        const entered = block.team?.[i];
        if (entered === null || entered === undefined) continue;
        const per = i === 0 ? block.w1 : block.w2;
        const repSum = Object.values(per ?? {}).reduce((a, b) => a + Number(b), 0);
        if (Math.abs(repSum - entered) > 1e-9) {
          throw new Error(`${seg}/${key}/${label}: reps sum to ${repSum}, team row says ${entered}`);
        }
        const db = await rows(
          `SELECT tv.value::float v FROM team_values tv JOIN weeks w ON w.id=tv.week_id
            WHERE w.label=$1 AND tv.segment_code=$2 AND tv.metric_key=$3`,
          [label, seg, key]);
        if (!db.length || Math.abs(db[0].v - entered) > 1e-9) {
          throw new Error(`${seg}/${key}/${label}: db team value ${db[0]?.v}, expected ${entered}`);
        }
        checks++;
      }
    }
  }
  if (!checks) throw new Error('no count-metric team rows in the dataset to verify');
  console.log(`       (${checks} team totals reconciled against rep rows)`);
});

await t('metrics the dataset leaves empty are genuinely empty', async () => {
  let checked = 0;
  for (const [seg, byMetric] of Object.entries(D.VALUES)) {
    for (const [key, block] of Object.entries(byMetric)) {
      const declared =
        Object.keys(block.w1 ?? {}).length + Object.keys(block.w2 ?? {}).length;
      if (declared !== 0) continue;
      const n = await rows(
        `SELECT count(*)::int n FROM rep_values WHERE segment_code=$1 AND metric_key=$2`,
        [seg, key]);
      if (n[0].n !== 0) throw new Error(`${seg}/${key} should be empty, has ${n[0].n} rows`);
      checked++;
    }
  }
  if (!checked) throw new Error('dataset declares no empty metrics');
  console.log(`       (${checked} deliberately-empty metric/segment pairs confirmed)`);
});

await t('rep leads and managers match the dataset, not a single default', async () => {
  const db = await rows('SELECT name, lead, manager FROM reps ORDER BY name');
  for (const r of D.REPS) {
    const row = db.find((x) => x.name === r.name);
    if (!row) throw new Error('missing rep ' + r.name);
    if (row.lead !== (r.lead ?? null)) throw new Error(`${r.name}: lead ${row.lead} != ${r.lead}`);
    if (row.manager !== (r.manager ?? null)) throw new Error(`${r.name}: manager ${row.manager}`);
  }
  const leads = new Set(D.REPS.map((r) => r.lead).filter(Boolean));
  if (leads.size < 2) throw new Error('dataset has only one lead — cannot detect the all-one-lead bug');
});

await t('aliases, flags, action items and reference notes seeded', async () => {
  const [al, fl, ai, rn] = await Promise.all([
    rows('SELECT count(*)::int n FROM rep_aliases'),
    rows('SELECT count(*)::int n FROM rep_flags'),
    rows('SELECT count(*)::int n FROM action_items'),
    rows('SELECT count(*)::int n FROM reference_notes'),
  ]);
  const wantRef =
    (D.KNOWN_ANOMALIES?.length ?? 0) + (D.ROSTER_DISCREPANCIES?.length ?? 0) +
    (D.DATA_QUALITY?.length ?? 0) + (D.LEAD_CONTEXT?.length ?? 0) +
    (D.RETIRED_METRICS?.length ?? 0);
  if (al[0].n !== Object.keys(D.REP_ALIASES ?? {}).length) throw new Error('aliases=' + al[0].n);
  if (fl[0].n !== (D.REP_CONTEXT?.length ?? 0)) throw new Error('flags=' + fl[0].n);
  if (ai[0].n !== (D.ACTION_ITEMS?.length ?? 0)) throw new Error('actions=' + ai[0].n);
  if (rn[0].n !== wantRef) throw new Error(`reference notes=${rn[0].n}, expected ${wantRef}`);
});

await t('seed is idempotent — re-running changes no counts', async () => {
  const before = await rows('SELECT count(*)::int n FROM rep_values');
  await seed({ verbose: false });
  clearMetricCache();
  const after = await rows('SELECT count(*)::int n FROM rep_values');
  if (before[0].n !== after[0].n) throw new Error(`${before[0].n} -> ${after[0].n}`);
});

// ---- routes
console.log('\n== routes ==');
await import(`${ROOT}/server.js`);
await new Promise((r) => setTimeout(r, 400));
const BASE = 'http://127.0.0.1:4599';

const weeks = await rows(`SELECT id,label FROM weeks ORDER BY month, week_no`);
const dbReps = await rows(`SELECT id,name FROM reps ORDER BY sort`);
const targetWeek = weeks.find((w) => w.label === VW[VW.length - 1]);
const firstRep = dbReps[0];
const flaggedRepName = D.REP_CONTEXT?.[0]?.rep;
const flaggedRep = dbReps.find((r) => r.name === flaggedRepName);
// A phrase from the flag note, to prove context reaches the page.
const flagPhrase = (D.REP_CONTEXT?.[0]?.note ?? '').split(/[.—]/)[0].trim().slice(0, 40);

async function get(path, expect = []) {
  const res = await fetch(BASE + path);
  const body = await res.text();
  if (res.status !== 200) throw new Error(`${res.status} — ${body.slice(0, 200)}`);
  if (/<h1>500<\/h1>|<h1>404<\/h1>/.test(body)) {
    throw new Error('error page: ' + (body.match(/<p class="lede">([^<]*)/)?.[1] ?? ''));
  }
  for (const s of expect) if (!body.includes(s)) throw new Error(`missing "${s}"`);
  return body;
}

await t('GET /healthz', async () => {
  const j = await (await fetch(BASE + '/healthz')).json();
  if (!j.ok) throw new Error(JSON.stringify(j));
});
await t('GET / dashboard shows the at-a-glance tiles and the top of the list', async () => {
  const body = await get('/', ['Filled', 'Worth a look', 'Follow-ups', 'Top of the list']);
  const tiles = (body.match(/class="stat"/g) ?? []).length;
  if (tiles < 4) throw new Error(`expected at least 4 stat tiles, found ${tiles}`);
  const cards = (body.match(/class="anom /g) ?? []).length;
  if (cards === 0) throw new Error('no anomaly cards on the dashboard');
});

for (const seg of SEGMENTS) {
  await t(`GET /fill (${seg.code}) renders every metric`, async () => {
    const body = await get(`/fill?week=${targetWeek.id}&segment=${seg.code}`, [
      seg.name, 'input class="cell"', 'Biggest stuck account',
    ]);
    for (const m of METRICS) {
      if (!body.includes(`id="m-${m.key}"`)) throw new Error(`metric ${m.key} not rendered`);
    }
    for (const r of dbReps) {
      if (!body.includes(esc(r.name))) throw new Error(`rep ${r.name} not rendered`);
    }
  });
}

await t('the fill grid shows the seeded values as editable inputs', async () => {
  const body = await get(`/fill?week=${targetWeek.id}&segment=${SEGMENTS[1].code}`);
  const seg = SEGMENTS[1].code;
  let confirmed = 0;
  for (const [key, block] of Object.entries(D.VALUES[seg] ?? {})) {
    for (const [code, val] of Object.entries(block.w2 ?? {})) {
      if (val === null || val === undefined) continue;
      if (!body.includes(`value="${val}"`)) {
        throw new Error(`value ${val} (${key}/${nameFor(code)}) not present as an input`);
      }
      confirmed++;
      if (confirmed >= 12) break;
    }
    if (confirmed >= 12) break;
  }
  if (!confirmed) throw new Error('no seeded values found in the grid');
});

await t('GET /insights before submit warns it is provisional', async () => {
  const body = await get(`/insights?week=${targetWeek.id}`, ["isn't submitted yet"]);
  // The submit button names the week, so it is obvious what you are submitting.
  if (!body.includes(`Submit ${targetWeek.label}`)) {
    throw new Error('submit button does not name the week');
  }
});
await t('GET /team', () => get('/team', ['Team grid', 'Baseline']));
await t('GET /reps shows rep context', () =>
  get('/reps', flaggedRepName ? [esc(flaggedRepName), esc(flagPhrase)] : []));
await t('GET /rep/:id', () => get(`/rep/${firstRep.id}`, [esc(firstRep.name)]));
await t('GET /rep/:id surfaces flags for a flagged rep', async () => {
  if (!flaggedRep) return;
  await get(`/rep/${flaggedRep.id}`, ['Read these numbers with context', esc(flagPhrase)]);
});
await t('GET /trends', () => get('/trends', ['Trends', 'equal maturity']));
await t('GET /trends?segment=', () => get(`/trends?segment=${SEGMENTS[0].code}`, ['Trends']));
await t('GET /actions', async () => {
  const body = await get('/actions', ['Action items']);
  // Expectations are escaped the way the page escapes them.
  for (const a of (D.ACTION_ITEMS ?? []).slice(0, 5)) {
    if (!body.includes(esc(a.title.slice(0, 30)))) throw new Error(`missing "${a.title}"`);
  }
});
await t('GET /gaps', () => get(`/gaps?week=${targetWeek.id}`, ['Data gaps', 'Blocked on data']));
await t('GET /reference surfaces the data-quality findings', async () => {
  const body = await get('/reference', ['Reference', 'Thresholds', 'lower is better']);
  for (const d of D.DATA_QUALITY ?? []) {
    if (!body.includes(esc(d.subject.slice(0, 30)))) throw new Error(`missing "${d.subject}"`);
  }
});
await t('GET /paste', () => get(`/paste?week=${targetWeek.id}&segment=${SEGMENTS[1].code}`, ['Bulk paste', 'accounts']));
await t('GET /export/notion (HTML escapes the markup)', () =>
  get(`/export/notion?month=2026-08&segment=${SEGMENTS[1].code}`,
    ['&lt;table header-row=', 'Team', esc(firstRep.name), 'Copy to clipboard']));
await t('GET /export/notion?format=text emits every metric heading', async () => {
  const body = await (await fetch(
    `${BASE}/export/notion?month=2026-08&segment=${SEGMENTS[0].code}&format=text`)).text();
  const ms = await getMetrics();
  for (const m of ms) {
    const label = typeof m.label === 'string' ? m.label : m.label[SEGMENTS[0].code];
    if (!body.includes(`### ${label}`)) throw new Error(`no heading for ${m.key}`);
  }
  if (!body.includes('<table header-row="true">')) throw new Error('no table markup');
});
await t('static assets served', async () => {
  for (const p of ['/app.css', '/app.js']) {
    const r = await fetch(BASE + p);
    if (r.status !== 200) throw new Error(p + ' -> ' + r.status);
  }
});
await t('unknown path returns 404', async () => {
  const r = await fetch(BASE + '/nonsense');
  if (r.status !== 404) throw new Error('status ' + r.status);
});

// ---- writes
console.log('\n== writes ==');
const postJSON = async (path, body) => {
  const res = await fetch(BASE + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.text() };
};
const postForm = async (path, obj) => {
  const res = await fetch(BASE + path, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(obj).toString(), redirect: 'manual',
  });
  return { status: res.status, body: await res.text() };
};

const SEG = SEGMENTS[1].code;
const WID = targetWeek.id;
const RID = firstRep.id;
const readCell = async (key) => rows(
  `SELECT value FROM rep_values WHERE week_id=$1 AND segment_code=$2 AND metric_key=$3 AND rep_id=$4`,
  [WID, SEG, key, RID]);

await t('POST /api/value saves a rep cell', async () => {
  const r = await postJSON('/api/value', {
    scope: 'rep', week: WID, segment: SEG, metric: 'no_touchpoints_7d',
    rep: RID, value: '18.5', by: 'smoke',
  });
  if (r.status !== 200) throw new Error(r.status + ' ' + r.body.slice(0, 150));
  const v = await readCell('no_touchpoints_7d');
  if (Number(v[0].value) !== 18.5) throw new Error('stored ' + v[0].value);
});
await t('POST /api/value strips % and commas', async () => {
  await postJSON('/api/value', {
    scope: 'rep', week: WID, segment: SEG, metric: 'no_touchpoints_7d',
    rep: RID, value: '22.4%', by: 'smoke',
  });
  const v = await readCell('no_touchpoints_7d');
  if (Number(v[0].value) !== 22.4) throw new Error('stored ' + v[0].value);
});
await t('POST /api/value clears a cell with an em dash', async () => {
  await postJSON('/api/value', {
    scope: 'rep', week: WID, segment: SEG, metric: 'no_touchpoints_7d',
    rep: RID, value: '—', by: 'smoke',
  });
  const v = await readCell('no_touchpoints_7d');
  if (v[0].value !== null) throw new Error('expected null, got ' + v[0].value);
});
await t('POST /api/value rejects non-numeric input', async () => {
  const r = await postJSON('/api/value', {
    scope: 'rep', week: WID, segment: SEG, metric: 'setup_complete_30d',
    rep: RID, value: 'banana', by: 'smoke',
  });
  if (r.status !== 400) throw new Error('expected 400, got ' + r.status);
});
await t('rejected writes are not audited; accepted ones are', async () => {
  const v = await rows(
    `SELECT count(*)::int n FROM value_edits WHERE week_id=$1 AND edited_by='smoke'`, [WID]);
  if (v[0].n !== 3) throw new Error('expected 3 audit rows, got ' + v[0].n);
});
await t('POST /api/value saves a team cell', async () => {
  const r = await postJSON('/api/value', {
    scope: 'team', week: WID, segment: SEG, metric: 'no_touchpoints_7d',
    value: '11.1', by: 'smoke',
  });
  if (r.status !== 200) throw new Error(r.status);
  const v = await rows(
    `SELECT value::float v FROM team_values WHERE week_id=$1 AND segment_code=$2 AND metric_key='no_touchpoints_7d'`,
    [WID, SEG]);
  if (v[0].v !== 11.1) throw new Error('stored ' + v[0].v);
});
await t('POST /api/value saves a stuck-account note', async () => {
  const r = await postJSON('/api/value', {
    scope: 'stuck', week: WID, segment: SEG, rep: RID,
    note: 'Payment application stuck in review 12d', by: 'smoke',
  });
  if (r.status !== 200) throw new Error(r.status + ' ' + r.body.slice(0, 150));
  const v = await rows(
    `SELECT note FROM stuck_accounts WHERE week_id=$1 AND rep_id=$2`, [WID, RID]);
  if (!/stuck in review/.test(v[0].note)) throw new Error(v[0].note);
});

await t('submit unlocks insights', async () => {
  const r = await postForm(`/week/${WID}/submit`, { by: 'Tester' });
  if (r.status !== 302) throw new Error('expected redirect, got ' + r.status);
  const w = await rows('SELECT submitted_at, submitted_by FROM weeks WHERE id=$1', [WID]);
  if (!w[0].submitted_at) throw new Error('not marked submitted');
  if (w[0].submitted_by !== 'Tester') throw new Error('submitted_by ' + w[0].submitted_by);
  const body = await get(`/insights?week=${WID}`, ['Worth a look', 'Notes from the meeting']);
  if (body.includes("isn't submitted yet")) throw new Error('still showing the pre-submit warning');
});
await t('the full agenda is available but tucked away, and does not flood', async () => {
  const body = await get(`/insights?week=${WID}`);
  const count = Number(body.match(/Every move over 10 points \((\d+)\)/)?.[1] ?? -1);
  if (count <= 0) throw new Error('agenda count = ' + count);
  const ceiling = METRICS.length * SEGMENTS.length * dbReps.length * 0.25;
  if (count > ceiling) throw new Error(`agenda flooded: ${count} items (ceiling ${Math.round(ceiling)})`);
  // It must be collapsed by default — that is the point of the redesign.
  if (!/<details class="help">[\s\S]{0,200}Every move over 10 points/.test(body)) {
    throw new Error('agenda should be behind a collapsed toggle');
  }
  console.log(`       (agenda: ${count} items, collapsed)`);
});
await t('editing after submit is flagged and shown', async () => {
  await postJSON('/api/value', {
    scope: 'rep', week: WID, segment: SEG, metric: 'setup_complete_30d',
    rep: RID, value: '15', by: 'Reviewer',
  });
  const w = await rows('SELECT edited_after_submit FROM weeks WHERE id=$1', [WID]);
  if (!w[0].edited_after_submit) throw new Error('week flag not set');
  const e = await rows(
    `SELECT after_submit FROM value_edits WHERE week_id=$1 AND edited_by='Reviewer'`, [WID]);
  if (!e[0].after_submit) throw new Error('edit not marked after_submit');
  await get(`/insights?week=${WID}`, ['edited since', 'Numbers changed after submitting']);
});
await t('reopen clears submitted state, resubmit restores it', async () => {
  const r = await postForm(`/week/${WID}/reopen`, {});
  if (r.status !== 302) throw new Error('status ' + r.status);
  const w = await rows('SELECT submitted_at, reopened_at FROM weeks WHERE id=$1', [WID]);
  if (w[0].submitted_at) throw new Error('still submitted');
  if (!w[0].reopened_at) throw new Error('reopened_at not set');
  await postForm(`/week/${WID}/submit`, { by: 'Tester' });
});
await t('meeting notes save', async () => {
  await postForm(`/week/${WID}/note`, { attendees: 'A, B', body: 'Discussed the outliers.' });
  const n = await rows('SELECT body FROM meeting_notes WHERE week_id=$1', [WID]);
  if (!/Discussed the outliers/.test(n[0].body)) throw new Error(n[0].body);
});

await t('bulk paste resolves full names, aliases and last names', async () => {
  const aliasPairs = Object.entries(D.REP_ALIASES ?? {});
  // Pick three distinct reps: one by full name, one by alias, one by last name.
  const byFull = dbReps[0];
  const aliasEntry = aliasPairs.find(([, full]) => full !== byFull.name);
  const byAlias = aliasEntry ? dbReps.find((r) => r.name === aliasEntry[1]) : null;
  const byLast = dbReps.find(
    (r) => r.name !== byFull.name && r.name !== byAlias?.name &&
      dbReps.filter((x) => x.name.split(' ').pop() === r.name.split(' ').pop()).length === 1
  );
  if (!aliasEntry || !byAlias || !byLast) throw new Error('dataset lacks usable alias/last-name cases');

  const lines = [
    `${byFull.name}\t12\t2`,
    `${aliasEntry[0]}\t9.5\t3`,
    `${byLast.name.split(' ').pop()}\t7\t1`,
    'Definitely Nobody\t5\t5',
  ];
  const r = await postForm('/paste', {
    week: String(WID), segment: SEG,
    columns: 'no_touchpoints_7d,calendar_days_out',
    data: lines.join('\n'),
  });
  if (r.status !== 200) throw new Error('status ' + r.status);
  if (!r.body.includes('6 cells saved')) {
    throw new Error('saved count: ' + (r.body.match(/<strong>(\d+ cells saved)/)?.[1] ?? '?'));
  }
  if (!r.body.includes('No rep matched')) throw new Error('unknown name not reported');

  const v = await rows(
    `SELECT p.name, rv.value::float v FROM rep_values rv JOIN reps p ON p.id=rv.rep_id
      WHERE rv.week_id=$1 AND rv.metric_key='no_touchpoints_7d' AND rv.filled_by='bulk paste'`,
    [WID]);
  const got = Object.fromEntries(v.map((x) => [x.name, x.v]));
  if (got[byFull.name] !== 12) throw new Error('full name failed: ' + JSON.stringify(got));
  if (got[byAlias.name] !== 9.5) throw new Error(`alias "${aliasEntry[0]}" failed: ` + JSON.stringify(got));
  if (got[byLast.name] !== 7) throw new Error('last name failed: ' + JSON.stringify(got));
});
await t('bulk paste rejects an unknown metric key without writing', async () => {
  const r = await postForm('/paste', {
    week: String(WID), segment: SEG, columns: 'not_a_metric',
    data: `${dbReps[0].name}\t5`,
  });
  if (!r.body.includes('Unknown metric key')) throw new Error('no error shown');
  if (!r.body.includes('0 cells saved')) throw new Error('it wrote anyway');
});
await t('action item create + update', async () => {
  await postForm('/actions', {
    title: 'Smoke test item', category: 'Coaching', owner: 'Tester',
    hypothesis: 'because', rep_id: String(RID), segment_code: SEG,
  });
  const a = await rows(`SELECT id FROM action_items WHERE title='Smoke test item'`);
  if (!a.length) throw new Error('not created');
  await postForm(`/actions/${a[0].id}`, { status: 'Done', owner: 'Owner2', due_date: '2026-08-20' });
  const b = await rows(`SELECT status, owner FROM action_items WHERE id=$1`, [a[0].id]);
  if (b[0].status !== 'Done') throw new Error('status ' + b[0].status);
  if (b[0].owner !== 'Owner2') throw new Error('owner ' + b[0].owner);
});
await t('notion export reflects an edited value', async () => {
  const body = await (await fetch(
    `${BASE}/export/notion?month=2026-08&segment=${SEG}&format=text`)).text();
  if (!body.includes('15%')) throw new Error('edited value (15) missing from export');
});

console.log('\n== anomalies, all-data and ask ==');

await t('insights leads with a single ranked list of one-line cards', async () => {
  const body = await get(`/insights?week=${WID}`, ['Worth a look']);
  const cards = (body.match(/class="anom /g) ?? []).length;
  if (cards === 0) throw new Error('no anomaly cards rendered');
  console.log(`       (${cards} cards on the page)`);
  // Each card is one line, with the reasoning behind a toggle rather than inline.
  if (!/class="anom-what"/.test(body)) throw new Error('cards are missing the one-line summary');
  if (!/class="anom-more"/.test(body)) throw new Error('reasoning should be behind a toggle');
  if (!/class="anom-detail"/.test(body)) throw new Error('cards carry no explanation at all');
  // The old wall of category sections must be gone.
  if (/Start here/.test(body)) throw new Error('the old multi-section layout is still rendering');
});

await t('GET /data lists rows and offers a CSV', () =>
  get('/data', ['All data', 'Download CSV', 'sub-team total']));

await t('GET /data filters by segment', async () => {
  const seg = SEGMENTS[1].code;
  const body = await get(`/data?segment=${seg}`);
  const rowCount = (body.match(/<tr>/g) ?? []).length;
  if (rowCount < 2) throw new Error('no rows returned for the filter');
  for (const other of SEGMENTS.filter((s) => s.code !== seg)) {
    // Other segment names may appear in the filter dropdown, but not in a data cell.
    if (new RegExp(`<td class="lead">${other.name}</td>`).test(body)) {
      throw new Error(`filter leaked ${other.name} rows`);
    }
  }
});

await t('GET /data.csv returns parseable CSV with a header', async () => {
  const res = await fetch(`${BASE}/data.csv`);
  if (res.status !== 200) throw new Error('status ' + res.status);
  if (!(res.headers.get('content-type') ?? '').includes('csv')) {
    throw new Error('wrong content-type: ' + res.headers.get('content-type'));
  }
  const text = await res.text();
  const lines = text.trim().split('\n');
  if (lines[0] !== 'month,week,segment,metric,level,value,note,entered_by,entered_at') {
    throw new Error('unexpected header: ' + lines[0]);
  }
  if (lines.length < 50) throw new Error('only ' + (lines.length - 1) + ' data rows');
  // Column count must be stable across rows (quoting handled correctly).
  const cols = (line) => (line.match(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g) ?? []).length + 1;
  for (const line of lines.slice(1, 40)) {
    if (cols(line) !== 9) throw new Error('ragged row: ' + line);
  }
  console.log(`       (${lines.length - 1} CSV rows)`);
});

await t('GET /ask renders the question box and example chips', () =>
  get(`/ask?week=${WID}`, ['Ask a question', 'Try one of these', 'class="chipset"']));

await t('ask: "what changed this week" answers from the data, no model', async () => {
  const body = await get(`/ask?week=${WID}&q=${encodeURIComponent('what changed this week?')}`);
  if (!body.includes('from the data')) throw new Error('did not answer deterministically');
  if (/Answered by a model/.test(body)) throw new Error('should not have called the model');
});

await t('ask: worst-on-a-metric ranks within the sub-team only', async () => {
  const seg = SEGMENTS[1];
  const body = await get(
    `/ask?week=${WID}&q=${encodeURIComponent(`who is worst on setup complete in ${seg.name}?`)}`
  );
  if (!body.includes('from the data')) throw new Error('not answered deterministically');
  if (!/weakest/.test(body)) throw new Error('no ranking answer');
  if (!body.includes('never compared across segments')) {
    throw new Error('missing the within-segment caveat');
  }
});

await t('ask: a rep name returns that rep across their sub-teams', async () => {
  const rep = dbReps[0];
  const body = await get(`/ask?week=${WID}&q=${encodeURIComponent(`how is ${rep.name} doing?`)}`);
  if (!body.includes(esc(rep.name))) throw new Error('rep not named in the answer');
  if (!body.includes('from the data')) throw new Error('not answered deterministically');
});

await t('ask: a metric name returns it by sub-team', async () => {
  const body = await get(`/ask?week=${WID}&q=${encodeURIComponent('how is engagement doing?')}`);
  if (!body.includes('from the data')) throw new Error('not answered deterministically');
  for (const s of SEGMENTS) {
    if (!body.includes(esc(s.name))) throw new Error(`missing ${s.name}`);
  }
});

await t('ask: lower-is-better metrics say so', async () => {
  const body = await get(
    `/ask?week=${WID}&q=${encodeURIComponent('who is best on 90-day cancellation rate?')}`
  );
  if (!/Lower is better/.test(body)) throw new Error('did not flag the direction');
});

await t('ask: missing-data question lists blocked metrics', async () => {
  const body = await get(`/ask?week=${WID}&q=${encodeURIComponent('which metrics are missing data?')}`);
  if (!body.includes('from the data')) throw new Error('not answered deterministically');
  if (!/Blocked because the source cannot supply/.test(body)) throw new Error('no blocked list');
});

await t('ask: an unrecognised question degrades honestly without a key', async () => {
  const hadKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const body = await get(
      `/ask?week=${WID}&q=${encodeURIComponent('what is the airspeed velocity of an unladen swallow')}`
    );
    if (!/can't answer that one from the data/.test(body)) {
      throw new Error('did not fall back honestly');
    }
    if (/Answered by a model/.test(body)) throw new Error('claimed a model answer with no key');
  } finally {
    if (hadKey) process.env.ANTHROPIC_API_KEY = hadKey;
  }
});

await t('ask with no question renders no answer block', async () => {
  const body = await get(`/ask?week=${WID}`);
  if (/from the data<\/span>/.test(body)) throw new Error('answered a question nobody asked');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
