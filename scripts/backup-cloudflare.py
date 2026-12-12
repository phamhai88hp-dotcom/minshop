"""Back up D1 minshop-db and the R2 buckets into the private minshop-backups bucket,
then prove the D1 backup restores into a throwaway database.

Read-only on production: the only writes go to minshop-backups and to a temporary
D1 database that is always deleted at the end. The repository is public, so this
script prints only counts, sizes and hashes - never row contents, keys or secrets.
"""
import gzip, hashlib, io, json, os, re, sqlite3, tarfile, sys, tempfile, time, urllib.error, urllib.parse, urllib.request as u

ACCOUNT = os.environ["CLOUDFLARE_ACCOUNT_ID"]
TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
DB_NAME = "minshop-db"
BACKUP_BUCKET = "minshop-backups"
SOURCE_BUCKETS = ["minshop-images", "minshop-files"]
BASE = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}"
STAMP = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
DAY = STAMP[:8]
SKIP_TABLES = {"_cf_KV", "_cf_METADATA", "sqlite_sequence", "sqlite_stat1", "d1_migrations_lock"}
FTS_SQL = ("CREATE VIRTUAL TABLE products_fts USING fts5(\n  name,\n  description,\n"
           "  content='products',\n  content_rowid='id'\n)")
report = {"stamp": STAMP, "steps": {}}


UNISTR = re.compile(r"\\\\|\\\+([0-9a-fA-F]{6})|\\U([0-9a-fA-F]{8})|\\u([0-9a-fA-F]{4})|\\([0-9a-fA-F]{4})")


def unistr(text):
    if text is None:
        return None
    def rep(m):
        if m.group(0) == "\\\\":
            return "\\"
        return chr(int(next(g for g in m.groups() if g), 16))
    return UNISTR.sub(rep, text)


def step(name, value):
    report["steps"][name] = value
    print(f"[{name}] {value}", flush=True)


def call(method, path, body=None, raw=None, headers=None, want_json=True):
    h = {"Authorization": "Bearer " + TOKEN}
    data = None
    if body is not None:
        data = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    if raw is not None:
        data = raw
    h.update(headers or {})
    req = u.Request(BASE + path, data=data, method=method, headers=h)
    try:
        with u.urlopen(req, timeout=120) as r:
            payload = r.read()
    except urllib.error.HTTPError as ex:
        codes = []
        try: codes = [e.get("code") for e in json.loads(ex.read()).get("errors", [])]
        except Exception: pass
        raise RuntimeError(f"Cloudflare API {method} {path.split('?')[0]} -> HTTP {ex.code} {codes}") from None
    if not want_json:
        return payload
    b = json.loads(payload)
    if not b.get("success", False):
        raise RuntimeError(f"Cloudflare API {method} {path.split('?')[0]} unsuccessful {[e.get('code') for e in b.get('errors', [])]}")
    return b


def d1_id(name):
    found = [d for d in call("GET", "/d1/database?" + urllib.parse.urlencode({"name": name}))["result"] if d["name"] == name]
    if len(found) != 1:
        raise RuntimeError(f"expected exactly one D1 named {name}, found {len(found)}")
    return found[0]["uuid"]


def d1_query(dbid, sql):
    return call("POST", f"/d1/database/{dbid}/query", {"sql": sql})["result"]


def put_backup(key, data, content_type="application/octet-stream"):
    path = f"/r2/buckets/{BACKUP_BUCKET}/objects/" + urllib.parse.quote(key, safe="/")
    call("PUT", path, raw=data, headers={"Content-Type": content_type}, want_json=False)


def gdrive_upload(files):
    """Copy the backup files into the owner's Google Drive (drive.file scope: the
    workflow only sees folders it created). Skipped when the secrets are absent."""
    cid, secret, refresh = (os.environ.get(k, "") for k in ("GDRIVE_CLIENT_ID", "GDRIVE_CLIENT_SECRET", "GDRIVE_REFRESH_TOKEN"))
    if not (cid and secret and refresh):
        step("gdrive", "skipped: GDRIVE_* secrets not configured")
        return
    form = urllib.parse.urlencode({"client_id": cid, "client_secret": secret, "refresh_token": refresh, "grant_type": "refresh_token"}).encode()
    try:
        with u.urlopen(u.Request("https://oauth2.googleapis.com/token", data=form), timeout=30) as r:
            access = json.load(r)["access_token"]
    except urllib.error.HTTPError as ex:
        raise RuntimeError(f"Google token refresh failed HTTP {ex.code}") from None
    api = "https://www.googleapis.com/drive/v3/files"
    auth = {"Authorization": "Bearer " + access}

    def g(method, url, body=None, raw=None, ctype=None):
        h = dict(auth)
        data = json.dumps(body).encode() if body is not None else raw
        if body is not None: h["Content-Type"] = "application/json"
        if ctype: h["Content-Type"] = ctype
        try:
            with u.urlopen(u.Request(url, data=data, method=method, headers=h), timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as ex:
            raise RuntimeError(f"Google Drive {method} -> HTTP {ex.code}") from None

    def folder(name, parent=None, marker=None):
        q = ["trashed = false", "mimeType = 'application/vnd.google-apps.folder'"]
        q.append(f"appProperties has {{ key='nt_backup' and value='{marker}' }}" if marker else f"name = '{name}'")
        if parent: q.append(f"'{parent}' in parents")
        found = g("GET", api + "?" + urllib.parse.urlencode({"q": " and ".join(q), "fields": "files(id)", "pageSize": "10"}))["files"]
        if len(found) > 1: raise RuntimeError("more than one backup folder in Drive; check manually")
        if found: return found[0]["id"]
        meta = {"name": name, "mimeType": "application/vnd.google-apps.folder"}
        if parent: meta["parents"] = [parent]
        if marker: meta["appProperties"] = {"nt_backup": marker}
        return g("POST", api + "?fields=id", meta)["id"]

    root = folder("NguyetThu - Sao luu", marker="root")
    target = folder(STAMP, parent=folder(DAY, parent=root))
    total = 0
    for name, data, ctype in files:
        boundary = "nt" + hashlib.sha256(data[:64] + name.encode()).hexdigest()[:24]
        meta = json.dumps({"name": name, "parents": [target]}).encode()
        body = (f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n").encode() + meta + \
               (f"\r\n--{boundary}\r\nContent-Type: {ctype}\r\n\r\n").encode() + data + f"\r\n--{boundary}--".encode()
        res = g("POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size",
                raw=body, ctype=f"multipart/related; boundary={boundary}")
        if int(res.get("size", -1)) != len(data): raise RuntimeError("Drive upload size mismatch")
        total += len(data)
    step("gdrive", {"files": len(files), "bytes": total, "folder": f"NguyetThu - Sao luu/{DAY}/{STAMP}"})


def table_order(con):
    tables = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND sql IS NOT NULL ORDER BY rowid")
              if r[0] not in SKIP_TABLES and not r[0].startswith("products_fts")]
    deps = {t: {r[2] for r in con.execute(f'PRAGMA foreign_key_list("{t}")') if r[2] != t and r[2] in tables} for t in tables}
    ordered = []
    while deps:
        ready = [t for t in tables if t in deps and not deps[t]]
        if not ready:
            raise RuntimeError("foreign key cycle between tables")
        for t in ready:
            ordered.append(t); deps.pop(t)
            for v in deps.values(): v.discard(t)
    return ordered


def insertable_columns(con, table):
    # hidden 2/3 = generated columns, which cannot be inserted.
    return [r[1] for r in con.execute(f'PRAGMA table_xinfo("{table}")') if r[6] in (0,)]


def row_fingerprint_sql(con, table):
    cols = insertable_columns(con, table)
    expr = "||','||".join(f'quote("{c}")' for c in cols)
    return f'SELECT {expr} AS r FROM "{table}" ORDER BY 1'


def fingerprint_rows(rows):
    h = hashlib.sha256()
    for r in rows: h.update(r.encode()); h.update(b"\n")
    return h.hexdigest()


def restore_statements(con, tables):
    """SQL that rebuilds the database in D1: tables, rows, indexes, views, FTS, then
    triggers last so restored rows do not fire stock/SKU side effects."""
    schema = {r[0]: r[1] for r in con.execute("SELECT name, sql FROM sqlite_master WHERE type='table'")}
    out = [schema[t] for t in tables]
    for t in tables:
        cols = insertable_columns(con, t)
        col_list = ",".join(f'"{c}"' for c in cols)
        vals = "||','||".join(f'quote("{c}")' for c in cols)
        for (literal,) in con.execute(f'SELECT {vals} FROM "{t}"'):
            out.append(f'INSERT INTO "{t}"({col_list}) VALUES({literal})')
    for kind in ("index", "view"):
        out += [r[0] for r in con.execute("SELECT sql FROM sqlite_master WHERE type=? AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid", (kind,))]
    out.append(FTS_SQL)
    out.append("INSERT INTO products_fts(products_fts) VALUES('rebuild')")
    out += [r[0] for r in con.execute("SELECT sql FROM sqlite_master WHERE type='trigger' AND sql IS NOT NULL ORDER BY rowid")]
    return out


def main():
    work = tempfile.mkdtemp(prefix="minshop-backup-")
    live = d1_id(DB_NAME)

    # 1. Record a Time Travel bookmark so this moment can also be restored in place.
    try:
        bm = call("GET", f"/d1/database/{live}/time_travel/bookmark")["result"].get("bookmark")
        step("time_travel_bookmark", bm)
    except RuntimeError as ex:
        step("time_travel_bookmark", f"unavailable: {ex}")

    # 2. Export (sqlite3-CLI compatible, needed because of the FTS5 virtual table).
    body = {"output_format": "polling", "dump_options": {"compatibility": "sqlite3_cli_only"}}
    signed = None
    for _ in range(60):
        res = call("POST", f"/d1/database/{live}/export", body)["result"]
        if res.get("status") == "error":
            raise RuntimeError("D1 export failed: " + str(res.get("error"))[:200])
        if res.get("status") == "complete" and res.get("result", {}).get("signed_url"):
            signed = res["result"]["signed_url"]; break
        if res.get("at_bookmark"):
            body = {**body, "current_bookmark": res["at_bookmark"]}
        time.sleep(2)
    if not signed:
        raise RuntimeError("D1 export did not complete in time")
    with u.urlopen(signed, timeout=300) as r:
        dump = r.read()
    dump_sha = hashlib.sha256(dump).hexdigest()
    step("d1_export", {"bytes": len(dump), "sha256": dump_sha})

    # 3. Load the dump locally and check it.
    dump_path = os.path.join(work, "dump.sql"); db_path = os.path.join(work, "minshop-db.sqlite")
    open(dump_path, "wb").write(dump)
    con = sqlite3.connect(db_path)
    # D1 dumps use unistr() (SQLite 3.50+); the runner's SQLite is older, so supply it.
    # Loading in-process also keeps parse errors (which echo row text) out of the public log.
    con.create_function("unistr", 1, unistr, deterministic=True)
    try:
        con.executescript(dump.decode("utf-8"))
    except sqlite3.Error as ex:
        raise RuntimeError("could not load the dump locally: " + type(ex).__name__ + " " + str(ex).split(":")[0]) from None
    con.commit()
    integrity = con.execute("PRAGMA integrity_check").fetchone()[0]
    if integrity != "ok":
        raise RuntimeError("local integrity_check failed")
    tables = table_order(con)
    local_counts = {t: con.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables}
    local_fp = {t: fingerprint_rows([r[0] for r in con.execute(row_fingerprint_sql(con, t))]) for t in tables}
    live_counts = {}
    for t in tables:
        live_counts[t] = d1_query(live, f'SELECT count(*) AS n FROM "{t}"')[0]["results"][0]["n"]
    drift = {t: [local_counts[t], live_counts[t]] for t in tables if local_counts[t] != live_counts[t]}
    step("local_load", {"integrity": integrity, "tables": len(tables), "rows": sum(local_counts.values()),
                        "live_drift_since_export": drift})

    # 4. Store the backup files before the drill, so a drill failure still leaves a backup.
    prefix = f"d1/{DAY}/{STAMP}/"
    drive_files = [("minshop-db.sqlite3cli.sql.gz", gzip.compress(dump), "application/gzip")]
    put_backup(prefix + drive_files[0][0], drive_files[0][1], "application/gzip")
    con.close()
    drive_files.append(("minshop-db.sqlite.gz", gzip.compress(open(db_path, "rb").read()), "application/gzip"))
    put_backup(prefix + drive_files[1][0], drive_files[1][1], "application/gzip")
    con = sqlite3.connect(db_path)
    step("d1_backup_stored", prefix)

    # 5. Restore drill into a throwaway D1, then compare every table.
    drill_name = f"minshop-restore-drill-{STAMP.lower()}"
    drill = None
    try:
        drill = call("POST", "/d1/database", {"name": drill_name, "primary_location_hint": "apac"})["result"]["uuid"]
        statements = restore_statements(con, tables)
        batch, size, sent = [], 0, 0
        def flush():
            nonlocal batch, size, sent
            if batch:
                d1_query(drill, ";\n".join(batch)); sent += len(batch); batch, size = [], 0
        for s in statements:
            if size + len(s) > 80_000: flush()
            batch.append(s); size += len(s)
        flush()
        try:
            seq = list(con.execute("SELECT name, seq FROM sqlite_sequence"))
            d1_query(drill, ";\n".join(f"UPDATE sqlite_sequence SET seq={int(n)} WHERE name='{t}'" for t, n in seq if t in tables))
            seq_note = f"restored {len(seq)}"
        except Exception as ex:
            seq_note = f"not restored ({str(ex)[:80]})"
        mismatches = []
        for t in tables:
            rows = d1_query(drill, row_fingerprint_sql(con, t))[0]["results"]
            fp = fingerprint_rows([r["r"] for r in rows])
            if len(rows) != local_counts[t] or fp != local_fp[t]:
                mismatches.append(t)
        fts = d1_query(drill, "SELECT count(*) AS n FROM products_fts")[0]["results"][0]["n"]
        step("restore_drill", {"statements": sent, "tables_matching": len(tables) - len(mismatches),
                               "tables_mismatched": mismatches, "fts_rows": fts, "autoincrement": seq_note})
        if mismatches:
            raise RuntimeError("restore drill mismatch")
    finally:
        if drill:
            call("DELETE", f"/d1/database/{drill}")
            step("restore_drill_cleanup", "temporary database deleted")

    # 6. Copy R2 objects (copy only, never delete) with a manifest.
    r2_manifest = {}
    for bucket in SOURCE_BUCKETS:
        objects, cursor = [], None
        while True:
            q = {"per_page": 1000}
            if cursor: q["cursor"] = cursor
            b = call("GET", f"/r2/buckets/{bucket}/objects?" + urllib.parse.urlencode(q))
            objects += b["result"]
            cursor = (b.get("result_info") or {}).get("cursor")
            if not (b.get("result_info") or {}).get("is_truncated") or not cursor: break
        entries, total, archive = [], 0, io.BytesIO()
        tar = tarfile.open(fileobj=archive, mode="w:gz")
        for o in objects:
            key = o["key"]
            data = call("GET", f"/r2/buckets/{bucket}/objects/" + urllib.parse.quote(key, safe="/"), want_json=False)
            if len(data) != int(o.get("size", len(data))):
                raise RuntimeError(f"size mismatch in {bucket}")
            put_backup(f"r2/{DAY}/{STAMP}/{bucket}/{key}", data, o.get("http_metadata", {}).get("contentType") or "application/octet-stream")
            info = tarfile.TarInfo(key); info.size = len(data); tar.addfile(info, io.BytesIO(data))
            entries.append({"key": key, "size": len(data), "etag": o.get("etag"), "sha256": hashlib.sha256(data).hexdigest()})
            total += len(data)
        tar.close()
        drive_files.append((f"r2-{bucket}.tar.gz", archive.getvalue(), "application/gzip"))
        # Also kept in R2 so the Worker can mirror one archive to Drive within its subrequest budget.
        put_backup(f"archives/{DAY}/{STAMP}/r2-{bucket}.tar.gz", archive.getvalue(), "application/gzip")
        r2_manifest[bucket] = entries
        step(f"r2_copy_{bucket}", {"objects": len(entries), "bytes": total})
    media_keys = {r[0] for r in con.execute("SELECT image_key FROM media")}
    image_keys = {e["key"] for e in r2_manifest["minshop-images"]}
    step("r2_vs_d1_media", {"media_rows": len(media_keys), "missing_in_r2": len(media_keys - image_keys),
                            "r2_not_in_media": len(image_keys - media_keys)})

    manifest = {**report, "d1": {"database": DB_NAME, "dump_sha256": dump_sha, "row_counts": local_counts,
                                 "table_sha256": local_fp}, "r2": r2_manifest}
    manifest_bytes = json.dumps(manifest, indent=1).encode()
    put_backup(f"manifests/{STAMP}.json", manifest_bytes, "application/json")
    step("manifest", f"manifests/{STAMP}.json")
    drive_files.append(("manifest.json", manifest_bytes, "application/json"))
    gdrive_upload(drive_files)
    print("BACKUP OK", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:
        print("BACKUP FAILED:", str(ex)[:300], flush=True)
        sys.exit(1)
