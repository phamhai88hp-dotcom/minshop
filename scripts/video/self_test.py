"""Self-test of the video builder (CI: .github/workflows/dung-video.yml on PRs).

Makes its own test pictures (a drawn vase, never a real product), then checks
that the gate lets a good build through and stops bad ones: a blurred photo, a
dark photo, narration that does not match the script.

  python3 -I scripts/video/self_test.py            # full: real voice + real listening check
  python3 -I scripts/video/self_test.py --offline  # no network: tone instead of voice, script as "heard"
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_video as bv  # noqa: E402

SCRIPT = ("Bình gốm men lam này cao 30 cm, miệng rộng 12 cm. "
          "Thân bình vuốt tay nên mỗi chiếc có dáng hơi khác nhau. "
          "Cắm vài cành lá xanh là góc nhà sáng hẳn lên.")


def vase(path: Path, blur: float = 0, dark: bool = False, w: int = 1200, h: int = 1600, hue: int = 0) -> Path:
    import cv2
    import numpy as np
    rng = np.random.default_rng(7 + hue)
    y = np.linspace(0, 1, h)[:, None]
    bg = (235 - 25 * y) * np.ones((h, w))
    img = np.dstack([bg, bg - 5, bg - 12]).astype(np.float32)
    mask = np.zeros((h, w), np.uint8)
    cv2.ellipse(mask, (w // 2, int(h * 0.62)), (int(w * 0.28), int(h * 0.27)), 0, 0, 360, 255, -1)
    cv2.rectangle(mask, (int(w * 0.43), int(h * 0.18)), (int(w * 0.57), int(h * 0.4)), 255, -1)
    glaze = np.array([150 + hue, 95, 40], np.float32)  # BGR blue-ish glaze
    tex = rng.normal(0, 9, (h, w, 1)).astype(np.float32)
    shade = (np.linspace(-30, 30, w)[None, :, None]).astype(np.float32)
    body = np.clip(glaze + tex + shade, 0, 255)
    m = (mask > 0)[..., None]
    img = np.where(m, body, img)
    for k in range(6):  # painted lines on the glaze
        cv2.line(img, (int(w * 0.3), int(h * (0.5 + k * 0.05))), (int(w * 0.7), int(h * (0.5 + k * 0.05))), (230, 230, 220), 3)
    if dark:
        img *= 0.12
    out = np.clip(img, 0, 255).astype(np.uint8)
    if blur:
        out = cv2.GaussianBlur(out, (0, 0), blur)
    cv2.imwrite(str(path), out)
    return path


def clip_from(img: Path, out: Path, secs: float = 5) -> Path:
    # a slow pan across the picture: moving, not frozen
    bv.sh(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", str(img), "-vf",
           f"scale=900:-2,crop=720:1080:'(iw-720)*t/{secs}':0,fps=30,format=yuv420p", "-t", str(secs),
           "-c:v", "libx264", "-crf", "20", str(out)])
    return out


def tone(out: Path, secs: float = 9) -> Path:
    # speech-like: a tone that wobbles in pitch and loudness, never silent
    bv.sh(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
           f"aevalsrc='0.3*sin(2*PI*(180+40*sin(2*PI*3*t))*t)*(0.6+0.4*sin(2*PI*2*t))':s=24000:d={secs}", str(out)])
    return out


def expect(cond: bool, what: str, failures: list[str]) -> None:
    print(("ĐẠT   " if cond else "LỖI   ") + what)
    if not cond:
        failures.append(what)


def main() -> int:
    offline = "--offline" in sys.argv
    failures: list[str] = []
    # 1. pure helpers
    expect(bv.vi_number(30) == "ba mươi", "đọc số 30", failures)
    expect(bv.vi_number(125) == "một trăm hai mươi lăm", "đọc số 125", failures)
    expect(bv.vi_number(2021) == "hai nghìn không trăm hai mươi mốt", "đọc số 2021", failures)
    expect(bv.normalize_speech("Cao 30 cm") == bv.normalize_speech("cao ba mươi xăng ti mét"), "so số và đơn vị", failures)
    cer, miss, extra, _ = bv.align("abcdefghij" * 5, "abcdefghij" * 3)
    expect(miss >= 20 and cer > 0.3, "phát hiện đọc thiếu đoạn", failures)

    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        good = [vase(t / "a.png"), vase(t / "b.png", hue=40, w=1400, h=1400)]
        clip = clip_from(vase(t / "c.png", hue=20, w=1300, h=1700), t / "c.mp4")

        # 2. the source gate
        for name, src, ok in (("ảnh nét", good[0], True), ("ảnh mờ", vase(t / "blur.png", blur=6), False),
                              ("ảnh tối", vase(t / "dark.png", dark=True), False)):
            r = bv.Report()
            try:
                bv.check_sources([bv.Source("image", src, name)], t, r)
                passed = True
            except bv.BuildError:
                passed = False
            vals = {c.key: c.value for c in r.checks}
            expect(passed == ok, f"cổng ảnh nguồn: {name} → {'qua' if ok else 'chặn'} {vals}", failures)

        # 3. whole build
        job = bv.Job(script=SCRIPT, sources=[bv.Source("image", good[0], "Ảnh 1"), bv.Source("clip", clip, "Clip 1"),
                                             bv.Source("image", good[1], "Ảnh 2")])
        if offline:
            job.voice_path = tone(t / "voice.wav")
        out = t / "out.mp4"
        try:
            rep = bv.build(job, t / "work", out, heard_override=SCRIPT if offline else None)
        except bv.BuildError as err:
            rep = getattr(err, "report", bv.Report())
            print("Dừng:", err)
        for c in rep.checks:
            if not c.key.startswith("src"):
                print(("  ✓ " if c.ok else "  ✗ ") + f"{c.label}: {c.value} (giới hạn {c.limit})")
        expect(rep.passed, "video mẫu qua cổng kiểm duyệt", failures)
        if out.exists():
            print(json.dumps({"duration": rep.duration, "shots": rep.shots, "mb": round(out.stat().st_size / 1e6, 1)}))

        # 4. the listening check catches a wrong narration
        if not offline and out.exists():
            r = bv.Report()
            wav = t / "work" / "qc.wav"
            bv.qc_speech(wav, "Đĩa sứ trắng vẽ hoa sen, đường kính hai mươi lăm phân, dùng bày bánh kẹo ngày Tết.", r)
            expect(not r.passed, "cổng lời đọc chặn lời không khớp kịch bản", failures)
            r = bv.Report()
            bv.qc_speech(wav, SCRIPT + " Mua ngay hôm nay để được giảm giá hai mươi phần trăm cho đơn đầu tiên.", r)
            expect(not r.passed, "cổng lời đọc chặn khi thiếu câu cuối", failures)

    print("\n" + ("TẤT CẢ ĐẠT" if not failures else f"{len(failures)} LỖI: " + "; ".join(failures)))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
