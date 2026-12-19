"""Étape 2 : garde le bon passage d'une prise de record-hero.sh, retire la
barre d'état et la barre de navigation, et réencode en H.264 léger avec
Google Chrome (MediaRecorder), sans ffmpeg.

Usage (Python du venv Playwright, Chrome installé) :
  ~/.venvs/playwright/bin/python -I scripts/site-media/cut-hero.py \
      <prise.mp4> <début_s> <fin_s> <version>
  ex. … cut-hero.py /tmp/prise.mp4 96.6 116.0 1.0.38

Produit public/assets/media/hero-<version>.mp4 (540 × 1084, ~450 Ko, la
dernière image est tenue 2,5 s) et hero-<version>.webp (image d'attente).
Puis mettre à jour poster et data-src de #hero-video dans public/index.html.
"""
import base64
import pathlib
import sys
import tempfile

from playwright.sync_api import sync_playwright

TOP, BOTTOM, WIDTH = 64, 1508, 540  # lignes gardées dans l'image 720 × 1600
HOLD_S, BITRATE = 2.5, 800_000

PAGE = """<!doctype html><body style="margin:0">
<video id=v src="prise.mp4" muted playsinline></video><canvas id=c></canvas>
<script>
window.cut = async (t0, t1, hold, top, bot, W, bps) => {
  const v = document.getElementById('v'), c = document.getElementById('c');
  await new Promise(r => v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, {once: true}));
  const sh = bot - top, H = Math.round(W * sh / 720 / 2) * 2;
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const draw = () => g.drawImage(v, 0, top, 720, sh, 0, 0, W, H);
  const type = ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4']
    .find(t => MediaRecorder.isTypeSupported(t));
  if (!type) return 'NO_MP4';
  v.currentTime = t0;
  await new Promise(r => v.addEventListener('seeked', r, {once: true}));
  draw();
  const rec = new MediaRecorder(c.captureStream(30), {mimeType: type, videoBitsPerSecond: bps});
  const chunks = [];
  rec.ondataavailable = e => chunks.push(e.data);
  const stopped = new Promise(r => rec.onstop = r);
  rec.start();
  await v.play();
  await new Promise(r => {
    const f = () => { draw(); if (v.currentTime >= t1) { v.pause(); r(); } else v.requestVideoFrameCallback(f); };
    v.requestVideoFrameCallback(f);
  });
  const end = performance.now() + hold * 1000;
  await new Promise(r => { const k = () => { draw(); performance.now() < end ? requestAnimationFrame(k) : r(); }; k(); });
  rec.stop();
  await stopped;
  const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
};
window.poster = async (src) => {
  const v = document.createElement('video'); v.muted = true; v.src = src;
  await new Promise(r => v.addEventListener('loadeddata', r, {once: true}));
  v.currentTime = 0.1;
  await new Promise(r => v.addEventListener('seeked', r, {once: true}));
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  return new Promise(r => c.toBlob(b => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(b); }, 'image/webp', 0.8));
};
</script>"""


def main() -> None:
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    raw, t0, t1, version = pathlib.Path(sys.argv[1]).resolve(), float(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
    out = pathlib.Path(__file__).resolve().parents[2] / "public" / "assets" / "media"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = pathlib.Path(tmp)
        (work / "prise.mp4").symlink_to(raw)
        (work / "cut.html").write_text(PAGE, encoding="utf-8")
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required", "--allow-file-access-from-files"])
            page = browser.new_page()
            page.goto((work / "cut.html").as_uri())
            video = page.evaluate("a => cut(...a)", [t0, t1, HOLD_S, TOP, BOTTOM, WIDTH, BITRATE])
            if video == "NO_MP4":
                sys.exit("Ce Chrome n'enregistre pas en MP4 : le mettre à jour.")
            mp4 = out / f"hero-{version}.mp4"
            mp4.write_bytes(base64.b64decode(video))
            (work / "cut.mp4").write_bytes(mp4.read_bytes())
            webp = out / f"hero-{version}.webp"
            webp.write_bytes(base64.b64decode(page.evaluate("s => poster(s)", "cut.mp4")))
            browser.close()
    for f in (mp4, webp):
        print(f"{f.relative_to(out.parents[2])} : {f.stat().st_size // 1024} Ko")


if __name__ == "__main__":
    main()
