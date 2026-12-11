// Make a fake CRM export: customers.csv and activities.csv, like many SaaS exports
// (UTF-8 with BOM, CRLF line endings, dates as "YYYY/MM/DD HH:MM", notes with line breaks,
// commas and quotes). Everything is fictional. Seeded, so the same command gives the same files.
// Usage: node scripts/01-make-sample-export.mjs [out-dir] [activities]   (default: export 400000)
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2] ?? 'export';
const N_ACT = Number(process.argv[3] ?? 400000);
const N_CUST = 5000;
const ORPHANS = 25; // activities whose customer was deleted in the old system (real exports have these)
mkdirSync(outDir, { recursive: true });

let seed = 20261211;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pad = (n, w) => String(n).padStart(w, '0');
const csv = (v) => (v == null ? '' : /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const ts = (d) => `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1, 2)}/${pad(d.getUTCDate(), 2)} ${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}`;
const start = Date.UTC(2022, 0, 1), end = Date.UTC(2026, 10, 30);
const when = () => new Date(start + rnd() * (end - start));

const companies = ['商事', '製作所', '物産', '工業', 'システムズ', '運輸', '食品', '設計'];
const places = ['みどり', 'あおば', 'さくら', 'ひかり', 'こだま', 'すずかけ', 'ほしの', 'つばさ'];
const people = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤'];
const owners = ['営業1課 A', '営業1課 B', '営業2課 C', '営業2課 D'];
const kinds = ['訪問', '電話', 'メール', '見積'];
const subjects = ['定例の打ち合わせ', '新製品のご案内', '見積の再提出', '請求書の確認', '納期の相談', 'ご要望のヒアリング'];
const lines = ['先方の担当者が変わったので、改めてご挨拶しました。', '前回の見積から数量が増える見込みです。',
  '来月の展示会に来ていただけることになりました。', '支払い条件について、経理の方と相談するとのことです。',
  '「急ぎではない」とのこと。次回は年明けに連絡します。', '資料を送付済み。質問が2点あり、来週回答します。'];

const BOM = '﻿';
const c = createWriteStream(join(outDir, 'customers.csv'));
c.write(BOM + 'id,company_name,contact_name,email,phone,owner,status,created_at,updated_at\r\n');
for (let i = 1; i <= N_CUST; i++) {
  const created = when(), updated = new Date(Math.min(end, created.getTime() + rnd() * 3e10));
  c.write([`C${pad(i, 5)}`, `${pick(places)}${pick(companies)} ${pad(i, 4)}（架空）`, `${pick(people)} ${pick(['様', ''])}`.trim(),
    `contact${i}@example.com`, `000-0000-${pad(i % 10000, 4)}`, pick(owners), rnd() < 0.9 ? 'active' : 'inactive', ts(created), ts(updated)]
    .map(csv).join(',') + '\r\n');
}
c.end();

const a = createWriteStream(join(outDir, 'activities.csv'));
a.write(BOM + 'id,customer_id,kind,subject,note,amount,occurred_at,updated_at\r\n');
for (let i = 1; i <= N_ACT; i++) {
  const cust = i <= ORPHANS ? `C${pad(N_CUST + i, 5)}` : `C${pad(1 + Math.floor(rnd() * N_CUST), 5)}`;
  let note = `${pick(lines)}${pick(lines)}${pick(lines)}`;
  if (i % 50 === 0) note += `\n追記：${pick(lines)}`;            // a line break inside the field
  if (i % 70 === 0) note += ` 品番は "AX-${pad(i % 1000, 3)}", "BX-2" の2点。`; // quotes and commas
  const occurred = when(), updated = new Date(Math.min(end, occurred.getTime() + rnd() * 5e9));
  const amount = pick(kinds) === '見積' || rnd() < 0.2 ? String(Math.floor(rnd() * 500) * 1000) : '';
  const ok = a.write([`A${pad(i, 7)}`, cust, pick(kinds), pick(subjects), note, amount, ts(occurred), ts(updated)].map(csv).join(',') + '\r\n');
  if (!ok) await new Promise((r) => a.once('drain', r));
}
a.end();
await new Promise((r) => a.on('finish', r));
console.log(`wrote ${outDir}/customers.csv (${N_CUST} rows) and ${outDir}/activities.csv (${N_ACT} rows, ${ORPHANS} with a deleted customer)`);
