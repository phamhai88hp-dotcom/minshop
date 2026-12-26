"""Nguyệt Thư video builder: cut, join, mix sound and narrate. Nothing generated.

Hải (2026-12-23): "App chỉ cắt-ghép-phối âm thanh-đọc lời", sources are the
product's own approved photos and short clips, free services only, and a strict
gate on both picture and sound before anything reaches him for approval.

So this file never invents pixels: each photo is shown whole (fitted inside the
frame, never cropped) over a blurred copy of itself, with a slow 6 % zoom;
clips are trimmed and fitted the same way. The narration is the text Hải
approved in Admin, read by a free voice (Microsoft Edge's online voices, an
unofficial service that can stop at any time) or his own recording.

The gate (qc_*) measures; it never guesses at "beauty". Every check returns its
measured value and limit, so a failure says exactly what to fix. A job that
fails any check is not offered for approval.

Pure command-line tools: ffmpeg/ffprobe, numpy, opencv, edge-tts, faster-whisper.
Runs on a GitHub Actions runner (scripts/video/run_job.py) and in the CI
self-test (scripts/video/self_test.py). No network except the voice and the
one-time download of the speech-recognition model.
"""
from __future__ import annotations

import asyncio
import json
import math
import os
import re
import shutil
import subprocess
import unicodedata
from dataclasses import dataclass, field, asdict
from pathlib import Path

W, H, FPS = 1080, 1920, 30
XFADE = 0.4            # cross-fade between shots (s)
LEAD, TAIL = 0.4, 1.2  # picture before the voice starts / after it ends (s)
IMG_MIN, IMG_MAX = 2.0, 7.0
CLIP_MIN, CLIP_MAX = 2.0, 6.0
MAX_SOURCES = 10
MAX_SCRIPT_CHARS = 700
VOICES = {"vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"}

# --- limits of the gate (measured values are kept in the report) -------------
LIMITS = {
    "src_short_side": 600,      # px, shortest side of a photo/clip
    "src_sharp": 25.0,          # 90th-percentile tile Laplacian variance (long side 1080)
    "src_luma": (40.0, 235.0),  # mean brightness 0-255
    "src_contrast": 12.0,       # std of brightness
    "src_aspect": (0.4, 2.5),
    "out_sharp": 20.0,          # same metric on the product area of output frames
    "out_luma": (35.0, 235.0),
    "duration": (8.0, 90.0),    # s
    "av_sync": 0.25,            # |video - audio| s
    "black": 0.3,               # longest black run allowed (s)
    "freeze": 3.0,              # longest frozen run allowed (s)
    "lufs": (-16.0, -12.0),     # integrated loudness (target -14, TikTok/Reels)
    "true_peak": -1.0,          # dBTP
    "clip_ratio": 1e-4,         # share of samples at full scale
    "gap": 1.6,                 # longest silence inside the narration (s); Edge pauses ~1 s between sentences
    "cer": 0.15,                # character error of what is heard vs the script
    "missing_run": 20,          # longest run of script letters not heard
    "extra_run": 25,            # longest run of heard letters not in the script
    "max_mb": 60,
}


class BuildError(Exception):
    """A problem Hải can act on; message is plain Vietnamese."""


@dataclass
class Check:
    key: str
    ok: bool
    label: str       # what was checked, Vietnamese
    value: str = ""
    limit: str = ""
    fix: str = ""    # what to do when it fails

    def __post_init__(self):
        self.ok = bool(self.ok)


@dataclass
class Report:
    checks: list[Check] = field(default_factory=list)
    duration: float = 0.0
    shots: list[dict] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)

    def add(self, *a, **k):
        c = Check(*a, **k)
        self.checks.append(c)
        return c

    @property
    def passed(self) -> bool:
        return bool(self.checks) and all(c.ok for c in self.checks)

    def to_json(self) -> dict:
        return {"passed": self.passed, "duration": round(self.duration, 2),
                "checks": [asdict(c) for c in self.checks], "shots": self.shots, "dropped": self.dropped}


# --- small helpers ------------------------------------------------------------
def sh(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode != 0:
        tail = (r.stderr or "")[-600:]
        raise RuntimeError(f"{Path(cmd[0]).name} failed: {tail}")
    return r


def probe(path: Path) -> dict:
    r = sh(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)])
    return json.loads(r.stdout)


def vstream(info: dict) -> dict | None:
    return next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)


def astream(info: dict) -> dict | None:
    return next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)


def duration_of(path: Path) -> float:
    info = probe(path)
    d = info.get("format", {}).get("duration")
    if d in (None, "N/A"):
        s = vstream(info) or astream(info) or {}
        d = s.get("duration", 0)
    return float(d or 0)


def _cv():
    import cv2  # noqa: deferred so the module imports without opencv
    import numpy as np
    return cv2, np


def read_gray(path: Path):
    cv2, np = _cv()
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if img is None:
        # webp/heic oddities: let ffmpeg decode to png first
        tmp = path.with_suffix(".decoded.png")
        sh(["ffmpeg", "-v", "error", "-y", "-i", str(path), "-frames:v", "1", str(tmp)])
        img = cv2.imread(str(tmp), cv2.IMREAD_COLOR)
    if img is None:
        raise BuildError(f"Không đọc được ảnh {path.name}.")
    return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)


def sharpness(gray) -> float:
    """90th percentile of per-tile Laplacian variance, long side scaled to 1080.

    Product photos are mostly plain background, so a whole-image average calls
    sharp photos blurry. The sharpest tiles are where the vase's edges are.
    """
    cv2, np = _cv()
    h, w = gray.shape[:2]
    s = 1080 / max(h, w)
    if abs(s - 1) > 0.01:
        gray = cv2.resize(gray, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    lap = cv2.Laplacian(gray, cv2.CV_64F)
    h, w = lap.shape
    th, tw = max(8, h // 8), max(8, w // 8)
    vals = [lap[y:y + th, x:x + tw].var() for y in range(0, h - th + 1, th) for x in range(0, w - tw + 1, tw)]
    return float(np.percentile(vals, 90)) if vals else 0.0


def luma_stats(gray) -> tuple[float, float]:
    return float(gray.mean()), float(gray.std())


# --- sources --------------------------------------------------------------------
@dataclass
class Source:
    kind: str      # 'image' | 'clip'
    path: Path
    label: str     # shown in the report, e.g. "Ảnh 2"
    width: int = 0
    height: int = 0
    length: float = 0.0  # clip seconds


def check_sources(sources: list[Source], work: Path, report: Report) -> list[Source]:
    """Measures every photo/clip. Any failure stops the job (nothing is skipped silently)."""
    if not sources:
        raise BuildError("Sản phẩm chưa có ảnh hay clip đã duyệt. Nạp ảnh ở mục Nạp ảnh gốc trước.")
    if len(sources) > MAX_SOURCES:
        raise BuildError(f"Chọn tối đa {MAX_SOURCES} ảnh/clip cho một video.")
    lo, hi = LIMITS["src_luma"]
    for i, s in enumerate(sources):
        info = probe(s.path)
        v = vstream(info)
        if not v:
            report.add(f"src{i}_decode", False, f"{s.label}: đọc được file", "không đọc được", "", "Xoá file này khỏi danh sách hoặc nạp lại.")
            continue
        s.width, s.height = int(v.get("width", 0)), int(v.get("height", 0))
        short = min(s.width, s.height)
        report.add(f"src{i}_size", short >= LIMITS["src_short_side"], f"{s.label}: độ phân giải",
                   f"{s.width}×{s.height}", f"cạnh ngắn ≥ {LIMITS['src_short_side']} px",
                   "Ảnh/clip quá nhỏ. Nạp bản gốc to hơn.")
        aspect = s.width / s.height if s.height else 0
        a0, a1 = LIMITS["src_aspect"]
        report.add(f"src{i}_aspect", a0 <= aspect <= a1, f"{s.label}: tỉ lệ khung", f"{aspect:.2f}", f"{a0}–{a1}",
                   "Khung quá dẹt. Dùng ảnh/clip khác.")
        frames: list[Path] = []
        if s.kind == "clip":
            s.length = duration_of(s.path)
            report.add(f"src{i}_len", s.length >= CLIP_MIN + 0.2, f"{s.label}: độ dài clip", f"{s.length:.1f} s",
                       f"≥ {CLIP_MIN + 0.2:.1f} s", "Clip quá ngắn. Bỏ clip này hoặc quay dài hơn.")
            for k, t in enumerate((0.25, 0.5, 0.75)):
                f = work / f"src{i}_{k}.png"
                sh(["ffmpeg", "-v", "error", "-y", "-ss", f"{max(0.0, s.length * t):.2f}", "-i", str(s.path), "-frames:v", "1", str(f)])
                if f.exists():
                    frames.append(f)
        else:
            frames = [s.path]
        if not frames:
            report.add(f"src{i}_decode", False, f"{s.label}: đọc được hình", "không lấy được khung hình", "", "Nạp lại file này.")
            continue
        sharp = min(sharpness(read_gray(f)) for f in frames)
        lum = [luma_stats(read_gray(f)) for f in frames]
        mean = min(m for m, _ in lum), max(m for m, _ in lum)
        con = min(c for _, c in lum)
        report.add(f"src{i}_sharp", sharp >= LIMITS["src_sharp"], f"{s.label}: độ nét", f"{sharp:.0f}",
                   f"≥ {LIMITS['src_sharp']:.0f}", "Hình bị mờ/rung. Chụp lại hoặc bỏ khỏi danh sách.")
        report.add(f"src{i}_light", mean[0] >= lo and mean[1] <= hi, f"{s.label}: độ sáng",
                   f"{mean[0]:.0f}" if mean[0] == mean[1] else f"{mean[0]:.0f}–{mean[1]:.0f}", f"{lo:.0f}–{hi:.0f}",
                   "Hình quá tối hoặc cháy sáng. Chụp lại chỗ đủ sáng.")
        report.add(f"src{i}_contrast", con >= LIMITS["src_contrast"], f"{s.label}: độ tương phản", f"{con:.0f}",
                   f"≥ {LIMITS['src_contrast']:.0f}", "Hình bệt, gần như một màu. Dùng ảnh khác.")
    if not report.passed:
        raise BuildError("Có ảnh/clip nguồn không đạt. Xem từng dòng bên dưới.")
    return sources


# --- narration ------------------------------------------------------------------
@dataclass
class Narration:
    audio: Path
    length: float
    cues: list[tuple[float, float, str]]  # (start, end, text) relative to voice start
    engine: str


def tts_edge(text: str, voice: str, out: Path, rate: str = "-5%") -> Narration:
    """Microsoft Edge online voice (free, unofficial, no key). Can stop working any day."""
    import edge_tts

    async def go():
        com = edge_tts.Communicate(text, voice, rate=rate, boundary="SentenceBoundary")
        cues = []
        with open(out, "wb") as fh:
            async for ch in com.stream():
                if ch["type"] == "audio":
                    fh.write(ch["data"])
                elif ch["type"] in ("SentenceBoundary", "WordBoundary"):
                    st = ch["offset"] / 1e7
                    cues.append((st, st + ch["duration"] / 1e7, ch["text"]))
        return cues

    try:
        cues = asyncio.run(go())
    except Exception as err:  # noqa: BLE001
        raise BuildError("Giọng đọc miễn phí của Microsoft đang không dùng được (" + type(err).__name__ +
                         "). Bấm Làm lại sau ít phút, hoặc tải lên file lời đọc anh tự thu.") from err
    if not out.exists() or out.stat().st_size < 2000:
        raise BuildError("Giọng đọc không trả về âm thanh. Bấm Làm lại sau ít phút.")
    return Narration(out, duration_of(out), cues, "edge:" + voice)


def voice_file(path: Path) -> Narration:
    """Hải's own recording: used as is; captions are left off (no timing to trust)."""
    length = duration_of(path)
    if length < 2:
        raise BuildError("File lời đọc quá ngắn hoặc không đọc được.")
    return Narration(path, length, [], "file")


# --- captions -------------------------------------------------------------------
def split_caption(text: str, limit: int = 44) -> list[str]:
    words, out, cur = text.split(), [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > limit:
            out.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
        if cur.endswith((",", ";", ":")) and len(cur) >= limit * 0.6:
            out.append(cur)
            cur = ""
    if cur:
        out.append(cur)
    return out


def build_cues(cues: list[tuple[float, float, str]]) -> list[tuple[float, float, str]]:
    """Sentence timings → on-screen chunks of ≤ 2 lines, time shared by length."""
    out = []
    for st, en, text in cues:
        parts = split_caption(" ".join(text.split()))
        total = sum(len(p) for p in parts) or 1
        t = st
        for p in parts:
            d = (en - st) * len(p) / total
            out.append((t, t + d, p))
            t += d
    return out


def ass_time(t: float) -> str:
    cs = max(0, round(t * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def write_ass(cues: list[tuple[float, float, str]], offset: float, path: Path, font: str = "DejaVu Sans") -> None:
    head = (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Cap,{font},56,&H00FFFFFF,&H00FFFFFF,&H00202020,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,90,90,430,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = []
    for st, en, text in cues:
        safe = re.sub(r"[{}\\]", "", text)
        lines.append(f"Dialogue: 0,{ass_time(st + offset)},{ass_time(en + offset)},Cap,,0,0,0,,{safe}")
    path.write_text(head + "\n".join(lines) + "\n", encoding="utf-8")


# --- timeline -------------------------------------------------------------------
def plan_shots(sources: list[Source], total: float) -> tuple[list[tuple[Source, float]], list[str]]:
    """Seconds per shot so the picture exactly covers `total`. Clips keep their own
    pace; photos share the rest. Too many shots for a short voice → the last ones
    are left out (and named in the report)."""
    use, dropped = list(sources), []
    while use:
        n = len(use)
        need = total + XFADE * (n - 1)
        clip_d = [min(s.length - 0.2, CLIP_MAX) for s in use if s.kind == "clip"]
        n_img = sum(1 for s in use if s.kind == "image")
        rest = need - sum(clip_d)
        if n_img:
            per = rest / n_img
            if per < IMG_MIN and n > 1:
                dropped.insert(0, use.pop().label)
                continue
            if per > IMG_MAX:
                have = sum(clip_d) + IMG_MAX * n_img - XFADE * (n - 1)
                raise BuildError(f"Video cần {total:.0f} giây hình nhưng ảnh/clip đã chọn chỉ đủ khoảng {have:.0f} giây. "
                                 "Chọn thêm ảnh/clip hoặc rút ngắn lời đọc.")
            return [(s, per if s.kind == "image" else min(s.length - 0.2, CLIP_MAX)) for s in use], dropped
        if rest > 0.05:
            raise BuildError(f"Video cần {total:.0f} giây hình nhưng clip đã chọn chỉ đủ {sum(clip_d) - XFADE * (n - 1):.0f} giây. "
                             "Chọn thêm ảnh/clip hoặc rút ngắn lời đọc.")
        last = clip_d[-1] + rest
        if last < CLIP_MIN and n > 1:
            dropped.insert(0, use.pop().label)
            continue
        shots = [(s, d) for s, d in zip(use, clip_d)]
        shots[-1] = (shots[-1][0], max(CLIP_MIN, last))
        return shots, dropped
    raise BuildError("Không xếp được ảnh/clip vào video.")


def render_image(src: Path, secs: float, zoom_in: bool, out: Path, work: Path) -> None:
    canvas = work / (out.stem + "_canvas.png")
    # Supersampled 2× canvas: the zoom then moves in half-pixel steps (no shimmer).
    sh(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-filter_complex",
        "[0]format=rgb24,split[a][b];"
        "[a]scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,boxblur=40:3,eq=brightness=-0.05:saturation=0.85[bg];"
        "[b]scale=1944:3456:force_original_aspect_ratio=decrease:flags=lanczos[fg];"
        "[bg][fg]overlay=(W-w)/2:(H-h)/2", "-frames:v", "1", str(canvas)])
    n = max(2, round(secs * FPS))
    z = f"1+0.06*on/{n - 1}" if zoom_in else f"1.06-0.06*on/{n - 1}"
    sh(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", str(canvas), "-vf",
        f"zoompan=z='{z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={n}:s={W}x{H}:fps={FPS},format=yuv420p,setsar=1",
        "-frames:v", str(n), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-an", str(out)])


def render_clip(src: Path, secs: float, out: Path) -> None:
    sh(["ffmpeg", "-v", "error", "-y", "-ss", "0.1", "-t", f"{secs:.3f}", "-i", str(src), "-filter_complex",
        f"[0]fps={FPS},format=rgb24,split[a][b];"
        f"[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},boxblur=30:3,eq=brightness=-0.05:saturation=0.85[bg];"
        f"[b]scale={W}:{H}:force_original_aspect_ratio=decrease:flags=lanczos[fg];"
        "[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p,setsar=1",
        "-frames:v", str(max(2, round(secs * FPS))), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-an", str(out)])


def join_shots(parts: list[tuple[Path, float]], ass: Path | None, out: Path) -> None:
    cmd = ["ffmpeg", "-v", "error", "-y"]
    for p, _ in parts:
        cmd += ["-i", str(p)]
    fl, last, t = [], "0:v", parts[0][1]
    for i in range(len(parts)):
        fl.append(f"[{i}:v]settb=AVTB,fps={FPS},format=yuv420p[s{i}]")
    last = "s0"
    for i in range(1, len(parts)):
        off = t - XFADE
        fl.append(f"[{last}][s{i}]xfade=transition=fade:duration={XFADE}:offset={off:.3f}[x{i}]")
        last = f"x{i}"
        t = off + parts[i][1]
    tail = f"[{last}]" + (f"ass={ass.name}" if ass else "null") + "[v]"
    fl.append(tail)
    cmd += ["-filter_complex", ";".join(fl), "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", str(out)]
    sh(cmd, cwd=str(ass.parent) if ass else None)


def mix_audio(voice: Path, total: float, music: Path | None, out: Path, work: Path) -> None:
    """Voice starts after LEAD; music (if any) ducks under it and fades out. Then -14 LUFS, two passes."""
    raw = work / "mix_raw.wav"
    delay = int(LEAD * 1000)
    if music:
        fc = (f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={delay}|{delay},apad,atrim=0:{total:.3f},asplit[v1][v2];"
              f"[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.22,atrim=0:{total:.3f},"
              f"afade=t=in:d=0.8,afade=t=out:st={max(0.0, total - 1.5):.3f}:d=1.5[m];"
              "[m][v2]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=500[duck];"
              "[v1][duck]amix=inputs=2:duration=first:normalize=0[a]")
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(voice), "-stream_loop", "-1", "-i", str(music)]
    else:
        fc = f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={delay}|{delay},apad,atrim=0:{total:.3f}[a]"
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(voice)]
    sh(cmd + ["-filter_complex", fc, "-map", "[a]", "-c:a", "pcm_s16le", str(raw)])
    m = loudness(raw, target=True)
    sh(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-af",
        "loudnorm=I=-14:TP=-1.5:LRA=11:linear=true:"
        f"measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:"
        f"offset={m['target_offset']},aresample=48000",
        "-c:a", "pcm_s16le", str(out)])


def loudness(path: Path, target: bool = False) -> dict:
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af",
                        "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", r.stderr, re.S)
    if not m:
        raise RuntimeError("loudness measure failed")
    return json.loads(m.group(0))


def encode(video: Path, audio: Path, out: Path) -> None:
    sh(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-i", str(audio), "-map", "0:v", "-map", "1:a",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-r", str(FPS), "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-shortest", "-movflags", "+faststart", str(out)])


# --- speech check ---------------------------------------------------------------
_DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"]


def _vi3(n: int, full: bool) -> list[str]:
    h, t, u = n // 100, n // 10 % 10, n % 10
    w = []
    if h or full:
        w += [_DIGITS[h], "trăm"]
    if t == 0:
        if u and (h or full):
            w.append("linh")
    elif t == 1:
        w.append("mười")
    else:
        w += [_DIGITS[t], "mươi"]
    if u:
        w.append("mốt" if u == 1 and t > 1 else "lăm" if u == 5 and t > 0 else "tư" if u == 4 and t > 1 else _DIGITS[u])
    return w


def vi_number(n: int) -> str:
    """Integer as Vietnamese words (for comparing a heard '30' with a written 'ba mươi')."""
    if n == 0:
        return "không"
    groups, out = [], []
    while n:
        groups.append(n % 1000)
        n //= 1000
    names = ["", "nghìn", "triệu", "tỷ"]
    for i in range(len(groups) - 1, -1, -1):
        g = groups[i]
        if g:
            out += _vi3(g, full=i < len(groups) - 1)
            if names[i]:
                out.append(names[i])
    return " ".join(out)


_UNITS = [(r"\bcm\b", " xen ti met "), (r"\bmm\b", " mi li met "), (r"\bkg\b", " ki lo gam "), (r"%", " phan tram ")]
_ALIASES = [("centimet", "xentimet"), ("xangtimet", "xentimet"), ("xantimet", "xentimet"), ("santimet", "xentimet"),
            ("milimet", "milimet"), ("kilogam", "kilogam"), ("kilo", "kilogam")]


def normalize_speech(text: str) -> str:
    """Letters only, no tones, numbers as words: tones are what speech recognition
    gets wrong most on Vietnamese, while what this check must catch is a missing,
    garbled or cut-off sentence."""
    t = unicodedata.normalize("NFC", text.lower())
    t = re.sub(r"(\d+)[.,](\d+)", lambda m: f"{m.group(1)} phẩy {m.group(2)}", t)
    t = re.sub(r"\d+", lambda m: " " + vi_number(int(m.group(0)[:12])) + " ", t)
    t = t.replace("đ", "d")
    t = "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")
    for pat, rep in _UNITS:
        t = re.sub(pat, rep, t)
    t = re.sub(r"[^a-z]", "", t)
    for a, b in _ALIASES:
        t = t.replace(a, b)
    return t


def align(ref: str, hyp: str) -> tuple[float, int, int, str]:
    """Character edit distance with the longest run of missing / extra letters."""
    n, m = len(ref), len(hyp)
    if n == 0:
        return (1.0 if m else 0.0), 0, m, ""
    prev = list(range(m + 1))
    back = [bytearray(m + 1)]  # 0 diag, 1 del (ref letter not heard), 2 ins
    back[0][1:] = bytes([2]) * m
    for i in range(1, n + 1):
        cur = [i] + [0] * m
        row = bytearray(m + 1)
        row[0] = 1
        ri = ref[i - 1]
        for j in range(1, m + 1):
            d = prev[j - 1] + (ri != hyp[j - 1])
            de = prev[j] + 1
            ins = cur[j - 1] + 1
            if d <= de and d <= ins:
                cur[j] = d
            elif de <= ins:
                cur[j], row[j] = de, 1
            else:
                cur[j], row[j] = ins, 2
        back.append(row)
        prev = cur
    dist = prev[m]
    i, j, run_d, run_i, best_d, best_i, miss_end = n, m, 0, 0, 0, 0, 0
    while i > 0 or j > 0:
        op = back[i][j] if i and j else (1 if i else 2)
        if op == 0:
            i, j, run_d, run_i = i - 1, j - 1, 0, 0
        elif op == 1:
            run_d += 1
            if run_d > best_d:
                best_d, miss_end = run_d, i
            i -= 1
            run_i = 0
        else:
            run_i += 1
            best_i = max(best_i, run_i)
            j -= 1
            run_d = 0
    missing = ref[miss_end - 1: miss_end - 1 + best_d] if best_d else ""
    return dist / n, best_d, best_i, missing


_ASR = None


def transcribe(audio: Path, model_dir: str | None = None) -> str:
    global _ASR
    try:
        from faster_whisper import WhisperModel
        if _ASR is None:
            _ASR = WhisperModel(os.environ.get("NT_ASR_MODEL", "small"), device="cpu", compute_type="int8",
                                download_root=model_dir or os.environ.get("NT_ASR_DIR"))
        # Hand over samples, not a file: faster-whisper's own decoder (PyAV) breaks
        # between versions, and the gate already made a 16 kHz mono WAV.
        import numpy as np
        import wave
        with wave.open(str(audio)) as wf:
            if wf.getframerate() != 16000 or wf.getnchannels() != 1:
                raise ValueError("expected 16 kHz mono")
            samples = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        segs, _ = _ASR.transcribe(samples, language="vi", beam_size=5, vad_filter=False, condition_on_previous_text=False)
        return " ".join(s.text for s in segs)
    except Exception as err:  # noqa: BLE001
        raise BuildError("Không chạy được bước nghe lại lời đọc (" + type(err).__name__ +
                         "), nên video chưa được kiểm. Bấm Làm lại sau ít phút.") from err


def qc_speech(audio: Path, script: str, report: Report, heard: str | None = None) -> None:
    heard = transcribe(audio) if heard is None else heard
    ref, hyp = normalize_speech(script), normalize_speech(heard)
    cer, miss, extra, missing = align(ref, hyp)
    where = ""
    if missing and miss > LIMITS["missing_run"] // 2:
        # Point at the sentence Hải wrote, not at the letters compared.
        for sent in re.findall(r"[^.!?…]+[.!?…]*", script):
            if missing[:12] in normalize_speech(sent):
                where = sent.strip()
                break
    report.add("speech_cer", cer <= LIMITS["cer"], "Lời đọc khớp kịch bản (máy nghe lại)", f"sai {cer * 100:.0f}%",
               f"≤ {LIMITS['cer'] * 100:.0f}%", "Giọng đọc sai/thiếu nhiều. Bấm Làm lại; nếu vẫn lỗi, viết lại câu khó đọc.")
    report.add("speech_missing", miss <= LIMITS["missing_run"], "Không bị đọc thiếu đoạn",
               f"thiếu {miss} chữ cái liền" + (f", ở câu «{where[:80]}»" if where else ""), f"≤ {LIMITS['missing_run']}",
               "Một đoạn kịch bản không được đọc. Bấm Làm lại hoặc tách câu dài thành câu ngắn.")
    report.add("speech_extra", extra <= LIMITS["extra_run"], "Không có tiếng lạ ngoài kịch bản",
               f"thừa {extra} chữ cái liền", f"≤ {LIMITS['extra_run']}", "Có tiếng nói thừa (nhạc có lời?). Đổi nhạc nền hoặc bỏ nhạc.")


# --- output gate ----------------------------------------------------------------
def _detect(path: Path, flt: str, key: str) -> list[float]:
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-vf" if key != "silence" else "-af", flt,
                        "-f", "null", "-"], capture_output=True, text=True)
    if key == "black":
        return [float(x) for x in re.findall(r"black_duration:([\d.]+)", r.stderr)]
    if key == "freeze":
        return [float(x) for x in re.findall(r"freeze_duration: ([\d.]+)", r.stderr)]
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", r.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", r.stderr)]
    return [a for pair in zip(starts, ends) for a in pair] + ([starts[-1]] if len(starts) > len(ends) else [])


def qc_output(video: Path, voice_len: float, shots: list[tuple[str, float, float]], report: Report, work: Path,
              captions: list[tuple[float, float, str]] | None, script: str, narration_audio: Path | None,
              heard: str | None = None) -> None:
    info = probe(video)
    v, a = vstream(info), astream(info)
    report.add("fmt_video", bool(v) and v.get("codec_name") == "h264" and v.get("pix_fmt") == "yuv420p",
               "Định dạng hình (H.264, yuv420p)", f"{(v or {}).get('codec_name')}/{(v or {}).get('pix_fmt')}", "h264/yuv420p",
               "Lỗi máy dựng. Bấm Làm lại.")
    report.add("fmt_frame", bool(v) and int(v.get("width", 0)) == W and int(v.get("height", 0)) == H,
               "Khung dọc 9:16 (1080×1920)", f"{(v or {}).get('width')}×{(v or {}).get('height')}", f"{W}×{H}", "Lỗi máy dựng. Bấm Làm lại.")
    fr = (v or {}).get("avg_frame_rate", "0/1").split("/")
    fps = float(fr[0]) / float(fr[1] or 1) if len(fr) == 2 and float(fr[1] or 0) else 0
    report.add("fmt_fps", abs(fps - FPS) < 0.5, "Số hình/giây", f"{fps:.1f}", str(FPS), "Lỗi máy dựng. Bấm Làm lại.")
    report.add("fmt_audio", bool(a) and a.get("codec_name") == "aac", "Có tiếng (AAC)", (a or {}).get("codec_name", "không có"), "aac",
               "Video không có tiếng. Bấm Làm lại.")
    dur = float(info["format"]["duration"])
    report.duration = dur
    d0, d1 = LIMITS["duration"]
    report.add("duration", d0 <= dur <= d1, "Độ dài video", f"{dur:.1f} s", f"{d0:.0f}–{d1:.0f} s",
               "Video quá ngắn/dài. Sửa độ dài lời đọc.")
    vd = float((v or {}).get("duration", dur))
    ad = float((a or {}).get("duration", 0))
    report.add("av_sync", abs(vd - ad) <= LIMITS["av_sync"], "Hình và tiếng dài bằng nhau", f"lệch {abs(vd - ad):.2f} s",
               f"≤ {LIMITS['av_sync']} s", "Lỗi máy dựng. Bấm Làm lại.")
    size_mb = video.stat().st_size / 1e6
    report.add("size", size_mb <= LIMITS["max_mb"], "Dung lượng file", f"{size_mb:.1f} MB", f"≤ {LIMITS['max_mb']} MB",
               "File quá nặng. Bớt ảnh/clip hoặc rút ngắn lời.")

    black = _detect(video, "blackdetect=d=0.1:pix_th=0.10", "black")
    report.add("black", max(black, default=0) < LIMITS["black"], "Không có đoạn màn hình đen",
               f"{max(black, default=0):.1f} s", f"< {LIMITS['black']} s", "Có ảnh/clip đen. Bỏ file đó.")
    freeze = _detect(video, "freezedetect=n=0.0008:d=1", "freeze")
    report.add("freeze", max(freeze, default=0) < LIMITS["freeze"], "Không bị đứng hình",
               f"{max(freeze, default=0):.1f} s", f"< {LIMITS['freeze']} s", "Có clip đứng yên quá lâu. Bỏ clip đó hoặc dùng ảnh.")

    # Product area of frames taken away from the cross-fades.
    lo, hi = LIMITS["out_luma"]
    worst_sharp, worst_lum = (1e9, ""), []
    for k, (label, st, en) in enumerate(shots):
        for frac in (0.35, 0.75):
            t = st + XFADE + (en - st - 2 * XFADE) * frac if en - st > 2 * XFADE else (st + en) / 2
            f = work / f"out_{k}_{frac}.png"
            sh(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.2f}", "-i", str(video), "-frames:v", "1",
                "-vf", f"crop={int(W * 0.8)}:{int(H * 0.6)}:{int(W * 0.1)}:{int(H * 0.15)}", str(f)])
            g = read_gray(f)
            s_ = sharpness(g)
            if s_ < worst_sharp[0]:
                worst_sharp = (s_, label)
            worst_lum.append((luma_stats(g)[0], label))
    report.add("out_sharp", worst_sharp[0] >= LIMITS["out_sharp"], "Độ nét trong video (vùng sản phẩm)",
               f"{worst_sharp[0]:.0f} ({worst_sharp[1]})", f"≥ {LIMITS['out_sharp']:.0f}", "Cảnh này bị mờ. Bỏ ảnh/clip đó.")
    dark = min(worst_lum)
    bright = max(worst_lum)
    report.add("out_light", dark[0] >= lo and bright[0] <= hi, "Độ sáng trong video", f"{dark[0]:.0f}–{bright[0]:.0f}",
               f"{lo:.0f}–{hi:.0f}", f"Cảnh quá tối/sáng ({dark[1] if dark[0] < lo else bright[1]}). Bỏ hoặc chụp lại.")

    # Sound
    wav = work / "qc.wav"
    sh(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav)])
    full = work / "qc48.wav"
    sh(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-vn", "-c:a", "pcm_s16le", str(full)])
    m = loudness(full)
    li, tp = float(m["input_i"]), float(m["input_tp"])
    l0, l1 = LIMITS["lufs"]
    report.add("lufs", l0 <= li <= l1, "Âm lượng chuẩn mạng xã hội", f"{li:.1f} LUFS", f"{l0:.0f} đến {l1:.0f} LUFS",
               "Lỗi phối âm. Bấm Làm lại.")
    report.add("peak", tp <= LIMITS["true_peak"], "Không bị vỡ tiếng (đỉnh)", f"{tp:.1f} dBTP", f"≤ {LIMITS['true_peak']} dBTP",
               "Tiếng bị vỡ. Giảm nhạc nền hoặc thu lại lời đọc nhỏ hơn.")
    import numpy as np
    import wave
    with wave.open(str(full)) as wf:
        pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    ratio = float((np.abs(pcm.astype(np.int32)) >= 32700).mean()) if pcm.size else 1.0
    report.add("clipping", ratio <= LIMITS["clip_ratio"], "Không bị rè/vỡ (mẫu chạm trần)", f"{ratio * 100:.3f}%",
               f"≤ {LIMITS['clip_ratio'] * 100:.2f}%", "Tiếng bị rè. Thu lại lời đọc nhỏ hơn hoặc đổi nhạc.")
    sil = _detect(wav, "silencedetect=noise=-42dB:d=0.4", "silence")
    gaps = []
    v_start, v_end = LEAD + 0.15, LEAD + voice_len - 0.15
    for i in range(0, len(sil) - 1, 2):
        a0, a1 = max(sil[i], v_start), min(sil[i + 1], v_end)
        if a1 > a0:
            gaps.append(a1 - a0)
    if len(sil) % 2 == 1 and sil[-1] < v_end:  # silence to the end, starting inside the voice
        gaps.append(v_end - max(sil[-1], v_start))
    report.add("gap", max(gaps, default=0) <= LIMITS["gap"], "Không có khoảng im lặng giữa lời đọc",
               f"{max(gaps, default=0):.1f} s", f"≤ {LIMITS['gap']} s", "Lời đọc bị ngắt quãng/mất tiếng. Bấm Làm lại.")
    if captions is not None:
        bad = [c for c in captions if len(c[2]) > 50 or c[1] > dur + 0.05 or c[1] <= c[0]]
        report.add("captions", not bad, "Phụ đề vừa khung, đúng thời gian", f"{len(bad)} dòng lỗi", "0",
                   "Lỗi phụ đề. Bấm Làm lại hoặc tắt phụ đề.")
    qc_speech(wav, script, report, heard=heard)


# --- whole build ----------------------------------------------------------------
@dataclass
class Job:
    script: str
    sources: list[Source]
    voice: str = "vi-VN-HoaiMyNeural"
    voice_path: Path | None = None
    music_path: Path | None = None
    captions: bool = True


def validate_script(text: str) -> str:
    t = " ".join((text or "").split())
    if len(t) < 20:
        raise BuildError("Lời đọc quá ngắn (cần ít nhất 20 ký tự).")
    if len(t) > MAX_SCRIPT_CHARS:
        raise BuildError(f"Lời đọc quá dài (tối đa {MAX_SCRIPT_CHARS} ký tự, khoảng 45 giây).")
    return t


def build(job: Job, work: Path, out: Path, heard_override: str | None = None) -> Report:
    """Returns the report. The video at `out` exists when rendering got that far,
    even if the gate failed (Hải can watch why, but cannot approve it)."""
    work.mkdir(parents=True, exist_ok=True)
    report = Report()
    try:
        return _build(job, work, out, report, heard_override)
    except BuildError as err:
        # A stop is never a pass, even when every check done so far was fine.
        report.add("stopped", False, "Dựng và kiểm đủ các bước", "dừng giữa chừng", "", str(err))
        err.report = report  # type: ignore[attr-defined]
        raise


def _build(job: Job, work: Path, out: Path, report: Report, heard_override: str | None) -> Report:
    script = validate_script(job.script)
    sources = check_sources(job.sources, work, report)

    if job.voice_path:
        nar = voice_file(job.voice_path)
    else:
        if job.voice not in VOICES:
            raise BuildError("Giọng đọc không hợp lệ.")
        nar = tts_edge(script, job.voice, work / "voice.mp3")
    total = LEAD + nar.length + TAIL
    d0, d1 = LIMITS["duration"]
    total = max(total, d0)
    if total > d1:
        raise BuildError(f"Lời đọc dài {nar.length:.0f} giây, quá {d1:.0f} giây. Rút ngắn lời đọc.")

    shots, report.dropped = plan_shots(sources, total)
    parts, timeline, t = [], [], 0.0
    zoom_in = True
    for k, (s, secs) in enumerate(shots):
        seg = work / f"shot{k}.mp4"
        if s.kind == "image":
            render_image(s.path, secs, zoom_in, seg, work)
            zoom_in = not zoom_in
        else:
            render_clip(s.path, secs, seg)
        parts.append((seg, secs))
        timeline.append((s.label, t, t + secs))
        report.shots.append({"label": s.label, "kind": s.kind, "seconds": round(secs, 2)})
        t += secs - XFADE
    picture = t + XFADE

    cues = None
    ass = None
    if job.captions and nar.cues:
        cues = build_cues(nar.cues)
        ass = work / "captions.ass"
        write_ass(cues, LEAD, ass)
        cues = [(a + LEAD, b + LEAD, c) for a, b, c in cues]
    silent = work / "picture.mp4"
    join_shots(parts, ass, silent)
    mix = work / "mix.wav"
    mix_audio(nar.audio, picture, job.music_path, mix, work)
    encode(silent, mix, out)
    qc_output(out, nar.length, timeline, report, work, cues, script, nar.audio, heard=heard_override)
    return report


def cleanup(work: Path) -> None:
    shutil.rmtree(work, ignore_errors=True)
