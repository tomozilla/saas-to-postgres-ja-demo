-- 取り込んだあと: ファイルにある活動は、どれも「取り込んだ」か「取り込まなかった」のどちらかに入っている。
select b.id, b.name, b.loaded_customers, b.loaded_activities, b.rejected_activities,
       (b.source->'files'->1->>'records')::int as in_file,
       b.loaded_activities + b.rejected_activities = (b.source->'files'->1->>'records')::int as all_accounted_for
from public.import_batches b;
