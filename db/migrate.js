import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool } from '../lib/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const TABLES = [
  'value_edits',
  'reference_notes',
  'meeting_notes',
  'action_items',
  'rep_flags',
  'stuck_accounts',
  'team_values',
  'rep_values',
  'weeks',
  'metrics',
  'rep_aliases',
  'reps',
  'segments',
];

async function main() {
  const drop = process.argv.includes('--drop');

  if (drop) {
    console.log('Dropping existing tables…');
    await pool.query(`DROP TABLE IF EXISTS ${TABLES.join(', ')} CASCADE`);
  }

  const sql = await readFile(path.join(here, 'schema.sql'), 'utf8');
  await pool.query(sql);
  console.log('Schema applied.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
