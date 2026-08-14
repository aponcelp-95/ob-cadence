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

function visibleWords(html) {
  const body = stripCollapsed(html);
  return body
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/g, ' ')
    .split(/\s+/)
    .filter((w) => /[a-zA-Z]/.test(w)).length;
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
  const n = visibleWords(html);
  // one two + shown + visible words + three = 6
  if (n !== 6) throw new Error(`counted ${n}, expected 6`);
});

console.log('== how much is on the screen ==');

const home = await get('/');
const insights = await get(`/insights?week=${week.id}`);
const fill = await get(`/fill?week=${week.id}&segment=SMB`);
const ask = await get(`/ask?week=${week.id}`);

for (const [label, html, ceiling] of [
  ['home', home, 130],
  ['insights', insights, 180],
  ['ask', ask, 120],
]) {
  const n = visibleWords(html);
  t(`${label}: ${n} visible words (ceiling ${ceiling})`, () => {
    if (n > ceiling) throw new Error(`${n} words is too many — put detail behind a toggle`);
  });
}

t('the top nav shows 3 everyday links plus one More menu', () => {
  const primary = (home.match(/<nav class="mainnav">([\s\S]*?)<details/)?.[1] ?? '');
  const links = (primary.match(/<a /g) ?? []).length;
  if (links !== 3) throw new Error(`${links} primary links, expected 3`);
  if (!/<details class="more"/.test(home)) throw new Error('no More menu');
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
