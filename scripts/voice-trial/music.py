"""Fetch one CC0 background track for the trial (Hải 2026-12-24: "Chỉ ghép nhạc là đc").
Reads the track's own page on OpenGameArt (license CC0 shown there) and follows the
page's own download link; nothing else. Writes trial/music.ogg + trial/music-source.txt."""
import re, urllib.request as u
from pathlib import Path
PAGE = "https://opengameart.org/content/calm-track"
html = u.urlopen(u.Request(PAGE, headers={"User-Agent": "Mozilla/5.0 (trial)"}), timeout=60).read().decode("utf-8", "replace")
assert re.search(r"CC0", html), "license CC0 not found on page"
links = sorted(set(re.findall(r'href="(https://opengameart\.org/sites/default/files/[^"]+\.ogg)"', html)))
print(links)
pick = next((l for l in links if "loop" in l.lower()), links[0])
data = u.urlopen(u.Request(pick, headers={"User-Agent": "Mozilla/5.0 (trial)"}), timeout=120).read()
out = Path("trial"); out.mkdir(exist_ok=True)
(out / "music.ogg").write_bytes(data)
(out / "music-source.txt").write_text(f"{PAGE}\n{pick}\nCC0 (as shown on the page)\n{len(data)} bytes\n", encoding="utf-8")
