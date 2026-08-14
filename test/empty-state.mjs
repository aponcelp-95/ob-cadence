// Reproduces a fresh deploy: schema present, nothing seeded.
// Every page must explain itself rather than throw.

import pg from 'pg';
import { newDb } from 'pg-mem';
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
process.env.PORT = '4602';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + (e.message || e).toString().split('\n')[0]); }
};

const { one, rows } = await import(`${ROOT}/lib/db.js`);
const { esc } = await import(`${ROOT}/views/layout.js`);

// NOTE: no schema applied here and no seed — the server must bootstrap itself,
// exactly as it does against a fresh DeployBay Postgres.
await import(`${ROOT}/server.js`);
const BASE = 'http://127.0.0.1:4602';

// The schema is applied in the background so the port opens immediately; poll
// for it rather than assuming a fixed delay.
for (let i = 0; i < 40; i++) {
  try {
    await one(`SELECT count(*)::int AS n FROM weeks`);
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}

console.log('== fresh database, nothing seeded ==');

await t('server applied the schema in the background, without blocking the port', async () => {
  const r = await one(`SELECT count(*)::int AS n FROM weeks`);
  if (!r) throw new Error('weeks table still missing');
  if (r.n !== 0) throw new Error('expected an empty weeks table, got ' + r.n);
});

await t('/healthz still answers', async () => {
  const j = await (await fetch(BASE + '/healthz')).json();
  if (!j.ok) throw new Error(JSON.stringify(j));
});

// Pages that need a week to mean anything must say so explicitly.
const WEEK_PAGES = ['/', '/fill', '/insights', '/gaps', '/paste', '/team',
                    '/trends', '/export/notion', '/ask'];
// These render fine with nothing in them (an empty list is a valid answer).
const LIST_PAGES = ['/reps', '/actions', '/reference', '/data'];

const noFiveHundred = async (p) => {
  const res = await fetch(BASE + p);
  const body = await res.text();
  if (/<h1>500<\/h1>/.test(body)) {
    throw new Error('500: ' + (body.match(/<p class="lede">([^<]*)/)?.[1] ?? ''));
  }
  return body;
};

for (const p of WEEK_PAGES) {
  await t(`${p} explains itself instead of throwing`, async () => {
    const body = await noFiveHundred(p);
    if (!body.includes('Nothing imported yet')) {
      throw new Error('rendered without the empty-state message');
    }
  });
}

for (const p of LIST_PAGES) {
  await t(`${p} renders an empty list without throwing`, async () => {
    const body = await noFiveHundred(p);
    if (!body.includes('Operational Cadence')) throw new Error('page did not render');
  });
}

// The database is unreachable from outside the platform network, so the browser
// importer is the real loading path. Prove it end to end.
console.log('\n== browser import path ==');

await t('/import renders the importer, not the empty state', async () => {
  const body = await noFiveHundred('/import');
  if (!body.includes('Import dataset')) throw new Error('importer did not render');
  if (body.includes('Nothing imported yet')) throw new Error('guard swallowed /import');
  if (!body.includes('This database is empty')) throw new Error('did not report an empty database');
});

await t('POST /api/import rejects a payload that is not a dataset', async () => {
  for (const bad of [{}, { REPS: [] }, { REPS: 'x', WEEKS: [] }, null]) {
    const res = await fetch(BASE + '/api/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bad),
    });
    if (res.status !== 400) throw new Error(`expected 400 for ${JSON.stringify(bad)}, got ${res.status}`);
  }
});

let imported;
await t('POST /api/import loads a dataset into an empty database', async () => {
  const mod = await import(`${ROOT}/db/seed-data.example.js`);
  const payload = Object.fromEntries(Object.entries(mod).filter(([, v]) => v !== undefined));
  const res = await fetch(BASE + '/api/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  imported = await res.json();
  if (!res.ok) throw new Error(imported.error);
  if (!imported.repCells) throw new Error('no rep cells written');
  // Counts arrive as JSON; coerce rather than assume the driver's number type.
  if (Number(imported.counts.reps) !== payload.REPS.length) {
    throw new Error(`reps ${imported.counts.reps} != ${payload.REPS.length}`);
  }
  if (Number(imported.counts.weeks) !== payload.WEEKS.length) {
    throw new Error(`weeks ${imported.counts.weeks} != ${payload.WEEKS.length}`);
  }
  console.log(`       (${imported.repCells} rep cells, ${imported.teamCells} team cells)`);
});

await t('the app comes alive immediately after import', async () => {
  const body = await noFiveHundred('/');
  if (body.includes('Nothing imported yet')) {
    throw new Error('still showing the empty state — the guard did not reset');
  }
  if (!body.includes('Enter the numbers')) throw new Error('dashboard did not render');
});

await t('the grid renders real values straight after import', async () => {
  const body = await noFiveHundred('/fill');
  if (!body.includes('input class="cell"')) throw new Error('no editable cells');
  const reps = await rows('SELECT name FROM reps ORDER BY sort LIMIT 3');
  for (const r of reps) {
    if (!body.includes(esc(r.name))) throw new Error(`rep ${r.name} missing from the grid`);
  }
});

await t('re-importing is idempotent', async () => {
  const before = await rows('SELECT count(*)::int n FROM rep_values');
  const mod = await import(`${ROOT}/db/seed-data.example.js`);
  const payload = Object.fromEntries(Object.entries(mod).filter(([, v]) => v !== undefined));
  const res = await fetch(BASE + '/api/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  const after = await rows('SELECT count(*)::int n FROM rep_values');
  if (before[0].n !== after[0].n) throw new Error(`${before[0].n} -> ${after[0].n}`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
