"""Trial narration for Hải's sunflower-vase clips (2026-12-24). Text only: no
footage leaves Claude's own workspace. Microsoft HoaiMy for the trial; Whisper
large-v3-turbo listens back WITH tones. Writes trial/narration.mp3, cues.json, heard.txt."""
import asyncio, json
from pathlib import Path
import edge_tts
TEXT = ("Bình gốm hoa hướng dương. Những bông hướng dương vàng nổi trên nền men xanh xám. "
        "Xoay một vòng để thấy trọn dáng bình. Gốm Nguyệt Thư.")
out = Path("trial"); out.mkdir(exist_ok=True)
async def go():
    com = edge_tts.Communicate(TEXT, "vi-VN-HoaiMyNeural", rate="-8%", boundary="SentenceBoundary")
    cues = []
    with open(out / "narration.mp3", "wb") as f:
        async for ch in com.stream():
            if ch["type"] == "audio": f.write(ch["data"])
            elif ch["type"] in ("SentenceBoundary", "WordBoundary"):
                cues.append([ch["offset"] / 1e7, (ch["offset"] + ch["duration"]) / 1e7, ch["text"]])
    return cues
(out / "cues.json").write_text(json.dumps({"text": TEXT, "cues": asyncio.run(go())}, ensure_ascii=False), encoding="utf-8")
import subprocess, wave, numpy as np
from faster_whisper import WhisperModel
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(out / "narration.mp3"), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "n.wav"], check=True)
with wave.open("n.wav") as w:
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
segs, _ = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8").transcribe(x, language="vi", beam_size=5, condition_on_previous_text=False)
heard = " ".join(s.text for s in segs).strip()
(out / "heard.txt").write_text(heard, encoding="utf-8"); print(heard)
