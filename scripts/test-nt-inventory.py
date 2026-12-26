"""Run real SQLite trigger invariants on a fresh minimal compatible schema, three rounds."""
import pathlib, sqlite3, uuid
migration=pathlib.Path("migrations/0040_nt_inventory.sql").read_text()
for rnd in range(1,4):
    db=sqlite3.connect(":memory:")
    db.executescript("""
    CREATE TABLE products(id INTEGER PRIMARY KEY,public_id TEXT UNIQUE,slug TEXT,name TEXT,stock INTEGER,active INTEGER);
    CREATE TABLE product_variants(id INTEGER PRIMARY KEY,public_id TEXT UNIQUE,product_id INTEGER,label TEXT,stock INTEGER,active INTEGER);
    INSERT INTO products VALUES(1,'prod_demo000001','d01','Sample',5,1);
    INSERT INTO products VALUES(2,'prod_demo000002','other','Variant product',0,1);
    INSERT INTO product_variants VALUES(1,'var_demo000001',2,'Large',3,1);
    """)
    db.executescript(migration)
    assert db.execute("SELECT sku FROM nt_skus WHERE item_id='prod_demo000001'").fetchone()==('D01',)
    db.execute("UPDATE products SET slug='renamed' WHERE id=1")
    assert db.execute("SELECT sku FROM nt_skus WHERE item_id='prod_demo000001'").fetchone()==('D01',)
    def cmd(op,qty,before,after,channel='',ref='',key=None,item='prod_demo000001'):
        db.execute("INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,channel,reference,note,before_qty,after_qty) VALUES(?,?,?,?,?,?,?,?,?)",(key or str(uuid.uuid4()),item,op,qty,channel,ref,'QA',before,after))
    def stock():return db.execute("SELECT stock FROM products WHERE id=1").fetchone()[0]
    def reject(*args,**kwargs):
        old=stock()
        try:cmd(*args,**kwargs)
        except sqlite3.IntegrityError:pass
        else:raise AssertionError("Invalid command accepted")
        assert stock()==old
    cmd('receive',3,5,8)
    db.execute("UPDATE products SET stock=stock-2 WHERE id=1") # Minshop reservation
    assert stock()==6
    reject('issue',1,8,7) # stale concurrent snapshot
    reject('issue',7,6,-1)
    key=str(uuid.uuid4())
    cmd('external',2,6,4,'zalo','ORDER1',key)
    reject('external',2,4,2,'zalo','ORDER1')
    reject('external',2,4,2,'zalo','ORDER2',key)
    reject('cancel',1,4,5,'zalo','ORDER1')
    cmd('cancel',2,4,6,'zalo','ORDER1')
    reject('cancel',2,6,8,'zalo','ORDER1')
    db.execute("UPDATE products SET stock=stock+2 WHERE id=1") # release reservation
    cmd('damage',1,8,7)
    cmd('return',1,7,8)
    cmd('count',9,8,9)
    assert stock()==9
    assert db.execute("SELECT SUM(after_qty-before_qty) FROM nt_stock_events WHERE item_id='prod_demo000001'").fetchone()[0]==9
    cmd('issue',1,3,2,item='var_demo000001')
    assert db.execute("SELECT stock FROM product_variants WHERE id=1").fetchone()[0]==2
    assert db.execute("SELECT COUNT(*) FROM nt_stock_units WHERE item_id='prod_demo000002'").fetchone()[0]==0
    db.execute("INSERT INTO products VALUES(3,'prod_demo000003','new','New',0,0)")
    assert db.execute("SELECT COUNT(*) FROM nt_skus WHERE item_id='prod_demo000003'").fetchone()[0]==1
    reject('external',1,0,-1,'offline','BAD',item='prod_demo000003')
    print("Inventory SQL round",rnd,"PASS: stable SKU, receive, reservation, stale guard, external duplicate, cancellation, damage, return, count, variants and journal reconciliation")
