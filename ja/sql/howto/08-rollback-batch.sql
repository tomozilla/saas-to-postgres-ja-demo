-- SQL エディタでの切り戻しの予行演習: バッチを 1 つ丸ごと消し（activities が先。
-- activities は customers を指しているため）、印を付けて、残りを表示する。
-- アプリでは、スタッフ専用の関数 mig_rollback() が、チェックを足したうえで同じことをする。
delete from public.activities where batch_id = (select id from public.import_batches where name = 'crm-2026-12-11');
delete from public.customers where batch_id = (select id from public.import_batches where name = 'crm-2026-12-11');
delete from public.import_rejects where batch_id = (select id from public.import_batches where name = 'crm-2026-12-11');
update public.import_batches set status = 'rolled_back', rolled_back_at = now() where name = 'crm-2026-12-11';
select b.name, b.status, b.rolled_back_at,
       (select count(*) from public.activities where batch_id = b.id) as activities_left,
       (select count(*) from public.customers where batch_id = b.id) as customers_left
from public.import_batches b where b.name = 'crm-2026-12-11';
