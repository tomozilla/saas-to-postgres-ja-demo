-- 切り替えが落ち着いたら: ステージングのコピーを空にし、ダッシュボードの CSV インポートで作った
-- 試しのテーブルを消す。書き出したファイルそのものは、安全な場所に取っておく。
truncate mig_staging.raw_activities, mig_staging.raw_customers;
drop table if exists public.crm_activities_trial, public.crm_customers_trial;
