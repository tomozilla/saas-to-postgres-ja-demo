-- Remove the import role and the staging schema when the move is done.
-- "drop owned by mig_import" is refused for the postgres role here ("permission denied to drop objects"),
-- so take the grants back one by one, then drop the role.
revoke all on function public.mig_load(text, jsonb) from mig_import;
revoke usage on schema public from mig_import;
drop schema if exists mig_staging cascade;
drop role if exists mig_import;
select count(*) as import_role_left from pg_roles where rolname = 'mig_import';
