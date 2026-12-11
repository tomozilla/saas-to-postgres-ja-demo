// Cutover board: puts the numbers counted from the old system's (SaaS) export next to the numbers in the
// new database, lists the rows edited in the new database after the move (as a table and a CSV), and rolls a batch back.
// Before: run sql/01-schema.sql -> 02-import-role.sql -> 03-demo-users.sql, and load a batch with psql.

// ---- UI texts (the Japanese app in ja/app/ differs only in this block and the comments) ----
const T = {
  locale: 'en-US',
  signedInAs: (email, name) => `${email} (${name})`,
  notStaff: 'This account is not staff. The tables look empty and every action is refused.',
  batchCols: ['Batch', 'Loaded at', 'Customers', 'Activities', 'Activities not loaded', 'Status', ''],
  loaded: 'Loaded', rolledBack: (d) => `Rolled back ${d}`,
  show: 'Show', noBatches: 'Nothing has been loaded yet.',
  cmpHint: '"Old system" is what the export files say when they are read as CSV (manifest.json). Activities whose customer is missing are not loaded; they are kept, whole, as "rows not loaded".',
  rejTitle: (n) => `Rows not loaded (${n}, first 5)`,
  cmpCols: ['Check', 'Old system', 'New database', ''],
  items: {
    'customers: rows': 'Customers',
    'activities: rows (loaded + rejected)': 'Activities (loaded + not loaded)',
    'activities: sum of amount (loaded + rejected)': 'Sum of amount (loaded + not loaded)',
    'activities: rejected (customer missing)': 'Activities not loaded (no customer)',
    'activities: amount in rejected rows': 'Amount in the rows not loaded',
  },
  match: 'match', mismatch: 'MISMATCH', info: 'info',
  cmpRolledBack: 'This batch was rolled back. The new database shows 0 because its rows were deleted.',
  rolledBackVerdict: 'rolled back',
  editHint: 'A rollback deletes these edits too. Export them as CSV first and put them back into the old system.',
  custNotFound: (id) => `Customer ${id} is not in this batch.`,
  custSaved: (id, name) => `Saved customer ${id} (${name}). It is recorded as an edit made in the new database only.`,
  editCount: (c, a) => `${c} customers, ${a} activities`,
  editCols: ['Type', 'ID', 'Content', 'Edited at'],
  customer: 'Customer', activity: 'Activity',
  noEdits: 'No rows were edited after the move.',
  csvName: (b) => `edited-since-${b}.csv`,
  csvDone: (n) => `Exported ${n} rows as CSV.`,
  rbHint: (b) => `Deletes every row of batch "${b}" and marks it as rolled back. Use it to go back to the old system. This cannot be undone.`,
  rbFacts: (a, c, e) => [`Activities deleted: ${a.toLocaleString('en-US')}`, `Customers deleted: ${c.toLocaleString('en-US')}`, `Edits made after the move that go with them: ${e}`],
  rbNotLoaded: 'This batch was already rolled back.',
  rbConfirm: (b, e) => `Roll back batch "${b}"? The ${e} edits made after the move are deleted too.`,
  rbDone: (a, c) => `Rolled back (${a} activities and ${c} customers deleted).`,
  rbWrongName: 'The batch name does not match.',
  someone: '(unknown)',
  error: (msg) => `Error: ${msg}`,
};
// -----------------------------------------------------------------------------------------

const cfg = window.APP_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (t) => t ? new Date(t).toLocaleString(T.locale, { dateStyle: 'short', timeStyle: 'short' }) : '';
const num = (v) => v == null ? '—' : Number(v).toLocaleString(T.locale);
let batches = [];
let current = null;   // the batch on screen
let editedSeen = 0;   // edits shown on screen (sent to the rollback function)
let busy = false;

function status(msg, isError = false) { const s = $('status'); s.textContent = msg; s.className = isError ? 'error' : ''; }

// ---- Sign-in ----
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

// ---- 1. Batches ----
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

// ---- 2. Compare ----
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

// ---- 3. Edits after the move ----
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

// Typing another ID closes the form of the customer loaded before (so the wrong customer is not saved)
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
  if (!data.length) return status(T.custNotFound(id), true); // an update of 0 rows looks like success: check the count
  status(T.custSaved(id, data[0].company_name));
  await loadEdited();
});

// CSV: the list to put back into the old system. Cells starting with = + - @ get a ' so spreadsheets do not run them as formulas
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
$('edit-csv').addEventListener('click', async () => {
  let e;
  try { e = await fetchEdited(); } catch (err) { return status(T.error(err.message), true); }
  const lines = ['table,id,customer_id,company_name,owner,status,kind,subject,amount,changed_at',
    ...e.customers.map((r) => ['customers', r.id, '', r.company_name, r.owner, r.status, '', '', '', r.changed_at].map(cell).join(',')),
    ...e.activities.map((r) => ['activities', r.id, r.customer_id, '', '', '', r.kind, r.subject, r.amount, r.changed_at].map(cell).join(','))];
  const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv' }); // with a BOM for spreadsheet apps
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: T.csvName(current.name) });
  a.click(); URL.revokeObjectURL(a.href);
  status(T.csvDone(lines.length - 1));
});

// ---- 4. Rollback ----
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
