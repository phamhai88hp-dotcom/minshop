# Nguyệt Thư — ecosystem scope and decisions
- Website: authoritative catalogue, checkout, customer/order management, editorial publication, available-stock journal and independent physical-count snapshots (demo implemented), admin review/approval.
- Shared services: Drive source media, R2 approved derivatives, D1 business metadata; same SKU across channels.
- Background worker/local compute: AI image/video generation, FFmpeg, quality checks, deduplication and livestream clips; never run generation inside request handler.
- Connectors: Facebook/Messenger, TikTok, Zalo, Shopee only with supported permissions; manual quick order capture before API integrations.
- Keep upstream payment/storage interfaces, server-rendered accessible storefront, existing media library, sanitized Markdown, D1 reservations. Hide inactive rails, digital downloads and unconfigured optional integrations rather than deleting code.
- Current demo: stable SKU identities, private product profiles, available-stock journal, independent physical-count snapshots and single-SKU manual outside-web sales intake. Do not infer physical stock from sellable stock.
- Deferred by owner: extra held/non-sellable inventory classifications and automatic physical-stock reconciliation. Do not introduce these without a new scope decision.
- Next priorities: Drive ingestion, media processing and quality gates, then publishing, local payment/shipping, multichannel sync and profit reports. Distinguish physical stock, committed/held stock and availability. One authoritative balance, append-only stock movements; idempotent event keys and reconciliation.
- Editorial MVP uses reserved bai-viet- slug prefix and existing Pages editor, avoiding new CMS or migration. This is a lightweight convention, not permanent content typing. At scale migrate to explicit article metadata, categories, covers, authors and publication dates without changing public URLs.
- Concept samples are unpublished, zero stock, imaginary prices/specs, no photo assigned. Require reviewed, truthful images and product facts before exposure. No destructive reseeding.
- Verify original feature behavior, write and readback on live demo, visual QA on desktop/mobile; live payment/real order shipping disabled. Separate market demand assumptions from measured sales.

## Accepted demo checkpoint — 2026-12-10
See [demo-v1 handover](nguyet-thu-demo-v1.md) for evidence, limitations and recovery boundaries. Keep the website as the control plane; never make a media-generation engine run inline with storefront requests. GitHub stores code, not the live business database or original media archive.

## Supabase integration — foundation active
See [architecture decision and integration gates](nguyet-thu-supabase.md). Supabase will own AI/media orchestration, quality review, publishing jobs and derived analytics; D1 remains the only authority for sellable stock, product publication and orders. Hosted foundation is applied; no production runtime changes until project credentials and isolation checks are verified. See [resource and workflow allocation](nguyet-thu-operating-model.md).
