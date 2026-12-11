-- 書き出しの "2022/04/14 03:48" は日本時間。timestamptz で保存すると、UTC では前日の 18:48 になる。
select r.id, r.occurred_at as in_file_jst, a.occurred_at as stored_utc,
       a.occurred_at at time zone 'Asia/Tokyo' as shown_in_tokyo
from mig_staging.raw_activities r join public.activities a using (id)
where r.id = 'A0000100';
