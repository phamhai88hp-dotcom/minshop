"""Render wrangler.jsonc for the existing production Worker. Read-only on D1: never writes data."""
import json,os,re,pathlib,urllib.request as u,urllib.error as e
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
render_config()
