-- After the switch-over is settled: empty the staging copy and drop the trial tables
-- that the dashboard CSV import created. Keep the export files themselves somewhere safe.
truncate mig_staging.raw_activities, mig_staging.raw_customers;
drop table if exists public.crm_activities_trial, public.crm_customers_trial;
