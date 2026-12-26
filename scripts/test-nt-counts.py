import pathlib,sqlite3
for rnd in range(3):
 db=sqlite3.connect(':memory:')
 db.executescript("""CREATE TABLE products(id INTEGER PRIMARY KEY,public_id TEXT UNIQUE,slug TEXT,name TEXT,stock INTEGER,active INTEGER);
 CREATE TABLE product_variants(id INTEGER PRIMARY KEY,public_id TEXT UNIQUE,product_id INTEGER,label TEXT,stock INTEGER,active INTEGER);
 INSERT INTO products VALUES(1,'prod_count0001','d01','Sample',5,1);""")
 for m in ['0040_nt_inventory.sql','0041_nt_physical_counts.sql']: db.executescript(pathlib.Path('migrations',m).read_text())
 assert db.execute('SELECT COUNT(*) FROM nt_physical_counts').fetchone()[0]==0
 def save(key,total,sale,before,expected_count,expected_event):
  with db:
   db.execute("INSERT INTO nt_stock_commands(command_id,item_id,operation,qty,note,before_qty,after_qty) SELECT ?,'prod_count0001','count',?,'QA',?,? WHERE COALESCE((SELECT MAX(id) FROM nt_physical_counts),0)=? AND COALESCE((SELECT MAX(id) FROM nt_stock_events),0)=?",(key,sale,before,sale,expected_count,expected_event))
   db.execute("INSERT INTO nt_physical_counts(command_id,item_id,total_qty,sale_qty,event_id,note) VALUES(?,'prod_count0001',?,?,(SELECT MAX(id) FROM nt_stock_events),'QA')",(key,total,sale))
 def stock():return db.execute('SELECT stock FROM products').fetchone()[0]
 def ids():return tuple(db.execute("SELECT COALESCE((SELECT MAX(id) FROM nt_physical_counts),0),(SELECT MAX(id) FROM nt_stock_events)").fetchone())
 save('one',10,3,5,*ids());assert stock()==3
 assert db.execute('SELECT total_qty FROM nt_physical_counts').fetchone()[0]==10
 old=ids()
 for args in [('bad',2,4,3,*old),('stale',10,2,3,0,old[1]),('duplicate',10,2,3,old[0],0)]:
  try:save(*args)
  except sqlite3.IntegrityError:pass
  else:raise AssertionError('invalid count accepted')
  assert stock()==3 and ids()==old
 db.execute('UPDATE products SET stock=stock-1');db.commit()
 assert ids()[1]!=old[1]
 try:save('stale-event',10,3,3,*old)
 except sqlite3.IntegrityError:pass
 else:raise AssertionError('stale count accepted')
 assert stock()==2
 save('two',9,2,2,*ids());assert stock()==2
 assert db.execute('SELECT total_qty FROM nt_physical_counts ORDER BY id DESC LIMIT 1').fetchone()[0]==9
 print('Physical count round',rnd+1,'PASS')
