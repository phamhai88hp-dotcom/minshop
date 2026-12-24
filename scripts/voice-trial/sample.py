"""One-off listening trial of free Vietnamese voices (Hải 2026-12-24: "Kiếm AI đọc đi").
Makes the same narration with each voice, then lets Whisper listen back and
measures how much differs from the text, WITH tones (dấu) and without.
Writes samples/*.mp3 and samples/report.md. Throwaway branch; not part of the shop."""
import asyncio, json, os, re, subprocess, sys, time, unicodedata
from pathlib import Path

TEXT = ("Đây là bình đèn lồng đỏ, men đỏ, vuốt tay. Màu đỏ tượng trưng cho may mắn và sum vầy, "
        "hợp trưng ngày Tết. Cắm vài cành đào hay cành mai là góc nhà thêm ấm. Gốm Nguyệt Thư.")
OUT = Path("samples"); OUT.mkdir(exist_ok=True)
stage = sys.argv[1]

def mp3(wav, name):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(wav), "-ac", "1", "-ar", "44100", "-b:a", "128k", str(OUT / f"{name}.mp3")], check=True)

if stage == "edge":
    import edge_tts
    for v in ("vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"):
        t = time.time()
        asyncio.run(edge_tts.Communicate(TEXT, v, rate="-5%").save(str(OUT / f"tmp-{v}.mp3")))
        mp3(OUT / f"tmp-{v}.mp3", "edge-" + v.split("-")[2].replace("Neural", ""))
        os.remove(OUT / f"tmp-{v}.mp3")
        print(v, f"{time.time() - t:.1f}s")

elif stage == "vieneu":
    from vieneu import Vieneu
    t = time.time()
    tts = Vieneu(backbone_repo="pnnbao-ump/VieNeu-TTS-q4-gguf")  # 0.6B, Apache-2.0 (0.3B default is non-commercial)
    print("load", f"{time.time() - t:.0f}s", tts.list_preset_voices())
    for desc, vid in tts.list_preset_voices():
        if not any(k in desc.lower() or k in vid.lower() for k in ("huong", "hương", "doan", "đoan", "nguyen", "nguyên")):
            continue
        t = time.time()
        audio = tts.infer(text=TEXT, voice=tts.get_preset_voice(vid))
        tts.save(audio, str(OUT / f"tmp-{vid}.wav"))
        mp3(OUT / f"tmp-{vid}.wav", "vieneu-" + re.sub(r"[^A-Za-z0-9]", "", vid))
        os.remove(OUT / f"tmp-{vid}.wav")
        print(vid, desc, f"{time.time() - t:.0f}s")

elif stage == "listen":
    from faster_whisper import WhisperModel
    import numpy as np
    def norm(s, tones):
        s = unicodedata.normalize("NFC", s.lower())
        if not tones:
            s = s.replace("đ", "d"); s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")
        return re.sub(r"[^\w]", "", s)
    def cer(a, b):
        prev = list(range(len(b) + 1))
        for i, ca in enumerate(a, 1):
            cur = [i]
            for j, cb in enumerate(b, 1):
                cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
            prev = cur
        return prev[-1] / max(1, len(a))
    m = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8")
    rows = ["| Giọng | Dài (s) | Sai có dấu | Sai bỏ dấu | Máy nghe được |", "|---|---|---|---|---|"]
    for f in sorted(OUT.glob("*.mp3")):
        wav = f.with_suffix(".wav")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(f), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav)], check=True)
        import wave
        with wave.open(str(wav)) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        segs, _ = m.transcribe(x, language="vi", beam_size=5, condition_on_previous_text=False)
        heard = " ".join(s.text for s in segs).strip()
        rows.append(f"| {f.stem} | {len(x) / 16000:.1f} | {cer(norm(TEXT, True), norm(heard, True)) * 100:.0f}% | "
                    f"{cer(norm(TEXT, False), norm(heard, False)) * 100:.0f}% | {heard} |")
        os.remove(wav)
    (OUT / "report.md").write_text("Văn bản: " + TEXT + "\n\n" + "\n".join(rows) + "\n", encoding="utf-8")
    print("\n".join(rows))
