# Supabase foundation — setup gates

Scope: additive AI job database, not a D1 migration. Existing website, checkout, D1, R2 and demo-v1-stable unchanged. Hosted project nguyet-thu-ai (Tokyo, Free) is active. Foundation migration applied and tested in three rollback-only SQL rounds; health ready, schema_version 1, both tables empty. Cloudflare credentials and HTTP checks remain pending.

1. Create/select an empty dedicated free project (suggested name nguyet-thu-ai; region near Singapore if available). Connect the Supabase app to the project; signing in with GitHub alone does not authorize ChatGPT.
2. Check project identity, region, plan, existing schemas/migration history and permissions. Apply only the committed migration after isolated CI passes. Do not run db reset or delete resources. If an existing schema named nt_ai or RPC names are present, stop for inspection.
3. Confirm private tables and RPC access using the actual hosted project. The SQL uses service_role-only RPC grants; a modern sb_secret_ key is elevated, not a least-privilege custom key. Keep it server-side in a dedicated project, never expose to browser. Rotate if compromised.
4. Optional server-only health probe is committed, but not wired to a route or deployed. Future Cloudflare configuration uses project reference plus secret key stored in Worker secrets; no public env prefix. Verify missing credentials, denied request, network outage and valid response in three independent live rounds before activation.
5. Actual job execution, quality-review and publishing state machines, concurrency tests across separate workers, renewals for long jobs, Drive connection and R2/D1 publication are future gates. Queue uses PostgreSQL row locks and max 3 attempts, not Supabase Queues yet; jobs may repeat after lease expiry, so external effects must be idempotent. Current tests simulate lease expiry, not parallel worker load.

Local test: isolated PostgreSQL 17 service in GitHub Actions, role fixtures, SQL tests rolled back. This is not hosted Supabase integration testing. No credentials needed for CI. No deletion of live data.

## Migration history guard
Repository foundation filename uses version `20261210000100`; Supabase recorded the applied migration as `20261210060228` (`nt_ai_foundation`). Before enabling automated hosted migration deployment, reconcile the version history and compare the deployed schema against the committed SQL. Do not replay the CREATE SCHEMA migration, reset the project, or mark an unverified migration as applied. CI currently uses disposable PostgreSQL only.
