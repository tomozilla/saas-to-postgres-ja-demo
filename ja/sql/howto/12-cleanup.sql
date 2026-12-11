-- 移行が終わったら、取り込み専用ロールと仮置きのスキーマを消す。
-- ここでは postgres ロールで "drop owned by mig_import" を実行すると断られる（"permission denied to drop objects"）ので、
-- 権限を1つずつ取り消してから、ロールを消す。
revoke all on function public.mig_load(text, jsonb) from mig_import;
revoke usage on schema public from mig_import;
drop schema if exists mig_staging cascade;
drop role if exists mig_import;
select count(*) as import_role_left from pg_roles where rolname = 'mig_import';
