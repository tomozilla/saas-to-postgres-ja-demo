-- After the load: every activity in the file is either loaded or rejected.
select b.id, b.name, b.loaded_customers, b.loaded_activities, b.rejected_activities,
       (b.source->'files'->1->>'records')::int as in_file,
       b.loaded_activities + b.rejected_activities = (b.source->'files'->1->>'records')::int as all_accounted_for
from public.import_batches b;
