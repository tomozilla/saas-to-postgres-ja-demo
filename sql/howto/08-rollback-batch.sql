-- Rollback rehearsal in the SQL editor: remove one batch completely (activities first,
-- because they point at customers), mark it, and show what is left.
-- In the app, the staff-only function mig_rollback() does the same with extra checks.
delete from public.activities where batch_id = (select id from public.import_batches where name = 'crm-2026-12-11');
delete from public.customers where batch_id = (select id from public.import_batches where name = 'crm-2026-12-11');
delete from public.import_rejects where batch_id = (select id from public.import_batches where name = 'crm-2026-12-11');
update public.import_batches set status = 'rolled_back', rolled_back_at = now() where name = 'crm-2026-12-11';
select b.name, b.status, b.rolled_back_at,
       (select count(*) from public.activities where batch_id = b.id) as activities_left,
       (select count(*) from public.customers where batch_id = b.id) as customers_left
from public.import_batches b where b.name = 'crm-2026-12-11';
