# saas-to-postgres-ja-demo

[English](README.md) | 日本語

**SaaS（架空の顧客管理：顧客5,000件・活動40万件・114 MB）から書き出した大きなCSVを、Supabase（Postgres）のデータベースへ移し、「全部入った」と示せて、必要なら戻せるようにする**学習用のデモです。CSVのきまりどおりに数える（`wc -l` は件数ではない）、小さいファイルでダッシュボードのCSV取り込みを試す、大きいファイルは取り込み専用ロールで psql の `\copy` を使って全部 text の仮置きスキーマへ入れる、ファイル側で数えた数字と照合する、名前つきの**バッチ**として1つのトランザクションで型つきの表へ移す、入れられなかった行を残す、バッチ単位で切り戻す、までを含みます。あわせて小さな **「移行チェックボード」** Webアプリもあります（バッチ一覧、旧システムと新しいデータベースの比較、移行後に直した行の一覧とCSV書き出し、見たときから直した件数が変わっていれば断る切り戻し）。

> **個人の学習記録です（非公式）。** どの会社の公式ツールでもありません。プランの条件や料金は変わります。内容はすべて 2026-12-11 に確かめたものです。

Qiitaの日本語記事2本（手順編：数える・コピー・照合・取り込み・切り戻し／アプリ編：移行チェックボード）のコードです。

ルートのファイルは画面の文言・コードのコメントとも英語です。日本語のコメント・画面の版は [`ja/`](ja/) にあります。サンプルデータはすべて架空です（会社名に「（架空）」、メールは `@example.com`）。

## ファイル

| ファイル | 中身 |
|---|---|
| `scripts/01-make-sample-export.mjs` | 架空の書き出しファイルを `export/` に作る：`customers.csv`（5,000件）と `activities.csv`（40万件・114 MB）。UTF-8 BOMつき、CRLF、日時は時差なしの日本時間 `YYYY/MM/DD HH:MM`、メモに改行・カンマ・引用符、顧客がファイルにない活動が25件。乱数の種が固定なので毎回同じファイル |
| `scripts/02-count-export.mjs` | CSV（RFC 4180）として読み、`export/manifest.json` を書く：件数、IDの種類、物理的な行数、BOM、金額の合計、最新の `updated_at`、SHA-256 |
| `sql/01-schema.sql` | スキーマ（再実行可）：`mig_staging`（全部 text）、`mig_private.staff`、`public.import_batches`、`public.import_rejects`、`batch_id` と `changed_at` つきの型つき表 `public.customers` / `public.activities`、RLS（スタッフが読む・直す）、列ごとの更新権限、`changed_at` を入れるトリガー、関数 `mig_load()`・`mig_compare()`・`mig_rollback()`・`mig_staff_names()` |
| `sql/02-import-role.sql` | ログインロール `mig_import`（パスワードは自分で入れる）：仮置きを空にして入れることと `mig_load()` を呼ぶことだけできる |
| `sql/03-demo-users.sql` | `demo-mig-staff@example.com` をスタッフにする（先にダッシュボードでユーザーを作る） |
| `sql/howto/03-copy-into-staging.psql` | psql：仮置きを空にして、2つのファイルを `\copy`、件数を表示 |
| `sql/howto/04-check-staging.psql` | psql：仮置きと `manifest.json` の照合（7項目）と、ファイルを数えるだけでは分からない問題4つ（相手のいない行、日付・金額・状態の形） |
| `sql/howto/05-load.psql` | psql：manifest をつけて `mig_load()` を実行、バッチ名 `crm-2026-12-11`（`-v batch=<名前>` で変更） |
| `sql/howto/06-after-load.sql` | バッチごとに「入った＋入れなかった＝ファイルの件数」 |
| `sql/howto/07-time-check.sql` | 1件だけ、ファイルの日本時間の文字と保存された値を比べる |
| `sql/howto/08-rollback-batch.sql` | SQLエディタでの切り戻しの予行演習（バッチ名で指定） |
| `sql/howto/09-import-role-limits.psql` | `mig_import` でやってはいけない5つ（全部失敗するのが正しい） |
| `sql/howto/10-sizes.sql` | 仮置き・型つきの表とデータベース全体の大きさ |
| `sql/howto/11-free-staging.sql` | 仮置きを空にし、ダッシュボードで試した表を消す |
| `sql/howto/12-cleanup.sql` | 取り込み専用ロールと仮置きスキーマを消す |
| `app/index.html`, `app/app.js`, `app/style.css` | 移行チェックボード（素のHTML/JS、supabase-js 2.120.0 をCDNから） |
| `app/config.example.js` | `config.js`（gitに入らない）にコピーして、プロジェクトのURLと**公開用キー**を入れる |
| `ja/` | 同じファイルの、日本語コメント・日本語画面の版 |

## 必要なもの

- Supabaseのプロジェクト。私はProプラン（Micro）で試しました。この規模ならProの含まれる量の内側です（費用の章）。無料プラン（データベース500 MB）でも動くはずですが試していません。仮置きのコピーと型つきの表で、すぐにふくらみます。
- Node.js 18以上（2つのスクリプトは組み込みモジュールだけ。`npm install` は不要）。
- psql（私は16）。接続は **Session pooler**（ダッシュボードの Connect → Session pooler）で、ユーザーは `mig_import.<PROJECT_REF>`、ポート5432。直接接続は、IPv4アドオンを付けない限りIPv6だけです。
- アプリ用に、**Authentication → Users → Add user → Create new user**（Auto confirm user をオン）でデモユーザーを2人：`demo-mig-staff@example.com` と `demo-mig-viewer@example.com`。パスワードは自分だけが持ちます。

## 手順（手順編）

1. `node scripts/01-make-sample-export.mjs`、続けて `node scripts/02-count-export.mjs`。`records`（400,000）と `wc -l export/activities.csv`（408,001）を見比べる。メモの改行のぶん、行数が件数より多くなります。
2. 試すなら：**Table Editor → New table → Import data from CSV** で `export/customers.csv`。列はすべて `text` になります。ドキュメントではこの経路の上限は100 MB。私のときは114 MBのファイルも受け付けられましたが、25分ほどかかりました。
3. SQLエディタで `sql/01-schema.sql`（RLSなしの表の確認が出ます。仮置きのスキーマはData APIに公開されていません）、続けて自分のパスワードを入れた `sql/02-import-role.sql`。
4. リポジトリのフォルダから（`export/` を読みます）：
   ```bash
   export PGPASSWORD='<mig_import のパスワード>'   # または psql に聞かせる
   CONN="postgresql://mig_import.<PROJECT_REF>@<POOLER_HOST>:5432/postgres?sslmode=require"
   psql "$CONN" -f sql/howto/03-copy-into-staging.psql
   psql "$CONN" -f sql/howto/04-check-staging.psql
   psql "$CONN" -f sql/howto/05-load.psql
   ```
   04の最初の表は全行 `t` になるはずです。仮置きの件数が manifest と違えば、`mig_load()` は実行を断ります。
5. SQLエディタで `06-after-load.sql`（`all_accounted_for = true`）、`07-time-check.sql`（ファイルの03:48が東京で03:48）。
6. 戻る道の予行演習：`08-rollback-batch.sql`、そのあと別の名前で入れ直す：`psql "$CONN" -v batch=crm-2026-12-11-b -f sql/howto/05-load.psql`。
7. `psql "$CONN" -f sql/howto/09-import-role-limits.psql`：`permission denied` が5つ。
8. `10-sizes.sql`。移行が落ち着いたら `11-free-staging.sql`。ディスク（データベース＋WAL＋システム）は **Project Settings → Compute and Disk** で見られます。

## アプリ（`app/`）

1. 上の1〜4を済ませ、デモユーザーを2人作り、`sql/03-demo-users.sql` を実行。
2. `cp app/config.example.js app/config.js` して、URLと公開用キーを入れる。
3. `cd app && python3 -m http.server 8731 --bind 127.0.0.1` で `http://127.0.0.1:8731/` を開き、スタッフのデモユーザーでログイン。

できること：バッチの一覧。manifest の数字と新しいデータベースの比較（顧客、活動の入った＋入れなかった、金額の合計の入った＋入れなかった）と、入れなかった行の理由つき一覧。顧客をIDで読み込んで担当者・状態を保存（トリガーが `changed_at` に記録）。移行後に直した行の一覧とCSV書き出し（BOMつき、式にならないセル）。表示中のバッチを、名前を打ってから切り戻す（見ていた「直した件数」を一緒に送り、変わっていれば関数が断る）。スタッフではないユーザーには、メールアドレス・ログアウト・メッセージだけが見えます。

2026-12-11、Proプロジェクトでクリーンなコピーから確かめたこと：入れなかった行の扱いを直した後の比較がすべて一致。直した行の一覧とCSV。2つ目のタブで1件直した後の切り戻しが断られ（「今は5件、見たときは4件」）、読み直してから実行（活動399,975件＋顧客5,000件を約3秒）。バッチ名の間違いを断る。スタッフではない画面、同じユーザーでAPIから読んでも0行・`staff only`。スタッフがAPIから `batch_id` や `changed_at` を変えられない（`permission denied`）。そのうえで、空のスキーマから手順編を通しでやり直し（片付け、スキーマ、ロール、コピー16.5秒、照合7/7、取り込み21.4秒、ロールの制限5/5、切り戻しの予行演習、大きさ、仮置きの片付け）。

## 費用

Supabaseの料金ページとドキュメント（2026-12-11）の値です。使う前にもう一度確かめてください。

| 項目 | Proに含まれる量（月$25〜） | 超えた分（Pro） | 無料プラン |
|---|---|---|---|
| データベースのディスク | 8 GB | $0.125 / GB・月、**確保したサイズ**で請求 | データベースの大きさの枠は500 MB、ディスクは2 GB固定（ディスクの95%で読み取り専用） |
| 転送（egress、ダウンロード） | キャッシュなし250 GB＋キャッシュ250 GB | キャッシュなし $0.09 / GB | 5 GB＋5 GB |
| 計算資源 | Micro はプランのコンピュート分で相殺 | Micro $0.01344 / 時 | Nano |

- 私の実行で測った値：データベースは一番多いときで約390 MB（仮置き131 MB＋試しの表130 MB＋型つきの表）、`11-free-staging.sql` の後は50 MB。取り込みと切り戻しを3回ずつやった後、ディスクの画面は **2 GB中1.37 GB使用、大半がWAL（約0.9 GB）**。このプロジェクトの `min_wal_size` は1 GB、`max_wal_size` は4 GBでした。すべてProの含まれる量の内側で、追加料金はなし。
- 取り込み方向（自分のPCからの `\copy`）は、私が読んだ料金ページでは課金対象として載っていません（載っているのは egress だけ）。請求の明細で確かめたわけではありません。
- ディスクは使用率90%で自動的に広がり、縮みません。空きは「データだけ」ではなく「データ＋仮置き＋WAL（この設定なら1〜4 GB）」で見積もってください。
- アプリは開いたときに8回データAPIを呼び、定期的な読み込みはしません。切り戻しはバッチ全体を消す関数を1回呼びます。
- 無料プランと読み取り専用：2026-12-11に読んだドキュメントのページ「Understanding Database and Disk Size」では、読み取り専用になるのはディスクの使用量（2 GB固定のディスクの95%）で、500 MBの枠ではないと書かれていました。一方、ドキュメント検索では同じページの古い書き方（データベースが500 MBを超えると読み取り専用）が返ってきました。無料プランではどちらも試していません。
- PITR（時点復元）は有料アドオンです。このデモは戻し方がバッチ単位なので使いません。

## セキュリティの注意

- アプリは**公開用キー**とログインしたデモユーザーで動きます。誰が読めるか・直せるか・切り戻せるかは、`01-schema.sql` のRLS、列ごとの権限、関数の中のチェックだけで決まります。`config.js` に `service_role` / secret キーを入れないでください。
- `mig_load()`・`mig_compare()`・`mig_rollback()` は `SECURITY DEFINER` です。`mig_load()` は `mig_import` だけが呼べ、残り2つはスタッフ以外を断ります。
- `authenticated` は `batch_id` と `changed_at` を更新できません（列ごとの権限）。できると、スタッフが行をバッチの外へ移せてしまい、切り戻しで残ります。
- 切り戻しは、ブラウザからバッチ全体を一度に消します。私のプロジェクトでは `authenticated` の既定の時間制限は8秒で、40万行の切り戻しは3〜6秒でした。もっと大きいデータは、その制限のないロールで psql から切り戻してください。
- `mig_import` にはパスワードがあります。gitに入れず、移行が終わったらロールを消してください（`12-cleanup.sql`）。
- デモユーザーのパスワードは、本物のパスワードを使い回さないでください。

## 確かめていないこと

- 実在のSaaS（Salesforce、HubSpotなど）の書き出し：形式・文字コード・時間帯。
- 40万件を超えるデータ、114 MBを超えるファイルのダッシュボード取り込み、無料プラン。
- 直接接続（IPv6）、PITRを使った戻し方。
- スマートフォン表示、3人以上の同時操作、ボタンの素早い連打（実行中はボタンを無効にしていますが、連打では確かめていません）。
- ロールを作り直した直後の1回目の接続が `password authentication failed` になった理由（次の接続は通りました）。

## 片付け

1. `sql/howto/11-free-staging.sql`、続けて `sql/howto/12-cleanup.sql`（権限を取り消して `mig_import` を消す。`postgres` ロールでは `drop owned by` が断られます）。
2. デモの表と関数を残さないなら：`drop table public.activities, public.customers, public.import_rejects, public.import_batches cascade; drop schema mig_private cascade;` と、4つの `mig_*` 関数。
3. Authentication → Users でデモユーザーを消し、`export/` フォルダを消す。

## ライセンス

MIT（[LICENSE](LICENSE)）。
