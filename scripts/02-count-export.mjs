// Count an export the way a CSV parser sees it (not line by line), and write manifest.json:
// per file the records, physical lines, sum of amount, latest updated_at and the SHA-256.
// These are the "old system" numbers the import is checked against.
// Usage: node scripts/02-count-export.mjs [export-dir]
import { createReadStream, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'export';

// A small RFC 4180 reader: quoted fields may contain commas, quotes ("") and line breaks.
async function* records(path) {
  let field = '', row = [], quoted = false, prev = '';
  for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
    for (const ch of chunk) {
      if (quoted) {
        if (ch === '"') { quoted = false; prev = '"'; continue; }
        field += ch;
      } else if (ch === '"') { if (prev === '"') field += '"'; quoted = true; }
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field.replace(/\r$/, '')); yield row; row = []; field = ''; }
      else field += ch;
      prev = ch === '"' ? prev : ch;
    }
  }
  if (field || row.length) { row.push(field); yield row; }
}

async function count(file, amountCol, updatedCol) {
  const path = join(dir, file);
  const hash = createHash('sha256');
  let lines = 0;
  for await (const chunk of createReadStream(path)) { hash.update(chunk); for (const b of chunk) if (b === 10) lines++; }
  let header = null, n = 0, sum = 0, latest = '', bom = false;
  const ids = new Set();
  for await (const r of records(path)) {
    if (!header) { bom = r[0].startsWith('﻿'); header = r.map((h) => h.replace(/^﻿/, '')); continue; }
    n++; ids.add(r[0]);
    if (amountCol != null && r[amountCol] !== '') sum += Number(r[amountCol]);
    if (r[updatedCol] > latest) latest = r[updatedCol]; // "YYYY/MM/DD HH:MM" sorts as text
  }
  return { file, records: n, distinct_ids: ids.size, physical_lines: lines, has_bom: bom, columns: header,
    sum_amount: amountCol == null ? null : sum, latest_updated_at: latest, sha256: hash.digest('hex') };
}

const manifest = { counted_at: new Date().toISOString(), files: [
  await count('customers.csv', null, 8),
  await count('activities.csv', 5, 7),
] };
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
for (const f of manifest.files)
  console.log(`${f.file.padEnd(16)} records ${f.records}  (lines ${f.physical_lines})  ids ${f.distinct_ids}  sum_amount ${f.sum_amount ?? '-'}  latest ${f.latest_updated_at}  bom ${f.has_bom}`);
