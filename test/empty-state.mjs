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

const { one } = await import(`${ROOT}/lib/db.js`);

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
                    '/trends', '/export/notion'];
// These render fine with nothing in them (an empty list is a valid answer).
const LIST_PAGES = ['/reps', '/actions', '/reference'];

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

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
