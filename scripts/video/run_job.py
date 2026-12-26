"""Takes queued video jobs from D1 and builds them (GitHub Actions: dung-video.yml).

Uses only the Cloudflare token the backup/deploy workflows already have: D1 via
the REST query API, R2 via the REST object API. No new secret.

The repository is PUBLIC, so this prints only job numbers and pass/fail counts,
and nothing is uploaded as a workflow artifact: the video goes straight to the
private FILES bucket (never served by /images/*).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request as u
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_video as bv  # noqa: E402

ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
BASE = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}"
DB_NAME = "minshop-db"
IMAGES, FILES = "minshop-images", "minshop-files"
WORK = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "nt-video"
MAX_JOBS = 3
STALE_MIN = 60

MEDIA_KEY = re.compile(r"^media/[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(webp|jpe?g|png|mp4)$")
INPUT_KEY = re.compile(r"^video-input/[A-Za-z0-9_-]{8,40}/(voice|music)-[0-9a-f]{12}\.(mp3|m4a|wav|aac|ogg)$")


def call(method: str, path: str, body=None, raw: bytes | None = None, ctype: str | None = None, want_json=True):
    h = {"Authorization": "Bearer " + TOKEN}
    data = None
    if body is not None:
        data, h["Content-Type"] = json.dumps(body).encode(), "application/json"
    if raw is not None:
        data = raw
        if ctype:
            h["Content-Type"] = ctype
    req = u.Request(BASE + path, data=data, method=method, headers=h)
    for attempt in range(3):
        try:
            with u.urlopen(req, timeout=180) as r:
                payload = r.read()
            break
        except urllib.error.HTTPError as ex:
            if ex.code >= 500 and attempt < 2:
                time.sleep(3 * (attempt + 1))
                continue
            raise RuntimeError(f"Cloudflare API {method} {path.split('?')[0].split('/objects/')[0]} -> HTTP {ex.code}") from None
    if not want_json:
        return payload
    b = json.loads(payload)
    if not b.get("success", False):
        raise RuntimeError(f"Cloudflare API {method} unsuccessful")
    return b


_DB = None


def sql(query: str, *params):
    global _DB
    if _DB is None:
        found = [d for d in call("GET", "/d1/database?" + urllib.parse.urlencode({"name": DB_NAME}))["result"] if d["name"] == DB_NAME]
        if len(found) != 1:
            raise RuntimeError("D1 not found")
        _DB = found[0]["uuid"]
    res = call("POST", f"/d1/database/{_DB}/query", {"sql": query, "params": list(params)})["result"]
    return res[0].get("results", []) if res else []


def r2_get(bucket: str, key: str, dest: Path) -> Path:
    dest.write_bytes(call("GET", f"/r2/buckets/{bucket}/objects/" + urllib.parse.quote(key, safe="/"), want_json=False))
    return dest


def r2_put(bucket: str, key: str, data: bytes, ctype: str) -> None:
    call("PUT", f"/r2/buckets/{bucket}/objects/" + urllib.parse.quote(key, safe="/"), raw=data, ctype=ctype, want_json=False)


def finish(job_id: int, state: str, message: str, report: dict | None = None, **cols) -> None:
    sets = ["state=?", "message=?", "qc=?", "finished_at=datetime('now')", "updated_at=datetime('now')"]
    vals: list = [state, message[:500], json.dumps(report, ensure_ascii=False) if report else None]
    for k, v in cols.items():
        sets.append(f"{k}=?")
        vals.append(v)
    # Only the running claim may be finished (Hải may have deleted/re-queued it meanwhile).
    sql(f"UPDATE nt_video_jobs SET {', '.join(sets)} WHERE id=? AND state='running'", *vals, job_id)


def one_job() -> bool:
    rows = sql("UPDATE nt_video_jobs SET state='running', attempts=attempts+1, claimed_at=datetime('now'), updated_at=datetime('now') "
               "WHERE id=(SELECT id FROM nt_video_jobs WHERE state='queued' ORDER BY id LIMIT 1) AND state='queued' "
               "RETURNING id, public_id, script, voice, captions, sources, voice_key, music_key")
    if not rows:
        return False
    j = rows[0]
    jid, pub = int(j["id"]), str(j["public_id"])
    print(f"Video #{jid}: bắt đầu")
    work = WORK / pub
    bv.cleanup(work)
    work.mkdir(parents=True)
    try:
        if not re.fullmatch(r"[A-Za-z0-9_-]{8,40}", pub):
            raise bv.BuildError("Mã video không hợp lệ.")
        try:
            items = json.loads(j["sources"])
            assert isinstance(items, list)
        except Exception:
            raise bv.BuildError("Danh sách ảnh/clip hỏng. Tạo lại video.") from None
        sources = []
        for i, it in enumerate(items[: bv.MAX_SOURCES]):
            key, kind = str(it.get("key", "")), it.get("kind")
            if kind not in ("image", "clip") or not MEDIA_KEY.fullmatch(key):
                raise bv.BuildError("Có ảnh/clip không hợp lệ trong danh sách. Tạo lại video.")
            ext = key.rsplit(".", 1)[1]
            label = str(it.get("label") or ("Clip" if kind == "clip" else "Ảnh") + f" {i + 1}")[:40]
            try:
                p = r2_get(IMAGES, key, work / f"src{i}.{ext}")
            except RuntimeError:
                raise bv.BuildError(f"{label} không còn trong thư viện ảnh. Tạo lại video.") from None
            sources.append(bv.Source(kind, p, label))
        voice_path = music_path = None
        for col in ("voice_key", "music_key"):
            key = j.get(col)
            if not key:
                continue
            if not INPUT_KEY.fullmatch(key) or not key.startswith(f"video-input/{pub}/"):
                raise bv.BuildError("File âm thanh tải lên không hợp lệ. Tạo lại video.")
            p = r2_get(FILES, key, work / Path(key).name)
            if col == "voice_key":
                voice_path = p
            else:
                music_path = p
        job = bv.Job(script=j["script"], sources=sources, voice=j["voice"], voice_path=voice_path,
                     music_path=music_path, captions=bool(j["captions"]))
        out = work / "out.mp4"
        try:
            rep = bv.build(job, work / "build", out)
        except bv.BuildError as err:
            rep_obj = getattr(err, "report", None)
            finish(jid, "qc_failed", str(err), rep_obj.to_json() if rep_obj else None)
            print(f"Video #{jid}: dừng ở bước kiểm")
            return True
        data = out.read_bytes()
        sha = hashlib.sha256(data).hexdigest()[:12]
        key = f"video-drafts/{pub}/{sha}.mp4"
        r2_put(FILES, key, data, "video/mp4")
        poster = work / "poster.jpg"
        bv.sh(["ffmpeg", "-v", "error", "-y", "-ss", "1.5", "-i", str(out), "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", str(poster)])
        pkey = f"video-drafts/{pub}/{sha}.jpg"
        r2_put(FILES, pkey, poster.read_bytes(), "image/jpeg")
        failed = [c for c in rep.checks if not c.ok]
        state = "review" if rep.passed else "qc_failed"
        msg = ("Đạt " + str(len(rep.checks)) + " phép kiểm. Xem video rồi bấm Duyệt hoặc Bỏ."
               if rep.passed else f"Không đạt {len(failed)}/{len(rep.checks)} phép kiểm: " + "; ".join(c.label for c in failed[:4]) + ".")
        finish(jid, state, msg, rep.to_json(), video_key=key, poster_key=pkey, bytes=len(data),
               duration_ms=int(rep.duration * 1000))
        print(f"Video #{jid}: {'đạt' if rep.passed else 'không đạt'} ({len(rep.checks) - len(failed)}/{len(rep.checks)})")
    except bv.BuildError as err:
        finish(jid, "qc_failed", str(err))
        print(f"Video #{jid}: dừng")
    except Exception as err:  # noqa: BLE001
        # Public log: the type only, never the message (it can hold URLs/keys).
        print(f"Video #{jid}: lỗi máy dựng ({type(err).__name__})")
        if os.environ.get("NT_DEBUG"):
            traceback.print_exc(limit=0, file=sys.stdout)
        try:
            finish(jid, "error", "Máy dựng gặp lỗi kỹ thuật (" + type(err).__name__ + "). Bấm Làm lại; nếu lặp lại, báo cho Claude.")
        except Exception:  # noqa: BLE001
            pass
    finally:
        bv.cleanup(work)
    return True


def main() -> int:
    if not (ACCOUNT and TOKEN):
        print("Thiếu khoá Cloudflare trong GitHub secrets.")
        return 1
    try:
        # A run that died mid-way (runner lost) leaves the claim behind.
        sql("UPDATE nt_video_jobs SET state='error', message=?, updated_at=datetime('now') "
            f"WHERE state='running' AND claimed_at < datetime('now','-{STALE_MIN} minutes')",
            "Máy dựng bị dừng giữa chừng. Bấm Làm lại.")
    except RuntimeError:
        print("Chưa có bảng video (web chưa cập nhật).")
        return 0
    done = 0
    while done < MAX_JOBS and one_job():
        done += 1
    print(f"Xong {done} video.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
