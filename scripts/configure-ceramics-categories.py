"""Configure only the existing demo's category and navigation data."""
import json,os,re,secrets,pathlib,urllib.request as u,urllib.error as e
account=os.environ["CLOUDFLARE_ACCOUNT_ID"]; token=os.environ["CLOUDFLARE_API_TOKEN"]
assert re.fullmatch(r"[a-fA-F0-9]{32}",account) and token
base="https://api.cloudflare.com/client/v4/accounts/"+account
def api(path,data=None):
    req=u.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    try:
        with u.urlopen(req,timeout=30) as res: b=json.load(res)
    except e.HTTPError as ex: raise RuntimeError("Cloudflare API HTTP "+str(ex.code)) from None
    assert b["success"]; return b["result"]
dbs=[x for x in api("/d1/database?name=minshop-db") if x["name"]=="minshop-db"]
assert len(dbs)==1
dbid=dbs[0]["uuid"]
assert re.fullmatch(r"[a-fA-F0-9-]{36}",dbid)
settings=api("/workers/scripts/minshop/settings")
assert any(b.get("name")=="DB" and (b.get("id") or b.get("database_id"))==dbid for b in settings["bindings"])
assert any(b.get("name")=="BUCKET" and b.get("bucket_name")=="minshop-images" for b in settings["bindings"])
assert any(b.get("name")=="FILES" and b.get("bucket_name")=="minshop-files" for b in settings["bindings"])
path="/d1/database/"+dbid+"/query"
def q(sql,params=[]): return api(path,{"sql":sql,"params":params})[0]["results"]
def batch(items): assert all(x.get("success",True) for x in api(path,{"batch":[{"sql":s,"params":p} for s,p in items]}))
def pid(prefix): return prefix+"_"+''.join(secrets.choice("0123456789abcdefghjkmnpqrstvwxyz") for _ in range(10))
assert q("SELECT COUNT(*) AS n FROM settings WHERE key='demo_bootstrap_guard' AND value='nguyet-thu-v1'")[0]["n"]==1
def render_config():
    # Preserve deployed resource names, and existing Worker secrets during deploy.
    cfg=pathlib.Path("wrangler.template.jsonc").read_text()
    for k,v in {"__NAME__":"minshop","__DB_NAME__":"minshop-db","__DB_ID__":dbid,"__BUCKET__":"minshop-images","__FILES_BUCKET__":"minshop-files"}.items(): cfg=cfg.replace(k,v)
    cfg=cfg.replace('"name": "minshop",','"name": "minshop",\n  "keep_vars": true,')
    # This instance also binds its private backup bucket (mirrored to Drive by the cron).
    files_binding='{ "binding": "FILES", "bucket_name": "minshop-files" }'
    assert cfg.count(files_binding)==1
    cfg=cfg.replace(files_binding, files_binding+',\n    { "binding": "BACKUPS", "bucket_name": "minshop-backups" }')
    pathlib.Path("wrangler.jsonc").write_text(cfg)
    print("Existing deployment configuration rendered; no new resources.",flush=True)
if os.environ.get("MINSHOP_CONFIG_ONLY")=="1":
    render_config()
    raise SystemExit(0)
cats=[("hoa-noi","Bình gốm vuốt đắp nổi"),("vuot-ve-tay","Bình gốm vuốt vẽ tay"),("khuon-ve-tay","Bình gốm khuôn vẽ tay"),("men-dom","Bình gốm mộc")]
rows=[]
for slug,name in cats:
    rows.append(("INSERT OR IGNORE INTO categories(slug,name,public_id) VALUES (?,?,?)",[slug,name,pid("cat")]))
    rows.append(("UPDATE categories SET name=? WHERE slug=?",[name,slug]))
batch(rows)
rows=[]
for position,(slug,name) in enumerate(cats):
    cid=q("SELECT id FROM categories WHERE slug=?",[slug])[0]["id"]
    rows.append(("INSERT INTO menu_items(location,target_type,target_id,label,position,public_id) SELECT 'header','category',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM menu_items WHERE location='header' AND target_type='category' AND target_id=?)",[cid,name,position,pid("nav"),cid]))
    rows.append(("UPDATE menu_items SET label=?,position=? WHERE location='header' AND target_type='category' AND target_id=?",[name,position,cid]))
rows.append(("UPDATE menu_items SET position=10 WHERE location='header' AND target_type='catalog'",[]))
rows.append(("UPDATE menu_items SET position=11 WHERE location='header' AND target_type='page'",[]))
batch(rows)
for slug,name in cats:
    result=q("SELECT COUNT(*) AS n FROM menu_items m JOIN categories c ON c.id=m.target_id WHERE m.location='header' AND m.target_type='category' AND c.slug=? AND c.name=? AND m.label=?",[slug,name,name])
    assert result[0]["n"]==1
    print("Category and navigation verified:",name,flush=True)

render_config()
