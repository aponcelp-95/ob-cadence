// Serialise the local seed dataset to JSON for the browser importer.
//
//   npm run export-payload
//
// Writes ob-cadence-dataset.json in the project root. That file contains real
// names and figures, so it is git-ignored — upload it at /import and delete it
// when you are done.

import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'ob-cadence-dataset.json');

const privatePath = path.join(ROOT, 'db', 'seed-data.js');
const usePrivate = existsSync(privatePath);
const mod = await import(usePrivate ? '../db/seed-data.js' : '../db/seed-data.example.js');
const source = usePrivate ? 'db/seed-data.js' : 'db/seed-data.example.js';

// Every export, verbatim. The importer reads the same shape db/seed.js does.
const payload = Object.fromEntries(
  Object.entries(mod).filter(([, v]) => v !== undefined)
);

const json = JSON.stringify(payload, null, 2);
await writeFile(OUT, json, 'utf8');

const repCells = Object.values(payload.VALUES ?? {}).reduce(
  (total, byMetric) =>
    total +
    Object.values(byMetric).reduce(
      (n, block) =>
        n +
        Object.keys(block.w1 ?? {}).length +
        Object.keys(block.w2 ?? {}).length +
        Object.keys(block.w3 ?? {}).length +
        Object.keys(block.w4 ?? {}).length,
      0
    ),
  0
);

console.log(`Wrote ${OUT}`);
console.log(
  `  source: ${source}\n` +
  `  ${(payload.REPS ?? []).length} reps · ${(payload.WEEKS ?? []).length} weeks · ` +
  `${repCells} rep cells · ${(payload.ACTION_ITEMS ?? []).length} action items\n` +
  `  ${Math.round(json.length / 1024)} KB`
);
if (!usePrivate) {
  console.log('\nNOTE: exported the EXAMPLE dataset — invented names and numbers.');
}
