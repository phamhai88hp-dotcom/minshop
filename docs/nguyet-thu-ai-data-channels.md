# Nguyệt Thu AI — Data channels
Status: database foundation deployed; gateway not yet deployed.
Keep existing repository and historical copyright notices. Existing storefront/D1 remains unchanged until verified migration.
Canonical product registry: public.nt_products. Original asset registry: public.nt_assets. Audit: public.nt_events.
Use existing nt_ai_enqueue / nt_ai_claim / nt_ai_finish / nt_ai_fail for AI execution; public.nt_jobs is reserved and must not be consumed in parallel pending reconciliation.
Google Drive: OAuth drive.file only; credentials server-side; fixed application-owned folder; create-only originals, no delete/trash/update operations. Never expose access tokens or upload session URLs to logs. Verify file ID, size and checksum before marking verified; retry with stable request ID. Use pre-generated Drive IDs to avoid duplicates on ambiguous completion. No public Drive sharing.
Gateways must authenticate operators before accepting product or upload requests; no browser service_role. AI agents receive scoped jobs, never Drive credentials. Approved derivatives separate from originals.
Acceptance gates: normal upload and SKU association; interruption/retry/duplicate; unauthorized access and no deletion. Do not enable production until all pass.
