# Nguyệt Thư — ecosystem scope and decisions
- Website: authoritative catalogue, checkout, customer/order management, editorial publication, inventory ledger (future), admin review/approval.
- Shared services: Drive source media, R2 approved derivatives, D1 business metadata; same SKU across channels.
- Background worker/local compute: AI image/video generation, FFmpeg, quality checks, deduplication and livestream clips; never run generation inside request handler.
- Connectors: Facebook/Messenger, TikTok, Zalo, Shopee only with supported permissions; manual quick order capture before API integrations.
- Keep upstream payment/storage interfaces, server-rendered accessible storefront, existing media library, sanitized Markdown, D1 reservations. Hide inactive rails, digital downloads and unconfigured optional integrations rather than deleting code.
- Priority: inventory ledger + SKU identity, local payment/shipping, article/asset publishing, media ingestion/quality gates, multichannel sync, profit reports. Distinguish physical stock, committed/held stock and availability. One authoritative balance, append-only stock movements; idempotent event keys and reconciliation.
- Editorial MVP uses reserved bai-viet- slug prefix and existing Pages editor, avoiding new CMS or migration. This is a lightweight convention, not permanent content typing. At scale migrate to explicit article metadata, categories, covers, authors and publication dates without changing public URLs.
- Concept samples are unpublished, zero stock, imaginary prices/specs, no photo assigned. Require reviewed, truthful images and product facts before exposure. No destructive reseeding.
- Verify original feature behavior, write and readback on live demo, visual QA on desktop/mobile; live payment/real order shipping disabled. Separate market demand assumptions from measured sales.
