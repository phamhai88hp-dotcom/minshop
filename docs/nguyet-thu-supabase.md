# GitHub – Supabase – Cloudflare: integration decision
Date: 2026-12-10. Status: hosted foundation applied and tested; runtime connection to Cloudflare and Drive pending. Resource/workflow allocation is defined in [operating model](nguyet-thu-operating-model.md).
Baseline: demo-v1-stable. Implement on demo-vnd-ceramics without modifying the accepted checkpoint.

## Ownership
GitHub: source, PostgreSQL migrations, Worker migrations, QA, CI/CD.
Cloudflare Workers: storefront, Admin, authenticated integration API.
D1: authoritative product catalog, SKU identities, sellable stock, physical-count snapshots, orders, publication state. Do not dual-write inventory to Supabase.
R2: approved media distribution. Drive: original images/videos and provenance archive (connection pending).
Supabase: orchestration metadata, job queue, quality checks, content versions, publication requests, channel mappings and derived analytics. Use stable D1 public_id/SKU as external identity, not D1 numeric row IDs. No credentials or customer records copied in phase 1.
External compute: image/video inference, FFmpeg, AI comparison. Supabase and Workers dispatch and record results; neither is a substitute for GPU compute.

## Proposed entities
media_sources: source URI/Drive file ID, revision/hash, SKU, ingestion state.
media_assets: derivative URI, source ID, dimensions/duration, provenance and version.
ai_jobs: job kind, input version, idempotency key, attempts, lease, error, state.
quality_reviews: rubric version, checks, scores, hard failures, decision, reviewer and timestamps.
publish_requests: target SKU, approved asset/version, idempotency key, expected version, status and receipts.
channel_links: platform SKU mapping; sync permissions must be verified.
analytics: derived read models only, eventual consistency, no checkout dependency.
Use migrations and private schemas/least-privilege roles; expose only necessary RPC operations, enforce RLS on exposed tables. No public service-role keys. No customer data in public repo or logs.

## Integration flow
Drive intake -> Supabase job -> leased worker processing -> derivative in private staging storage -> independent quality review -> approved asset in R2 -> authenticated Cloudflare publication API -> D1 product update -> idempotent receipt recorded in Supabase.
Use bounded retries, dead-letter/review state, duplicate suppression, immutable source provenance. Do not mark a job complete until publication receipt is verified. Treat queue delivery as at-least-once for side effects.
Storefront and checkout remain independent of Supabase availability. If Supabase is paused or down, queue intake/publishing may stop; do not block existing web sales or invent data. Reconcile pending receipts after recovery.
Start with HTTPS/RPC; evaluate Hyperdrive only if direct Postgres transactions or measured latency require it. Do not install a second scheduler for the same jobs. Supabase Cron/Queues are candidates, not configured services.

## Implementation gates
1. User connects Supabase app or creates/selects a dedicated development project. Inspect access, region, plan and existing data; never overwrite another project.
2. Create version-controlled SQL migrations and isolated test fixtures; verify access boundaries, no secrets in source, schema rollback/recovery plan.
3. Add optional server-only Cloudflare adapter and smoke check. Missing credentials or Supabase outage must not affect existing Minshop storefront or checkout. Do not redeploy stable until tests pass.
4. Test at least three rounds: connection and denied access; duplicate/retry/lease/timeout; publication to disposable SKU, receipt verification, cleanup and outage isolation. No live merchant data writes in smoke tests.
5. Implement Drive intake and media pipeline; only then extend analytics, channel sync or staff auth.
6. Evaluate eventual D1-to-Postgres migration only if evidence shows need. Requires adapter rewrite, transactional reservation parity, concurrency tests, data reconciliation and a cutover/rollback plan. No migration in this phase.

## Cost and constraints
Free Supabase currently includes 500 MB database and 1 GB file storage, 5 GB egress (see current pricing), with low-activity project pausing after seven days. Store metadata, not full video files. Do not use artificial activity to bypass pausing. No paid plan enabled without owner approval.
Sources: https://supabase.com/pricing ; https://supabase.com/docs/guides/platform/free-project-pausing ; https://supabase.com/docs/guides/queues ; https://supabase.com/docs/guides/cron ; https://developers.cloudflare.com/workers/databases/third-party-integrations/supabase/
