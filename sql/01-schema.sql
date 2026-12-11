-- SaaS-to-Postgres demo: a CRM export (customers + activities) is copied into a staging schema
-- as plain text, checked, and loaded into typed tables in one transaction with a batch id,
-- so the batch can be checked against the old system and rolled back.
-- Run once in the SQL editor (safe to re-run). Then 02-import-role.sql and 03-demo-users.sql.

-- 1) Staging: everything as text, exactly as in the file. Not exposed by the Data API.
create schema if not exists mig_staging;
create table if not exists mig_staging.raw_customers (
  id text, company_name text, contact_name text, email text, phone text,
  owner text, status text, created_at text, updated_at text
);
create table if not exists mig_staging.raw_activities (
  id text, customer_id text, kind text, subject text, note text,
  amount text, occurred_at text, updated_at text
);

-- 2) Who is staff (may see the cutover board and roll back). Not exposed by the Data API.
create schema if not exists mig_private;
grant usage on schema mig_private to authenticated;
create table if not exists mig_private.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null
);
alter table mig_private.staff enable row level security;
create or replace function mig_private.is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from mig_private.staff where user_id = (select auth.uid())) $$;
grant execute on function mig_private.is_staff() to authenticated;

-- 3) One row per import. source = the numbers of the old system (manifest.json).
create table if not exists public.import_batches (
  id bigint generated always as identity primary key,
  name text not null unique,
  source jsonb not null,
  loaded_at timestamptz not null default now(),
  loaded_customers integer not null,
  loaded_activities integer not null,
  rejected_activities integer not null,
  status text not null default 'loaded' check (status in ('loaded', 'rolled_back')),
  rolled_back_at timestamptz,
  rolled_back_by uuid
);
alter table public.import_batches enable row level security;
drop policy if exists "batches: staff read" on public.import_batches;
create policy "batches: staff read" on public.import_batches
  for select to authenticated using ((select mig_private.is_staff()));

-- 3b) Rows that could not be loaded stay here, whole, so nobody loses them silently
--     (for example activities whose customer was deleted in the old system).
create table if not exists public.import_rejects (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.import_batches (id),
  source_table text not null,
  source_id text not null,
  reason text not null,
  raw jsonb not null
);
alter table public.import_rejects enable row level security;
drop policy if exists "rejects: staff read" on public.import_rejects;
create policy "rejects: staff read" on public.import_rejects
  for select to authenticated using ((select mig_private.is_staff()));

-- 4) The typed tables the new screens use. changed_at is set when someone edits a row in the
--    new database: those edits are what a rollback would lose.
create table if not exists public.customers (
  id text primary key,
  company_name text not null,
  contact_name text,
  email text,
  phone text,
  owner text,
  status text not null check (status in ('active', 'inactive')),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  batch_id bigint not null references public.import_batches (id),
  changed_at timestamptz
);
create table if not exists public.activities (
  id text primary key,
  customer_id text not null references public.customers (id),
  kind text not null,
  subject text,
  note text,
  amount bigint,
  occurred_at timestamptz not null,
  updated_at timestamptz not null,
  batch_id bigint not null references public.import_batches (id),
  changed_at timestamptz
);
create index if not exists activities_customer_idx on public.activities (customer_id);
create index if not exists activities_batch_idx on public.activities (batch_id);
create index if not exists customers_batch_idx on public.customers (batch_id);

alter table public.customers enable row level security;
alter table public.activities enable row level security;
drop policy if exists "customers: staff read" on public.customers;
create policy "customers: staff read" on public.customers for select to authenticated using ((select mig_private.is_staff()));
drop policy if exists "customers: staff edit" on public.customers;
create policy "customers: staff edit" on public.customers for update to authenticated
  using ((select mig_private.is_staff())) with check ((select mig_private.is_staff()));
drop policy if exists "activities: staff read" on public.activities;
create policy "activities: staff read" on public.activities for select to authenticated using ((select mig_private.is_staff()));
drop policy if exists "activities: staff edit" on public.activities;
create policy "activities: staff edit" on public.activities for update to authenticated
  using ((select mig_private.is_staff())) with check ((select mig_private.is_staff()));

-- Signed-in staff may change business fields only. Without this, an API call could move a row
-- into another batch (batch_id) and a rollback would silently leave it behind.
revoke update on public.customers, public.activities from anon, authenticated;
grant update (contact_name, email, phone, owner, status) on public.customers to authenticated;
grant update (kind, subject, note, amount) on public.activities to authenticated;

create or replace function mig_private.mark_changed()
returns trigger language plpgsql set search_path = ''
as $$ begin new.changed_at := now(); return new; end $$;
drop trigger if exists customers_changed on public.customers;
create trigger customers_changed before update on public.customers for each row execute function mig_private.mark_changed();
drop trigger if exists activities_changed on public.activities;
create trigger activities_changed before update on public.activities for each row execute function mig_private.mark_changed();

-- 5) Dates in the export look like "2025/04/01 13:05" and are Japan time.
create or replace function mig_private.jst(t text)
returns timestamptz language sql stable set search_path = ''
as $$ select case when coalesce(t, '') = '' then null else (replace(t, '/', '-') || ':00+09')::timestamptz end $$;

-- 6) Load the staged rows into the typed tables in ONE transaction (a function call is one).
--    Activities whose customer does not exist are not loaded; they go to import_rejects.
--    Only the import role may call it.
create or replace function public.mig_load(p_name text, p_source jsonb)
returns table (batch_id bigint, customers integer, activities integer, rejected integer)
language plpgsql security definer set search_path = ''
as $$
declare b bigint; nc integer; na integer; nr integer; sc bigint; sa bigint;
begin
  -- Refuse to load unless the staging tables hold exactly what the manifest says (an empty or half copy
  -- would otherwise become a batch with too few rows).
  select count(*) into sc from mig_staging.raw_customers;
  select count(*) into sa from mig_staging.raw_activities;
  if sc is distinct from (p_source->'files'->0->>'records')::bigint or sa is distinct from (p_source->'files'->1->>'records')::bigint then
    raise exception 'staging does not match the manifest (customers % of %, activities % of %): copy and check again',
      sc, p_source->'files'->0->>'records', sa, p_source->'files'->1->>'records';
  end if;
  insert into public.import_batches (name, source, loaded_customers, loaded_activities, rejected_activities)
  values (p_name, p_source, 0, 0, 0) returning id into b;

  insert into public.customers (id, company_name, contact_name, email, phone, owner, status, created_at, updated_at, batch_id)
  select id, company_name, nullif(contact_name, ''), nullif(email, ''), nullif(phone, ''), nullif(owner, ''), status,
         mig_private.jst(created_at), mig_private.jst(updated_at), b
  from mig_staging.raw_customers;
  get diagnostics nc = row_count;

  insert into public.activities (id, customer_id, kind, subject, note, amount, occurred_at, updated_at, batch_id)
  select a.id, a.customer_id, a.kind, nullif(a.subject, ''), nullif(a.note, ''), nullif(a.amount, '')::bigint,
         mig_private.jst(a.occurred_at), mig_private.jst(a.updated_at), b
  from mig_staging.raw_activities a
  where exists (select 1 from public.customers c where c.id = a.customer_id);
  get diagnostics na = row_count;

  insert into public.import_rejects (batch_id, source_table, source_id, reason, raw)
  select b, 'activities', a.id, 'customer ' || a.customer_id || ' not in the export', to_jsonb(a)
  from mig_staging.raw_activities a
  where not exists (select 1 from public.customers c where c.id = a.customer_id);
  get diagnostics nr = row_count;

  update public.import_batches set loaded_customers = nc, loaded_activities = na, rejected_activities = nr where id = b;
  return query select b, nc, na, nr;
end $$;
revoke all on function public.mig_load(text, jsonb) from public, anon, authenticated;

-- 7) Cutover board: old system vs new database, per table. Staff only.
create or replace function public.mig_compare(p_batch bigint)
returns table (item text, old_system numeric, new_db numeric)
language plpgsql stable security definer set search_path = ''
as $$
declare s jsonb;
begin
  if not mig_private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select source into s from public.import_batches where id = p_batch;
  if s is null then raise exception 'batch % not found', p_batch; end if;
  return query
  select 'customers: rows', (s->'files'->0->>'records')::numeric, (select count(*) from public.customers where batch_id = p_batch)::numeric
  union all
  select 'activities: rows (loaded + rejected)', (s->'files'->1->>'records')::numeric,
         ((select count(*) from public.activities where batch_id = p_batch)
          + (select count(*) from public.import_rejects where batch_id = p_batch))::numeric
  union all
  select 'activities: sum of amount (loaded + rejected)', (s->'files'->1->>'sum_amount')::numeric,
         ((select coalesce(sum(amount), 0) from public.activities where batch_id = p_batch)
          + (select coalesce(sum(nullif(raw->>'amount', '')::bigint), 0) from public.import_rejects where batch_id = p_batch))::numeric
  union all
  select 'activities: rejected (customer missing)', null, (select count(*) from public.import_rejects where batch_id = p_batch)::numeric
  union all
  select 'activities: amount in rejected rows', null,
         (select coalesce(sum(nullif(raw->>'amount', '')::bigint), 0) from public.import_rejects where batch_id = p_batch)::numeric;
end $$;
revoke all on function public.mig_compare(bigint) from public, anon;
grant execute on function public.mig_compare(bigint) to authenticated;

-- 8) Roll a batch back: delete its rows (activities first), mark the batch.
--    The caller must type the batch name, and must say how many edited rows it expects to lose:
--    if more rows were edited in the meantime, the rollback is refused.
create or replace function public.mig_rollback(p_batch bigint, p_confirm_name text, p_expected_edited integer)
returns table (deleted_activities integer, deleted_customers integer)
language plpgsql security definer set search_path = ''
as $$
declare n text; st text; edited integer; da integer; dc integer;
begin
  if not mig_private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  select name, status into n, st from public.import_batches where id = p_batch for update;
  if n is null then raise exception 'batch % not found', p_batch; end if;
  if st <> 'loaded' then raise exception 'batch % is already %', n, st; end if;
  if p_confirm_name is distinct from n then raise exception 'type the batch name to confirm (expected %)', n; end if;
  select (select count(*) from public.customers where batch_id = p_batch and changed_at is not null)
       + (select count(*) from public.activities where batch_id = p_batch and changed_at is not null) into edited;
  if edited <> p_expected_edited then
    raise exception 'rows edited in the new database changed: % now, % when you looked. Reload and check again.', edited, p_expected_edited;
  end if;
  delete from public.activities where batch_id = p_batch; get diagnostics da = row_count;
  delete from public.customers where batch_id = p_batch;  get diagnostics dc = row_count;
  delete from public.import_rejects where batch_id = p_batch;
  update public.import_batches set status = 'rolled_back', rolled_back_at = now(), rolled_back_by = (select auth.uid()) where id = p_batch;
  return query select da, dc;
end $$;
revoke all on function public.mig_rollback(bigint, text, integer) from public, anon;
grant execute on function public.mig_rollback(bigint, text, integer) to authenticated;

-- 9) Staff names for the board (the staff table itself is not readable).
create or replace function public.mig_staff_names()
returns table (user_id uuid, display_name text)
language sql stable security definer set search_path = ''
as $$ select user_id, display_name from mig_private.staff where mig_private.is_staff() $$;
revoke all on function public.mig_staff_names() from public, anon;
grant execute on function public.mig_staff_names() to authenticated;
