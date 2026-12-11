-- The export's "2022/04/14 03:48" is Japan time; stored as timestamptz it is 18:48 UTC the day before.
select r.id, r.occurred_at as in_file_jst, a.occurred_at as stored_utc,
       a.occurred_at at time zone 'Asia/Tokyo' as shown_in_tokyo
from mig_staging.raw_activities r join public.activities a using (id)
where r.id = 'A0000100';
