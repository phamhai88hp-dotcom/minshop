"""Guarded bootstrap of the existing Minshop demo only; no resource deletion."""
import base64, hashlib, json, os, pathlib, re, secrets, subprocess, sys
from urllib.request import Request, urlopen
from urllib.error import HTTPError

account=os.environ["CLOUDFLARE_ACCOUNT_ID"]
token=os.environ["CLOUDFLARE_API_TOKEN"]
assert re.fullmatch(r"[0-9a-fA-F]{32}", account) and token
base="https://api.cloudflare.com/client/v4/accounts/"+account
def api(path, data=None):
    req=Request(base+path, data=None if data is None else json.dumps(data).encode(),
                headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    try:
        with urlopen(req, timeout=45) as res:
            body=json.load(res)
    except HTTPError as e:
        print("Cloudflare API HTTP",e.code,flush=True)
        raise RuntimeError("Cloudflare API request failed") from None
    if not body.get("success"):
        raise RuntimeError("Cloudflare API reported failure")
    return body["result"]
dbs=[d for d in api("/d1/database?name=minshop-db") if d["name"]=="minshop-db"]
assert len(dbs)==1, "Expected exactly one minshop-db"
dbid=dbs[0]["uuid"]
assert re.fullmatch(r"[a-fA-F0-9-]{36}",dbid)
bindings=api("/workers/scripts/minshop/settings")["bindings"]
assert any(b.get("name")=="DB" and b.get("type")=="d1" and (b.get("id") or b.get("database_id"))==dbid for b in bindings), "Wrong DB binding"
assert any(b.get("name")=="BUCKET" and b.get("bucket_name")=="minshop-images" for b in bindings), "Wrong image binding"
assert any(b.get("name")=="FILES" and b.get("bucket_name")=="minshop-files" for b in bindings), "Wrong files binding"
path="/d1/database/"+dbid+"/query"
def query(sql, params=None):
    result=api(path, {"sql":sql,"params":params or []})
    assert all(r.get("success",True) for r in result)
    return result[0]["results"]
def batch(items):
    result=api(path, {"batch":[{"sql":s,"params":p} for s,p in items]})
    assert all(r.get("success",True) for r in result)
def count(sql):
    return int(query(sql)[0]["n"])
tables={r["name"] for r in query("SELECT name FROM sqlite_master WHERE type='table'")}
history=count("SELECT COUNT(*) AS n FROM d1_migrations") if "d1_migrations" in tables else 0
print("Existing migration rows:",history,flush=True)
# Refuse to touch any initialized merchant database not owned by this bootstrap.
marker=False
if "settings" in tables:
    marker=bool(count("SELECT COUNT(*) AS n FROM settings WHERE key='demo_bootstrap_guard' AND value='nguyet-thu-v1'"))
if not marker:
    assert history==0 and not(tables-{"d1_migrations","sqlite_sequence","_cf_KV","_cf_METADATA"}), "Database is not the confirmed empty demo; stop"
    supplied=os.environ.get("MINSHOP_ADMIN_PASSWORD","")
    if supplied and len(supplied)<12:
        raise RuntimeError("MINSHOP_ADMIN_PASSWORD must be at least 12 characters")
    password=supplied or secrets.token_urlsafe(36)
    salt=secrets.token_bytes(16)
    digest=hashlib.pbkdf2_hmac("sha256",password.encode(),salt,100000,dklen=32)
    enc=lambda b:base64.b64encode(b).decode()
    credential="pbkdf2$100000$"+enc(salt)+"$"+enc(digest)
    # Create settings and lock the public setup wizard in a single D1 batch.
    batch([
        ("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))",[]),
        ("INSERT INTO settings(key,value) VALUES ('admin_password_hash',?),('demo_bootstrap_guard','nguyet-thu-v1')",[credential]),
    ])
    print("Admin bootstrap locked; owner-supplied password:",bool(supplied),flush=True)
assert count("SELECT COUNT(*) AS n FROM settings WHERE key='admin_password_hash' AND length(value)>0")==1
# Use existing resources, no provisioning or deploy.
cfg=pathlib.Path("wrangler.template.jsonc").read_text()
for k,v in {"__NAME__":"minshop","__DB_NAME__":"minshop-db","__DB_ID__":dbid,"__BUCKET__":"minshop-images","__FILES_BUCKET__":"minshop-files"}.items():
    cfg=cfg.replace(k,v)
pathlib.Path("wrangler.jsonc").write_text(cfg)
subprocess.run(["npx","--no-install","wrangler","d1","migrations","apply","DB","--remote"],check=True)
assert count("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('products','product_images','categories','settings','orders','menu_items')")==6
assert count("SELECT COUNT(*) AS n FROM products WHERE slug NOT IN ('d01','d02','d03','h21','h18')")==0, "Unexpected merchant products"
if count("SELECT COUNT(*) AS n FROM products")==0:
    seed=pathlib.Path("seed-demo.sql").read_text()
    stmts=[s.strip() for s in "\n".join(l for l in seed.splitlines() if not l.strip().startswith("--")).split(";") if s.strip()]
    assert len(stmts)==27
    batch([(s,[]) for s in stmts])
assert count("SELECT COUNT(*) AS n FROM products")==5
assert count("SELECT COUNT(*) AS n FROM product_images")==15
assert count("SELECT COUNT(*) AS n FROM categories")==2
assert count("SELECT COUNT(*) AS n FROM products WHERE currency='vnd'")==5
# Disable live payment methods and complete onboarding only after data verifies.
batch([("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')",[k,v]) for k,v in [
    ("store_name","Nguyệt Thư - Gốm & Decor"),("time_zone","Asia/Ho_Chi_Minh"),
    ("payment_provider","demo"),("payment_methods_disabled","stripe,lightning,opennode"),
    ("setup_complete","1")
]])
print("Migration rows:",count("SELECT COUNT(*) AS n FROM d1_migrations"),flush=True)
print("Demo verified: 5 products, 15 images, 2 categories, VND; admin locked; demo payments only.",flush=True)
