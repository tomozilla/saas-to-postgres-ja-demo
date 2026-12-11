-- 取り込み専用のログインロール: ステージングのテーブルへの投入・空にすることと、mig_load() の呼び出しだけができ、
-- ほかは何もできない。パスワードは自分で決めた長いランダムな値にする（git には入れない）。
-- 接続はセッションプーラーで: ユーザーは "mig_import.<PROJECT_REF>"、ポートは 5432。
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'mig_import') then
    create role mig_import login password '<CHOOSE_A_LONG_RANDOM_PASSWORD>';
  end if;
end $$;
grant usage on schema mig_staging to mig_import;
grant select, insert, truncate on mig_staging.raw_customers, mig_staging.raw_activities to mig_import;
grant execute on function public.mig_load(text, jsonb) to mig_import;
grant usage on schema public to mig_import;
