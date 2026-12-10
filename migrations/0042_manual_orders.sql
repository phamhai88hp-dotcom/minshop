CREATE TABLE IF NOT EXISTS nt_manual_orders (
  id TEXT PRIMARY KEY, method TEXT NOT NULL CHECK(method IN ('cod','transfer')),
  name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
  items TEXT NOT NULL, total_vnd INTEGER NOT NULL CHECK(total_vnd >= 0),
  shipping_vnd INTEGER NOT NULL CHECK(shipping_vnd >= 0),
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','paid','cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER IF NOT EXISTS nt_manual_order_stock AFTER INSERT ON nt_manual_orders BEGIN
  INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,reference,note,before_qty,after_qty)
  SELECT NEW.id || ':' || j.key, j.value ->> '$.sku','issue',sum(j.value ->> '$.qty'),NEW.id,'Đặt hàng website',
    (SELECT available FROM nt_stock_units WHERE item_id=j.value ->> '$.sku' AND active=1),
    (SELECT available FROM nt_stock_units WHERE item_id=j.value ->> '$.sku' AND active=1)-sum(j.value ->> '$.qty')
  FROM json_each(NEW.items) j GROUP BY j.value ->> '$.sku';
END;
CREATE TRIGGER IF NOT EXISTS nt_manual_order_cancel AFTER UPDATE OF status ON nt_manual_orders
WHEN OLD.status='new' AND NEW.status='cancelled' BEGIN
  INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,reference,note,before_qty,after_qty)
  SELECT c.command_id || ':cancel',c.item_id,'return',c.qty,NEW.id,'Hủy đơn website',
    (SELECT available FROM nt_stock_units WHERE item_id=c.item_id),
    (SELECT available FROM nt_stock_units WHERE item_id=c.item_id)+c.qty
  FROM nt_stock_commands c WHERE c.reference=NEW.id AND c.operation='issue';
END;
