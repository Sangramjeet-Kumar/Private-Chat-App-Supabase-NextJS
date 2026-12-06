# PrivyChat hosted database workflow

The existing `privychat` project is the production environment. The owner reported Free/Nano in Mumbai, with no Dashboard backup or migration history listed. Estimated table counts do not establish emptiness. Work on `main` and get approval before committing, pushing, or applying migrations. Database inspection and migration execution are manual through the Dashboard. No Docker, local database server, or standing staging project is required.

## Capture the current baseline

1. Open the **privychat** project in the Supabase Dashboard. Open **SQL Editor**, choose **New query**, and confirm that the editor is using its administrative database role, normally `postgres`.
2. Open [the inspection script](../supabase/audit/01_hosted_schema_inspection.sql), paste the entire file into the editor, and click **Run** once. Copy the single `hosted_schema_inspection` JSON value. It includes the application row counts and the aggregate `exact_row_counts.auth_users` value from the same snapshot.
3. Review the result privately before sharing. Redact sensitive literals in routine source, policy expressions, defaults, predicates, or trigger arguments. If the query fails, share the sanitized error. A null count means RLS applies to the current inspection role. Confirm the permitted role before interpreting the count. Run exact counts during a quiet period if tables have started to grow.
4. Separately record the Dashboard settings for email confirmation, allowed application origin, and public Realtime channels. Record the hosting provider and server runtime when known. The SQL covers database-side Realtime configuration, including publication membership, replica identity, and Realtime policies.

### Verified hosted snapshot

The owner ran the inspection on December 6, 2026 at 03:57 IST. PostgreSQL was 17.6. The inspection used `postgres` with `BYPASSRLS` and counted 5 Auth users, 5 profiles, 4 friend requests, 4 chats, 8 participant rows, and 31 messages. Preserve application data and account IDs before switching policies or making schema changes that put data at risk.

- All five application tables have RLS enabled with FORCE RLS off. The active chat and participant policies allow unrestricted reads and inserts for `authenticated`. Message policies rely on membership. The recursive participant policy from the legacy reset script is absent in this snapshot.
- Both `anon` and `authenticated` have broad table privileges. The `postgres`-owned `accept_friend_request(uuid)` routine uses `SECURITY DEFINER`, has effective execution grants for both roles and `PUBLIC`, and has no explicit null caller check or row lock.
- The participant primary key is `(chat_id, user_id)`. Username uniqueness, directional request uniqueness, and a request-status check are present. The inspected schema has no one-chat-per-unordered-pair constraint.
- `supabase_realtime` publishes profiles, friend requests, participants, and messages. All five application tables use default replica identity. RLS is enabled on `realtime.messages` with zero policies. The Dashboard's public-channel setting remains unverified.

This snapshot records catalog state and aggregate counts. A baseline migration has yet to be adopted. HTTP, authenticated, and Realtime behavior still need separate verification.

## Track manually applied migrations

- Create `supabase/migrations/` when there is a verified baseline. Name files `YYYYMMDDHHMMSS_description.sql` using UTC and apply pending files in ascending order. The baseline describes the verified existing state and is recorded as **adopted** for this project after comparison. Do not run baseline creation SQL against the existing schema. Keep the two legacy SQL scripts as historical evidence.
- Review the exact SQL, prerequisites, expected lock impact, affected roles and policies, verification queries, and recovery steps before applying. Run a current-state check and preserve a backup appropriate to the change. Put transaction-capable changes in one explicit transaction. Isolate statements that require execution outside a transaction and document how to detect and recover from partial application.
- The owner verifies the Dashboard target and runs one reviewed migration file at a time. Run the migration's read-only verification queries afterward and check the affected behavior with synthetic accounts where appropriate. Keep synthetic accounts and test changes separate from actual users and conversations.
- Add an entry below only after verification, with the migration filename, target, UTC time, status, SQL SHA-256 or reviewed commit SHA, and the verification outcome. Keep sensitive results private. Manual SQL Editor execution does not automatically populate Supabase CLI migration history. Treat applied SQL as immutable and use a new reviewed migration for corrections.
- On failure, stop the sequence. Verify whether the transaction rolled back and inspect the actual catalogs and data invariants. For a nontransactional failure, account for each change before retrying. Use a reviewed forward correction for a committed change. Restore data only if required, after confirming the target, backup, and Auth dependencies and obtaining explicit approval.

### Migration records

- `20261206000000_b1_database_authorization.sql` on hosted `privychat`. The owner reported all seven catalog checks passed and the transactional authorization suite returned `PASS: authenticated authorization checks` with three dedicated users. Browser smoke results are still pending.

## Apply and verify B1

1. Open the existing **privychat** project and confirm the SQL Editor role is `postgres`. Re-run the [hosted inspection](../supabase/audit/01_hosted_schema_inspection.sql) during a quiet window and compare the policies, grants, and counts with the verified snapshot. Review any existing chat membership that appears unexpected. B1 preserves the existing membership rows. Capture the schema backup and coordinate the private application-data and Auth backups below. Keep `privychat_private` outside the Data API's exposed schemas.
2. Paste the entire [B1 migration](../supabase/migrations/20261206000000_b1_database_authorization.sql) into a new SQL Editor query and run it once. The single transaction installs the private membership helper, secures the acceptance RPC, replaces the permissive policies, and narrows API role grants. It makes no changes to existing rows. Same-request acceptance is serialized by its row lock. A database-wide uniqueness rule for chat pairs and private Broadcast and Presence authorization are separate work.
3. Run the [read-only B1 verification](../supabase/audit/02_verify_b1_database_authorization.sql). Check that every field under `checks` is true and review the policy details. Re-run the hosted inspection and compare exact counts while writes are paused or account for unrelated concurrent activity.
4. Run the [transactional authorization tests](../supabase/tests/b1_database_authorization.sql) in a new query. If all current accounts have chats, use **Authentication → Users → Add user** in the Dashboard to provision three dedicated test accounts. They only need Auth user records for the SQL tests. Copy their user IDs and replace `ALICE_UUID`, `BOB_UUID`, and `CAROL_UUID` at the top of the editor copy, keeping the single quotes. Run the entire file, including `BEGIN` and `ROLLBACK`, as one execution. It simulates anonymous and signed-in database roles and fails on any assertion error. The test rows are rolled back. Keep account IDs private.
5. Use three independent browser sessions with the synthetic accounts. Confirm Alice can add Bob by username, Bob can accept and both see the chat, Carol cannot open its URL, a message from Alice appears for Bob, and the sender sees the receipt. Confirm that Bob can decline a separate pending request. The browser smoke uses real app paths and may leave synthetic data. Record the migration in **Migration records** after verification.

If migration execution errors, stop and roll back if the editor transaction is still open. PostgreSQL rolls back the transactional DDL and grants together on failure. Inspect the current catalogs before retrying, especially after a timeout or a lost connection. If it committed and verification fails, use a reviewed forward correction. Avoid reapplying the legacy scripts, which can restore permissive access. Restore application data and Auth accounts from the coordinated backup only if required and separately approved.

### Local signup and browser smoke tests

If a browser request goes to `127.0.0.1:9/auth/v1/signup`, the local app is using the loopback configuration from the repository build check. Stop the running app. In the repository root, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` using the hosted project's URL and public client key from Supabase **Connect**. Keep privileged keys out of those variables. Start `npm run dev` from a terminal without the loopback overrides. For `npm run start`, rebuild first with `npm run build` because Next.js embeds public environment values in the browser bundle.

## Docker-free backups and recovery

1. Use native PostgreSQL client tools, preferably the hosted server's major version. A local server is unnecessary. In Dashboard **Connect**, use the direct connection if IPv6 is available or the shared **Session pooler** on port 5432 on an IPv4-only network. Use the Dashboard-provided host and role for the selected mode. Configure a private libpq service entry named `privychat_backup` with connection fields, `sslmode=verify-full`, and the appropriate trust certificate path. Leave the password out of the service entry and enter it at the client's password prompt. Keep the service file and backup directory outside the repository.
2. From an existing private backup directory, capture the application schema. If inspection finds app-owned objects in other schemas, capture their definitions and dependencies separately. Keep the inspection results for managed-schema policies and triggers, publication details, and default grants. A public-schema dump alone cannot recreate the whole Supabase project.

   ```powershell
   pg_dump --dbname="service=privychat_backup" --password --schema=public --schema-only --format=custom --file="privychat-schema.pgdump"
   pg_restore --list "privychat-schema.pgdump"
   Get-FileHash -Algorithm SHA256 -LiteralPath "privychat-schema.pgdump"
   ```

3. If public data needs preservation, capture a private data-only archive for the five application tables. Use a role with complete read access for the dump. Use a quiet window or pause writes for a change that also requires a coordinated Auth snapshot. Keep archives encrypted at rest with restricted access. Check each command's exit status, list the archive contents, and record the checksum and capture time. Listing and hashing check the artifact but leave restore behavior unverified.

   ```powershell
   pg_dump --dbname="service=privychat_backup" --password --data-only --format=custom --file="privychat-data.pgdump" --table=public.profiles --table=public.friend_requests --table=public.chats --table=public.chat_participants --table=public.messages
   pg_restore --list "privychat-data.pgdump"
   Get-FileHash -Algorithm SHA256 -LiteralPath "privychat-data.pgdump"
   ```

4. Assess managed Auth separately, even if all five public tables have zero rows. If accounts must survive recovery, plan a separate private backup and restore using Supabase's managed Auth guidance. Preserve user IDs for application foreign keys. Treat account records and password hashes as sensitive, and document provider, confirmation, redirect, and signing configuration separately. Plan to verify account login and expect users may need to sign in again after a restore. The app-table archive has no Auth account data.
5. If exact public counts are zero and confirmed immediately before the change, keep the reviewed schema and configuration snapshot and skip the public data dump. A rollback of an unapplied transaction or a reviewed forward correction is the first recovery option. Before a destructive change with data at risk, approve a target and exercise the recovery procedure away from live data if an authorized disposable target is available. A restore into the hosted project requires a separate approval.

[Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres) · [PostgreSQL pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html) · [Supabase Auth migration](https://supabase.com/kb/troubleshooting/migrating-auth-users-between-projects)
