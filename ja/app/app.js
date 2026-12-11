// 移行チェックボード: 旧システム（SaaS）の書き出しファイルから数えた数字と、新しいデータベースの数字を
// 並べて確かめる。移行後に新しいデータベースで直した行を一覧・CSVにし、必要ならバッチを切り戻す。
// 前提: sql/01-schema.sql → 02-import-role.sql → 03-demo-users.sql を実行し、psql で取り込み済み。

// ---- 画面の文言（英語版 app/ との違いはこのブロックとコメントだけ） ----
const T = {
  locale: 'ja-JP',
  signedInAs: (email, name) => `${email}（${name}）`,
  notStaff: 'このアカウントはスタッフではありません。表は空に見え、操作はすべて断られます。',
  batchCols: ['バッチ', '取り込んだ日時', '顧客', '活動', '取り込まなかった活動', '状態', ''],
  loaded: '取り込み済み', rolledBack: (d) => `${d} に切り戻し`,
  show: 'これを見る', noBatches: 'まだ取り込みはありません。',
  cmpHint: '「旧システム」は書き出したファイルを CSV として数えた数字（manifest.json）です。顧客が見つからない活動は取り込まず、行ごと「取り込めなかった行」に残しています。',
  rejTitle: (n) => `取り込めなかった行（${n} 件、先頭 5 件）`,
  cmpCols: ['項目', '旧システム', '新しいデータベース', ''],
  items: {
    'customers: rows': '顧客の件数',
    'activities: rows (loaded + rejected)': '活動の件数（取り込んだ＋取り込まなかった）',
    'activities: sum of amount (loaded + rejected)': '活動の金額の合計（取り込んだ＋取り込まなかった）',
    'activities: rejected (customer missing)': '取り込まなかった活動（顧客なし）',
    'activities: amount in rejected rows': 'そのうち取り込まなかった活動の金額',
  },
  match: '一致', mismatch: '不一致', info: '参考',
  cmpRolledBack: 'このバッチは切り戻し済みです。新しいデータベース側が 0 なのは、行を消した結果です。',
  rolledBackVerdict: '切り戻し済み',
  editHint: '切り戻すと、ここに出ている変更も消えます。切り戻す前に CSV で書き出し、旧システムに入れ直してください。',
  custNotFound: (id) => `顧客 ${id} はこのバッチにありません。`,
  custSaved: (id, name) => `顧客 ${id}（${name}）を保存しました（新しいデータベースだけの変更として記録されます）。`,
  editCount: (c, a) => `顧客 ${c} 件・活動 ${a} 件`,
  editCols: ['種類', 'ID', '内容', '直した日時'],
  customer: '顧客', activity: '活動',
  noEdits: '移行後に直した行はありません。',
  csvName: (b) => `edited-since-${b}.csv`,
  csvDone: (n) => `${n} 行を CSV に書き出しました。`,
  rbHint: (b) => `バッチ「${b}」の行をすべて消し、状態を「切り戻し」にします。旧システムに戻るときに使います。元に戻せません。`,
  rbFacts: (a, c, e) => [`消える活動: ${a.toLocaleString('ja-JP')} 件`, `消える顧客: ${c.toLocaleString('ja-JP')} 件`, `一緒に消える「移行後の変更」: ${e} 件`],
  rbNotLoaded: 'このバッチは切り戻し済みです。',
  rbConfirm: (b, e) => `バッチ「${b}」を切り戻します。移行後の変更 ${e} 件も消えます。続けますか？`,
  rbDone: (a, c) => `切り戻しました（活動 ${a} 件・顧客 ${c} 件を削除）。`,
  rbWrongName: 'バッチ名が違います。',
  someone: '（不明）',
  error: (msg) => `エラー: ${msg}`,
};
// -----------------------------------------------------------------------------------------

const cfg = window.APP_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (t) => t ? new Date(t).toLocaleString(T.locale, { dateStyle: 'short', timeStyle: 'short' }) : '';
const num = (v) => v == null ? '—' : Number(v).toLocaleString(T.locale);
let batches = [];
let current = null;   // 見ているバッチ
let editedSeen = 0;   // 画面に出した「移行後の変更」の件数（切り戻しのときに関数へ渡す）
let busy = false;

function status(msg, isError = false) { const s = $('status'); s.textContent = msg; s.className = isError ? 'error' : ''; }

// ---- ログイン ----
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) return status(T.error(error.message), true);
  start();
});
$('logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function start() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return;
  const { data: staff, error } = await sb.rpc('mig_staff_names');
  $('who').hidden = false; $('login').hidden = true;
  if (error || !staff.length) { $('who-text').textContent = user.email; status(T.notStaff, true); return; }
  const me = staff.find((s) => s.user_id === user.id);
  $('who-text').textContent = T.signedInAs(user.email, me ? me.display_name : T.someone);
  $('board').hidden = false;
  $('cmp-hint').textContent = T.cmpHint;
  $('edit-hint').textContent = T.editHint;
  await loadBatches();
}

// ---- 1. バッチ ----
async function loadBatches() {
  const { data, error } = await sb.from('import_batches').select('*').order('id', { ascending: false });
  if (error) return status(T.error(error.message), true);
  batches = data;
  if (!current || !batches.find((b) => b.id === current.id)) current = batches.find((b) => b.status === 'loaded') || batches[0] || null;
  else current = batches.find((b) => b.id === current.id);
  if (!batches.length) { $('batches').innerHTML = `<p class="muted">${T.noBatches}</p>`; return; }
  $('batches').innerHTML = `<table><thead><tr>${T.batchCols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
    batches.map((b) => `<tr class="${b.id === current.id ? 'current' : ''}">
      <td>${esc(b.name)}</td><td>${fmtTime(b.loaded_at)}</td>
      <td class="num">${num(b.loaded_customers)}</td><td class="num">${num(b.loaded_activities)}</td><td class="num">${num(b.rejected_activities)}</td>
      <td>${b.status === 'loaded' ? `<span class="badge">${T.loaded}</span>` : `<span class="badge muted-badge">${T.rolledBack(fmtTime(b.rolled_back_at))}</span>`}</td>
      <td><button class="secondary show" data-id="${b.id}">${T.show}</button></td></tr>`).join('')}</tbody></table>`;
  document.querySelectorAll('button.show').forEach((btn) => btn.addEventListener('click', () => {
    current = batches.find((b) => b.id === Number(btn.dataset.id)); loadBatches();
  }));
  await Promise.all([loadCompare(), loadEdited()]);
}

// ---- 2. 比べる ----
async function loadCompare() {
  const { data, error } = await sb.rpc('mig_compare', { p_batch: current.id });
  if (error) return status(T.error(error.message), true);
  $('cmp-hint').textContent = current.status === 'loaded' ? T.cmpHint : T.cmpRolledBack;
  $('compare').innerHTML = `<table><thead><tr>${T.cmpCols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
    data.map((r) => {
      const verdict = r.old_system == null ? `<td class="muted">${T.info}</td>`
        : current.status !== 'loaded' ? `<td class="muted">${T.rolledBackVerdict}</td>`
        : Number(r.old_system) === Number(r.new_db) ? `<td class="ok">${T.match}</td>` : `<td class="bad">${T.mismatch}</td>`;
      return `<tr><td>${esc(T.items[r.item] || r.item)}</td><td class="num">${num(r.old_system)}</td><td class="num">${num(r.new_db)}</td>${verdict}</tr>`;
    }).join('')}</tbody></table>`;
  const { data: rej, count, error: e2 } = await sb.from('import_rejects').select('source_id, reason', { count: 'exact' })
    .eq('batch_id', current.id).order('id').limit(5);
  if (e2) return status(T.error(e2.message), true);
  if (count) $('compare').insertAdjacentHTML('beforeend', `<h3>${T.rejTitle(count)}</h3><ul class="facts">${
    rej.map((r) => `<li><code>${esc(r.source_id)}</code> ${esc(r.reason)}</li>`).join('')}</ul>`);
}

// ---- 3. 移行後の変更 ----
async function fetchEdited() {
  const [c, a] = await Promise.all([
    sb.from('customers').select('id, company_name, owner, status, changed_at', { count: 'exact' })
      .eq('batch_id', current.id).not('changed_at', 'is', null).order('changed_at', { ascending: false }).limit(1000),
    sb.from('activities').select('id, customer_id, kind, subject, amount, changed_at', { count: 'exact' })
      .eq('batch_id', current.id).not('changed_at', 'is', null).order('changed_at', { ascending: false }).limit(1000),
  ]);
  if (c.error || a.error) throw (c.error || a.error);
  return { customers: c.data, activities: a.data, nc: c.count, na: a.count };
}
async function loadEdited() {
  let e;
  try { e = await fetchEdited(); } catch (err) { return status(T.error(err.message), true); }
  editedSeen = e.nc + e.na;
  $('edit-count').textContent = T.editCount(e.nc, e.na);
  const rows = [
    ...e.customers.map((r) => [T.customer, r.id, `${r.company_name} / ${r.owner ?? ''} / ${r.status}`, r.changed_at]),
    ...e.activities.map((r) => [T.activity, r.id, `${r.customer_id} / ${r.kind} / ${r.subject ?? ''} / ${r.amount ?? ''}`, r.changed_at]),
  ];
  $('edited').innerHTML = rows.length ? `<table><thead><tr>${T.editCols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr><td>${r[0]}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${fmtTime(r[3])}</td></tr>`).join('')}</tbody></table>`
    : `<p class="muted">${T.noEdits}</p>`;
  await loadRollbackFacts();
}

// ID を打ち直したら、前に読み込んだ顧客のフォームは閉じる（別の顧客を保存してしまわないように）
$('cust-id').addEventListener('input', () => { $('cust-form').hidden = true; delete $('cust-form').dataset.id; });
$('cust-load').addEventListener('click', async () => {
  const id = $('cust-id').value.trim();
  const { data, error } = await sb.from('customers').select('id, company_name, owner, status').eq('batch_id', current.id).eq('id', id).maybeSingle();
  if (error) return status(T.error(error.message), true);
  if (!data) { $('cust-form').hidden = true; return status(T.custNotFound(id), true); }
  $('cust-company').value = data.company_name; $('cust-owner').value = data.owner ?? ''; $('cust-status').value = data.status;
  $('cust-form').hidden = false; $('cust-form').dataset.id = data.id; status('');
});
$('cust-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('cust-form').dataset.id;
  if (!id || id !== $('cust-id').value.trim()) return status(T.custNotFound($('cust-id').value.trim()), true);
  const { data, error } = await sb.from('customers').update({ owner: $('cust-owner').value.trim() || null, status: $('cust-status').value })
    .eq('id', id).select('id, company_name');
  if (error) return status(T.error(error.message), true);
  if (!data.length) return status(T.custNotFound(id), true); // 0 行の更新は成功に見えるので、件数で確かめる
  status(T.custSaved(id, data[0].company_name));
  await loadEdited();
});

// CSV: 旧システムに入れ直すための一覧。= + - @ で始まるセルは表計算ソフトが式と見なさないよう ' を付ける
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
$('edit-csv').addEventListener('click', async () => {
  let e;
  try { e = await fetchEdited(); } catch (err) { return status(T.error(err.message), true); }
  const lines = ['table,id,customer_id,company_name,owner,status,kind,subject,amount,changed_at',
    ...e.customers.map((r) => ['customers', r.id, '', r.company_name, r.owner, r.status, '', '', '', r.changed_at].map(cell).join(',')),
    ...e.activities.map((r) => ['activities', r.id, r.customer_id, '', '', '', r.kind, r.subject, r.amount, r.changed_at].map(cell).join(','))];
  const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv' }); // 表計算ソフト向けに BOM 付き
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: T.csvName(current.name) });
  a.click(); URL.revokeObjectURL(a.href);
  status(T.csvDone(lines.length - 1));
});

// ---- 4. 切り戻し ----
async function loadRollbackFacts() {
  $('rb-hint').textContent = T.rbHint(current.name);
  if (current.status !== 'loaded') { $('rb-facts').innerHTML = `<li>${T.rbNotLoaded}</li>`; $('rb-go').disabled = true; return; }
  const [a, c] = await Promise.all([
    sb.from('activities').select('id', { count: 'exact', head: true }).eq('batch_id', current.id),
    sb.from('customers').select('id', { count: 'exact', head: true }).eq('batch_id', current.id)]);
  if (a.error || c.error) return status(T.error((a.error || c.error).message), true);
  $('rb-facts').innerHTML = T.rbFacts(a.count, c.count, editedSeen).map((f) => `<li>${esc(f)}</li>`).join('');
  $('rb-go').disabled = busy;
}
$('rb-go').addEventListener('click', async () => {
  if (busy) return;
  if ($('rb-name').value.trim() !== current.name) return status(T.rbWrongName, true);
  if (!confirm(T.rbConfirm(current.name, editedSeen))) return;
  busy = true; $('rb-go').disabled = true;
  try {
    const { data, error } = await sb.rpc('mig_rollback', { p_batch: current.id, p_confirm_name: $('rb-name').value.trim(), p_expected_edited: editedSeen });
    if (error) return status(T.error(error.message), true);
    status(T.rbDone(data[0].deleted_activities, data[0].deleted_customers));
    $('rb-name').value = '';
  } finally { busy = false; await loadBatches(); }
});

sb.auth.getSession().then(({ data }) => { if (data.session) start(); });
