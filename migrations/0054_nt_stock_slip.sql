-- Phiếu kho chỉ còn 2 loại: Xuất / Nhập (Hải 2026-12-18). Additive only.
-- source:     where a Nhập came from (xưởng, nhà cung cấp, khách trả…), optional.
-- created_by: Admin username that wrote the slip, shown in the history.
-- price_vnd keeps its meaning per slip: giá xuất for Xuất, giá nhập for Nhập.
ALTER TABLE nt_stock_commands ADD COLUMN source TEXT NOT NULL DEFAULT '';
ALTER TABLE nt_stock_commands ADD COLUMN created_by TEXT NOT NULL DEFAULT '';
