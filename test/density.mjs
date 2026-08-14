// How much is on the screen? Counts visible words and top-level controls per
// page, so "it looks complicated" becomes something measurable rather than a
// matter of taste. Fails if a page drifts back into a wall of text.

import pg from 'pg';
import { newDb } from 'pg-mem';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

const mem = newDb({ autoCreateForeignKeyIndices: true });
mem.public.registerFunction({ name: 'now', returns: 'timestamptz', implementation: () => new Date() });
const adapter = mem.adapters.createPg();
pg.Pool = adapter.Pool;
pg.Client = adapter.Client;
process.env.DATABASE_URL = 'postgres://mem/mem';
process.env.PORT = '4603';

const { pool, rows } = await import(`${ROOT}/lib/db.js`);
await pool.query(await readFile(`${ROOT}/db/schema.sql`, 'utf8'));
const { seed } = await import(`${ROOT}/db/seed.js`);
await seed({ verbose: false });
const { clearMetricCache } = await import(`${ROOT}/lib/queries.js`);
clearMetricCache();

await import(`${ROOT}/server.js`);
const BASE = 'http://127.0.0.1:4603';
await new Promise((r) => setTimeout(r, 400));

const week = (await rows(`SELECT id FROM weeks WHERE label='Aug W2'`))[0];

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
};

/**
 * Words a reader actually sees, excluding anything inside a collapsed <details>.
 * Walks the tags so nested toggles are handled — a non-greedy regex stops at the
 * first inner </details> and silently counts the rest.
 */
function stripCollapsed(html) {
  const tag = /<details([^>]*)>|<\/details>/g;
  let out = '';
  let last = 0;
  let depth = 0;          // how deep inside ANY details we are
  let hideFrom = -1;      // where the outermost collapsed block started
  let m;
  while ((m = tag.exec(html))) {
    const isOpenTag = m[0][1] !== '/';
    if (isOpenTag) {
      const collapsed = !/\bopen\b/.test(m[1]);
      if (hideFrom < 0 && collapsed) {
        out += html.slice(last, m.index);
        hideFrom = depth;
      }
      depth++;
    } else {
      depth--;
      if (hideFrom >= 0 && depth === hideFrom) {
        hideFrom = -1;
        last = m.index + m[0].length;
      }
    }
  }
  return out + (hideFrom < 0 ? html.slice(last) : '');
}

/**
 * Prose words on screen — the sentences a reader has to digest.
 *
 * Deliberately counts only running text (<p>, <li>, <dd>), not headings, tile
 * labels, buttons, table cells or numbers. The complaint was "too many lines to
 * read", not "too much on the page": a grid of numbers is scannable, a wall of
 * sentences is not, and counting both together punishes the wrong thing.
 */
function proseWords(html) {
  const body = stripCollapsed(html)
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ');
  let total = 0;
  for (const m of body.matchAll(/<(p|li|dd)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    total += m[2]
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z]+;|&#\d+;/g, ' ')
      .split(/\s+/)
      .filter((w) => /[a-zA-Z]/.test(w)).length;
  }
  return total;
}

const get = async (p) => (await fetch(BASE + p)).text();

// The counter is load-bearing, so verify it on a known input first.
t('the word counter ignores nested collapsed toggles', () => {
  const html = `<p>one two</p>
    <details><summary>hidden</summary>
      <div><details><summary>inner</summary><p>deep words here</p></details></div>
      <p>also hidden</p>
    </details>
    <details open><summary>shown</summary><p>visible words</p></details>
    <p>three</p>`;
  const n = proseWords(html);
  // "one two" + "visible words" + "three" = 5 (summaries are not prose)
  if (n !== 5) throw new Error(`counted ${n}, expected 5`);
});

console.log('== how much is on the screen ==');

const home = await get('/');
const insights = await get(`/insights?week=${week.id}`);
const fill = await get(`/fill?week=${week.id}&segment=SMB`);
const ask = await get(`/ask?week=${week.id}`);

for (const [label, html, ceiling] of [
  ['home', home, 40],
  ['insights', insights, 40],
  ['fill', fill, 40],
  ['ask', ask, 40],
]) {
  const n = proseWords(html);
  t(`${label}: ${n} words of prose to read (ceiling ${ceiling})`, () => {
    if (n > ceiling) throw new Error(`${n} words of prose — put detail behind a toggle`);
  });
}

t('the nav is one flat row of links', () => {
  const bar = home.match(/<nav class="mainnav">([\s\S]*?)<\/nav>/)?.[1] ?? '';
  const links = (bar.match(/<a /g) ?? []).length;
  if (links < 8) throw new Error(`${links} nav links — the full set should be reachable`);
  if (/<details/.test(bar)) throw new Error('nav should not hide links behind a menu');
});

t('stylesheet and script URLs carry a content hash', () => {
  const css = home.match(/href="\/app\.css\?v=([a-f0-9]{10})"/);
  const js = home.match(/src="\/app\.js\?v=([a-f0-9]{10})"/);
  if (!css) throw new Error('app.css is unversioned — a deploy will serve stale CSS from cache');
  if (!js) throw new Error('app.js is unversioned');
  if (css[1] === js[1]) throw new Error('css and js hashes should differ');
});

t('the numbers still get their tiles and grids', () => {
  if ((home.match(/class="stat"/g) ?? []).length < 4) throw new Error('home lost its stat tiles');
  if ((insights.match(/class="stat"/g) ?? []).length < 3) throw new Error('insights lost its tiles');
  if (!/table class="grid"/.test(fill)) throw new Error('fill lost its grid');
});

t('the fill grid does not repeat a metric definition for every metric', () => {
  // 17 metrics: the definitions must be collapsed, not 17 paragraphs on screen.
  const openDefs = (fill.match(/class="metric-def"/g) ?? []).length;
  if (openDefs > 4) throw new Error(`${openDefs} definitions rendered inline`);
  const toggles = (fill.match(/What is this\?/g) ?? []).length;
  if (toggles < 10) throw new Error(`only ${toggles} metrics offer an explanation on demand`);
});

t('insights leads with cards, not paragraphs', () => {
  const cards = (insights.match(/class="anom /g) ?? []).length;
  const paragraphs = (insights.match(/<p class="lede">/g) ?? []).length;
  if (cards < 5) throw new Error(`only ${cards} cards`);
  if (paragraphs > 1) throw new Error(`${paragraphs} intro paragraphs, expected at most 1`);
});

t('every page keeps its intro to one short sentence or none', () => {
  for (const [label, html] of [['home', home], ['insights', insights], ['fill', fill], ['ask', ask]]) {
    const ledes = [...html.matchAll(/<p class="lede">([\s\S]*?)<\/p>/g)].map((m) =>
      m[1].replace(/<[^>]+>/g, ' ').trim()
    );
    if (ledes.length > 1) throw new Error(`${label} has ${ledes.length} ledes`);
    for (const l of ledes) {
      const words = l.split(/\s+/).filter(Boolean).length;
      if (words > 22) throw new Error(`${label} intro is ${words} words: "${l.slice(0, 60)}…"`);
    }
  }
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
