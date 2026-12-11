-- How much room the import takes: staging copy, typed tables, and the whole database.
select n.nspname || '.' || c.relname as table_name,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total_size
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname in ('public', 'mig_staging')
  and pg_total_relation_size(c.oid) > 1024 * 1024
union all
select 'whole database', pg_size_pretty(pg_database_size(current_database()))
order by 1;
