-- A login role only for the import: it can fill and empty the staging tables and call mig_load(),
-- nothing else. Put in your own long random password (and keep it out of git).
-- Connect with the session pooler: user "mig_import.<PROJECT_REF>", port 5432.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'mig_import') then
    create role mig_import login password '<CHOOSE_A_LONG_RANDOM_PASSWORD>';
  end if;
end $$;
grant usage on schema mig_staging to mig_import;
grant select, insert, truncate on mig_staging.raw_customers, mig_staging.raw_activities to mig_import;
grant execute on function public.mig_load(text, jsonb) to mig_import;
grant usage on schema public to mig_import;
