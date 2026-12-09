"""Add editorial demo content and unpublished concept products without replacing merchant data."""
import os,json,pathlib,re,secrets,urllib.request as u,urllib.error as e
account=os.environ["CLOUDFLARE_ACCOUNT_ID"];token=os.environ["CLOUDFLARE_API_TOKEN"]
assert re.fullmatch(r"[a-fA-F0-9]{32}",account) and token
base="https://api.cloudflare.com/client/v4/accounts/"+account
def api(path,data=None):
    req=u.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    try:
        with u.urlopen(req,timeout=30) as res: b=json.load(res)
    except e.HTTPError as ex: raise RuntimeError("Cloudflare HTTP "+str(ex.code)) from None
    assert b["success"]
    return b["result"]
dbs=[d for d in api("/d1/database?name=minshop-db") if d["name"]=="minshop-db"];assert len(dbs)==1
db=dbs[0]["uuid"]
assert any(b.get("name")=="DB" and (b.get("id") or b.get("database_id"))==db for b in api("/workers/scripts/minshop/settings")["bindings"])
path="/d1/database/"+db+"/query"
def q(sql,params=[]): return api(path,{"sql":sql,"params":params})[0]["results"]
def batch(rows):
    assert all(r.get("success",True) for r in api(path,{"batch":[{"sql":s,"params":p} for s,p in rows]}))
def pid(prefix): return prefix+"_"+''.join(secrets.choice("0123456789abcdefghjkmnpqrstvwxyz") for _ in range(10))
assert q("SELECT COUNT(*) AS n FROM settings WHERE key='demo_bootstrap_guard' AND value='nguyet-thu-v1'")[0]["n"]==1
data=json.loads(pathlib.Path("demo/ceramics-editorial.json").read_text())
rows=[]
for a in data["articles"]:
    rows.append(("INSERT INTO pages(slug,title,body_markdown,published,public_id,layout) SELECT ?,?,?,1,?,'editorial' WHERE NOT EXISTS(SELECT 1 FROM pages WHERE slug=?)",[a["slug"],a["title"],a["body"],pid("page"),a["slug"]]))
batch(rows)
print("Editorial sample articles present:",sum(bool(q("SELECT 1 FROM pages WHERE slug=?",[a["slug"]])) for a in data["articles"]),flush=True)
for m in data["models"]:
    existing=q("SELECT public_id FROM products WHERE slug=?",[m["slug"]])
    if existing: continue
    c=q("SELECT id FROM categories WHERE slug=?",[m["category"]])
    if len(c)!=1:
        print("Concept skipped because category unavailable:",m["slug"],flush=True);continue
    public=pid("prod")
    desc=m["desc"]+"\n\n**Mẫu ý tưởng AI:** Chưa có sản phẩm thật, ảnh, thông số hay kỹ thuật được xác nhận. Giá và khối lượng giả định. Không xuất bản hoặc mở bán trước khi ảnh và thông tin được duyệt."
    batch([
      ("INSERT INTO products(name,slug,description,price_cents,currency,stock,weight_grams,requires_shipping,active,public_id) VALUES(?,?,?,?,'vnd',0,?,1,0,?)",[m["name"],m["slug"],desc,m["price"],m["weight"],public]),
      ("INSERT INTO product_categories(product_id,category_id) SELECT id,? FROM products WHERE public_id=?",[c[0]["id"],public])
    ])
    assert q("SELECT active,stock FROM products WHERE public_id=?",[public])==[{"active":0,"stock":0}]
    print("Unpublished concept created:",m["slug"],flush=True)
print("No existing product, page or stock value overwritten.",flush=True)
