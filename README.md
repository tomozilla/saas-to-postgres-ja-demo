# saas-to-postgres-ja-demo

English | [日本語](README.ja.md)

A small learning demo for **moving a big CSV export from a SaaS (a fake CRM: 5,000 customers, 400,000 activities, 114 MB) into a Supabase (Postgres) database so that you can prove it all arrived and go back if you need to**: count the export the way a CSV parser does (`wc -l` is not the record count), try the dashboard CSV import on the small file, copy the big one with psql `\copy` into an all-text staging schema as a dedicated import role, check the staging tables against the numbers counted from the files, load them into typed tables in one transaction as a named **batch**, keep the rows that could not be loaded, and roll a batch back. Plus a tiny **"cutover board"** web app: batches, old system vs new database, rows edited in the new database after the move (with CSV export), and a rollback that refuses if the edit count changed since you looked.

> **A personal learning project.** Not an official tool of any company. Plan conditions and prices change; everything here was checked on 2026-12-11.

This is the code for two Japanese articles on Qiita: a how-to (count, copy, check, load, roll back) and a web-app article about the cutover board.

Page/UI texts and code comments are English. Japanese copies (Japanese comments and UI) are in [`ja/`](ja/). All sample data is fictional (Japanese company names marked 架空 = fictional, emails `@example.com`).

## Files

| File | What it is |
|---|---|
| `scripts/01-make-sample-export.mjs` | Writes a fake CRM export to `export/`: `customers.csv` (5,000) and `activities.csv` (400,000, 114 MB). UTF-8 with BOM, CRLF, dates as `YYYY/MM/DD HH:MM` in Japan time without a zone, notes with line breaks / commas / quotes, 25 activities whose customer is not in the export. Seeded (same files every run) |
| `scripts/02-count-export.mjs` | Reads the files as CSV (RFC 4180) and writes `export/manifest.json`: records, distinct ids, physical lines, BOM, sum of amount, latest `updated_at`, SHA-256 |
| `sql/01-schema.sql` | Schema (safe to re-run): `mig_staging` (all text), `mig_private.staff`, `public.import_batches`, `public.import_rejects`, typed `public.customers` / `public.activities` with `batch_id` and `changed_at`, RLS (staff read/update), column-level update grants, the trigger that sets `changed_at`, and the functions `mig_load()`, `mig_compare()`, `mig_rollback()`, `mig_staff_names()` |
| `sql/02-import-role.sql` | The login role `mig_import` (put in your own password): fill/empty staging and call `mig_load()`, nothing else |
| `sql/03-demo-users.sql` | Makes `demo-mig-staff@example.com` staff (create the users in the dashboard first) |
| `sql/howto/03-copy-into-staging.psql` | psql: truncate staging, `\copy` both files, count |
| `sql/howto/04-check-staging.psql` | psql: staging vs `manifest.json` (7 checks) and 4 problems the file count cannot see (orphans, bad dates, bad amounts, bad status) |
| `sql/howto/05-load.psql` | psql: `mig_load()` with the manifest as batch `crm-2026-12-11` (or `-v batch=<name>`) |
| `sql/howto/06-after-load.sql` | Loaded + rejected = rows in the file, per batch |
| `sql/howto/07-time-check.sql` | One row: the Japan-time text in the file vs what was stored |
| `sql/howto/08-rollback-batch.sql` | Rollback rehearsal in the SQL editor (by batch name) |
| `sql/howto/09-import-role-limits.psql` | psql as `mig_import`: five things it must not do (all fail) |
| `sql/howto/10-sizes.sql` | Size of the staging/typed tables and the database |
| `sql/howto/11-free-staging.sql` | Empty staging, drop the dashboard trial tables |
| `sql/howto/12-cleanup.sql` | Remove the import role and the staging schema |
| `app/index.html`, `app/app.js`, `app/style.css` | The cutover board (plain HTML/JS, supabase-js 2.120.0 from a CDN) |
| `app/config.example.js` | Copy to `config.js` (git-ignored) and put in your project URL and **publishable** key |
| `ja/` | The same files with Japanese comments and UI |

## Prerequisites

- A Supabase project. I ran everything on a Pro project (Micro compute); at this size nothing goes past what Pro includes (see Cost). It should also work on the Free plan (500 MB database), but I did not try it there: the staging copy and the typed tables add up quickly.
- Node.js 18+ (the two scripts use only built-in modules; no `npm install`).
- psql (I used 16). The connection goes through the **Session pooler** (Connect -> Session pooler in the dashboard): user `mig_import.<PROJECT_REF>`, port 5432. The direct connection is IPv6 only unless you add the IPv4 add-on.
- For the app: two demo users created in **Authentication -> Users -> Add user -> Create new user** ("Auto confirm user" on): `demo-mig-staff@example.com` and `demo-mig-viewer@example.com`. Keep the passwords to yourself.

## Steps (how-to)

1. `node scripts/01-make-sample-export.mjs` then `node scripts/02-count-export.mjs`. Compare `records` (400,000) with `wc -l export/activities.csv` (408,001): notes with line breaks make more lines than records.
2. Optional: try **Table Editor -> New table -> Import data from CSV** with `export/customers.csv`. Every column becomes `text`. The docs give 100 MB as the limit for this route; in my run the 114 MB file was accepted but took about 25 minutes.
3. Run `sql/01-schema.sql` in the SQL editor (it asks to confirm tables without RLS: the staging schema is not exposed by the Data API), then `sql/02-import-role.sql` with your own password.
4. From the repo folder (it reads `export/`):
   ```bash
   export PGPASSWORD='<the mig_import password>'   # or let psql ask
   CONN="postgresql://mig_import.<PROJECT_REF>@<POOLER_HOST>:5432/postgres?sslmode=require"
   psql "$CONN" -f sql/howto/03-copy-into-staging.psql
   psql "$CONN" -f sql/howto/04-check-staging.psql
   psql "$CONN" -f sql/howto/05-load.psql
   ```
   Every line of the first table in step 04 should say `t`. `mig_load()` refuses to run if the staging counts differ from the manifest.
5. SQL editor: `06-after-load.sql` (`all_accounted_for = true`), `07-time-check.sql` (03:48 in the file is 03:48 in Tokyo).
6. Rehearse the way back: `08-rollback-batch.sql`, then load again with another name: `psql "$CONN" -v batch=crm-2026-12-11-b -f sql/howto/05-load.psql`.
7. `psql "$CONN" -f sql/howto/09-import-role-limits.psql`: five `permission denied` errors.
8. `10-sizes.sql`, then `11-free-staging.sql` once the move is settled; look at **Project Settings -> Compute and Disk** for the disk (database + WAL + system).

## The app (`app/`)

1. Do steps 1-4 above, create the two demo users, run `sql/03-demo-users.sql`.
2. `cp app/config.example.js app/config.js`, fill in the URL and the publishable key.
3. `cd app && python3 -m http.server 8731 --bind 127.0.0.1`, open `http://127.0.0.1:8731/` and sign in as the staff demo user.

What it does: lists the batches; compares the manifest numbers with the new database (customers, activities loaded + not loaded, sum of amount loaded + not loaded) and lists the rows not loaded with the reason; loads one customer by id and saves owner/status (recorded in `changed_at` by a trigger); lists every row edited after the move and exports them as CSV (BOM, formula-safe cells); rolls the shown batch back after you type its name, sending the edit count you saw (the function refuses if it changed). A user who is not staff sees their email, a sign-out button and a message, and nothing else.

Verified on 2026-12-11 on a Pro project from a clean copy: compare all "match" after the fix for rejected rows; edits listed and exported; a rollback refused after a second tab edited one more customer ("5 now, 4 when you looked"), then done (399,975 activities + 5,000 customers in about 3 s); wrong batch name refused; the non-staff view and, through the API, 0 rows / `staff only` for the same user; a staff user can no longer change `batch_id` or `changed_at` through the API (`permission denied`). Then the whole how-to was re-run from an empty schema (teardown, schema, role, copy 16.5 s, checks 7/7, load 21.4 s, limits 5/5, rollback rehearsal, sizes, free staging).

## Cost

Prices from the Supabase pricing page and docs on 2026-12-11; check them again before you rely on them.

| Item | Included in Pro ($25/month and up) | Over that (Pro) | Free plan |
|---|---|---|---|
| Database disk | 8 GB | $0.125 / GB-month, billed on the **provisioned** size | 500 MB database size quota, fixed 2 GB disk (read-only at 95 % disk use) |
| Egress (downloads) | 250 GB uncached + 250 GB cached | $0.09 / GB uncached | 5 GB + 5 GB |
| Compute | Micro is covered by the plan's compute credit | Micro $0.01344 / hour | Nano |

- Measured in my run: the database peaked at about 390 MB (staging 131 MB + trial table 130 MB + typed tables), and was 50 MB after `11-free-staging.sql`. The disk panel showed **1.37 GB used of 2 GB, mostly WAL (about 0.9 GB)** after three loads and rollbacks. This project had `min_wal_size` 1 GB and `max_wal_size` 4 GB. All inside what Pro includes: no extra charge.
- The upload direction (`\copy` from your machine) is not listed as billed on the pricing page I read; only egress is. I did not check an invoice line for it.
- The disk grows by itself at 90 % use and does not shrink. Plan the free space for data + staging + WAL (1 to 4 GB with these settings), not data only.
- The app makes eight data API calls when it opens, no polling. A rollback is one function call that deletes the whole batch.
- Free plan and read-only mode: the docs page "Understanding Database and Disk Size" as I read it on 2026-12-11 says read-only mode comes from disk usage (95 % of the fixed 2 GB disk), not from the 500 MB quota. The docs search still returned an older wording of the same page (read-only above 500 MB of database size). I did not test either on a Free project.
- PITR (point-in-time recovery) is a paid add-on; this demo does not need it, because the way back is by batch.

## Security notes

- The app uses the **publishable key** and a signed-in demo user. Who can read, edit or roll back is decided only by the RLS policies, the column-level grants and the checks inside the functions in `01-schema.sql`. Never put a `service_role` / secret key in `config.js`.
- `mig_load()`, `mig_compare()` and `mig_rollback()` are `SECURITY DEFINER`. `mig_load()` can only be called by `mig_import`; the other two refuse non-staff.
- `authenticated` cannot update `batch_id` or `changed_at` (column-level grants): otherwise a staff user could move a row out of a batch and a rollback would leave it behind.
- The rollback is a single delete of the whole batch from the browser. The default statement timeout for `authenticated` was 8 s in my project; my 400,000-row rollback took 3-6 s. For bigger data, roll back with psql as a role without that timeout.
- `mig_import` has a password: keep it out of git and drop the role (`12-cleanup.sql`) when the move is done.
- The demo users' passwords are yours; do not reuse real ones.

## Not verified

- Real SaaS exports (Salesforce, HubSpot, ...): their formats, encodings and time zones.
- More than 400,000 rows; the dashboard import beyond 114 MB; the Free plan.
- The direct (IPv6) connection; PITR as the way back.
- The app on phones, with three or more people at once, and fast double clicks (the button is disabled while busy, not hammered).
- Why the first connection right after re-creating the role failed with `password authentication failed` (the next one worked).

## Cleanup

1. `sql/howto/11-free-staging.sql`, then `sql/howto/12-cleanup.sql` (revokes the grants and drops `mig_import`; `drop owned by` is refused for the `postgres` role).
2. Drop the demo tables and functions if you do not keep them: `drop table public.activities, public.customers, public.import_rejects, public.import_batches cascade; drop schema mig_private cascade;` and the four `mig_*` functions.
3. Delete the demo users in Authentication -> Users, and the `export/` folder.

## License

MIT (see [LICENSE](LICENSE)).
