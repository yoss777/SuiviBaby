"""Étape 2 : garde le bon passage d'une prise de record-hero.sh, retire la
barre d'état et la barre de navigation, et réencode en H.264 léger avec
Google Chrome (MediaRecorder), sans ffmpeg.

Usage (Python du venv Playwright, Chrome installé) :
  ~/.venvs/playwright/bin/python -I scripts/site-media/cut-hero.py \
      <prise.mp4> <début_s> <fin_s> <version> [--force]
  ex. … cut-hero.py /tmp/prise.mp4 96.6 116.0 1.0.38

Les vidéos sont en cache un an (nom versionné) : un fichier existant n'est
pas écrasé sans --force, et il faut alors changer de version pour le site.
La prise brute montre tout l'écran (heure, notifications) : la garder hors
du dépôt et la supprimer après usage.

Produit public/assets/media/hero-<version>.mp4 (810 de large, ~1 Mo, la
dernière image est tenue 2,5 s) et hero-<version>.webp (image d'attente).
Puis mettre à jour poster et data-src de #hero-video dans public/index.html.
"""
import base64
import pathlib
import re
import sys
import tempfile

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from mp4_defrag import defragment  # noqa: E402

# Part de la hauteur gardée (barre d'état en haut, navigation en bas), quelle
# que soit la résolution de la prise (20:9).
TOP_FRAC, BOTTOM_FRAC = 0.04, 0.9425
RIGHT_FRAC = 0.012      # bord droit : poignée du panneau latéral Samsung
# 810 de large : net sur écran Retina (affiché à ~300 px), et H.264 niveau 4.x,
# lu par les téléphones d'entrée de gamme (le 1080 exige un niveau 5.x).
WIDTH = 810
HOLD_S, BITRATE = 2.5, 400_000  # ~1 Mo pour 24 s

PAGE = """<!doctype html><body style="margin:0">
<video id=v src="prise.mp4" muted playsinline></video><canvas id=c></canvas>
<script>
window.duration = async () => {
  const v = document.getElementById('v');
  await within(30000, new Promise((r, j) => {
    if (v.readyState >= 2) return r();
    v.addEventListener('loadeddata', r, {once: true});
    v.addEventListener('error', () => j(new Error('prise illisible')), {once: true});
  }), 'chargement de la prise');
  return v.duration;
};
// Toute attente est bornée : un événement qui ne vient pas fait échouer le
// script au lieu de le bloquer.
const within = (ms, p, what) => Promise.race([p, new Promise((_, j) =>
  setTimeout(() => j(new Error('délai dépassé : ' + what)), ms))]);
window.cut = async (t0, t1, hold, topF, botF, rightF, W, bps) => {
  const v = document.getElementById('v'), c = document.getElementById('c');
  const vw = v.videoWidth - Math.round(v.videoWidth * rightF);
  const top = Math.round(v.videoHeight * topF), sh = Math.round(v.videoHeight * botF) - top;
  const H = Math.round(W * sh / vw / 2) * 2;
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const draw = () => g.drawImage(v, 0, top, vw, sh, 0, 0, W, H);
  // 810 × 1626 : niveau H.264 4.0 suffit (le 3.1 s'arrête au 720p).
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.4D0028', 'video/mp4;codecs=avc1.42E028', 'video/mp4;codecs=avc1', 'video/mp4']
    .find(t => MediaRecorder.isTypeSupported(t));
  if (!type) return 'NO_MP4';
  v.currentTime = t0;
  await within(10000, new Promise(r => v.addEventListener('seeked', r, {once: true})), 'positionnement');
  draw();
  const rec = new MediaRecorder(c.captureStream(30), {mimeType: type, videoBitsPerSecond: bps});
  const chunks = [];
  rec.ondataavailable = e => chunks.push(e.data);
  const stopped = new Promise((r, j) => { rec.onstop = r; rec.onerror = e => j(new Error('encodeur : ' + e.error)); });
  rec.start();
  await v.play();
  // Fin du passage, ou fin de la prise si t1 tombe sur sa dernière image.
  await within((t1 - t0 + 30) * 1000, new Promise(r => {
    const done = () => { v.pause(); r(); };
    v.addEventListener('ended', done, {once: true});
    const f = () => { draw(); if (v.currentTime >= t1) done(); else v.requestVideoFrameCallback(f); };
    v.requestVideoFrameCallback(f);
  }), 'lecture du passage');
  const end = performance.now() + hold * 1000;
  await new Promise(r => { const k = () => { draw(); performance.now() < end ? requestAnimationFrame(k) : r(); }; k(); });
  rec.stop();
  await within(20000, stopped, 'fin de l’encodage');
  const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
};
window.poster = async (src) => {
  const v = document.createElement('video'); v.muted = true; v.src = src;
  await within(10000, new Promise((r, j) => {
    v.addEventListener('loadeddata', r, {once: true});
    v.addEventListener('error', () => j(new Error('vidéo produite illisible')), {once: true});
  }), 'lecture de la vidéo produite');
  v.currentTime = 0.1;
  await within(10000, new Promise(r => v.addEventListener('seeked', r, {once: true})), 'image d’attente');
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  return new Promise(r => c.toBlob(b => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(b); }, 'image/webp', 0.8));
};
</script>"""


def main() -> None:
    args = [a for a in sys.argv[1:] if a != "--force"]
    force = "--force" in sys.argv[1:]
    if len(args) != 4:
        sys.exit(__doc__)
    try:
        raw, t0, t1, version = pathlib.Path(args[0]).resolve(), float(args[1]), float(args[2]), args[3]
    except ValueError:
        sys.exit("Début et fin en secondes, ex. 96.6 116.0.")
    if not raw.is_file():
        sys.exit(f"Prise introuvable : {raw}")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9]+)?", version):
        sys.exit("Version attendue au format 1.0.38 ou 1.0.38-hd.")
    out = pathlib.Path(__file__).resolve().parents[2] / "public" / "assets" / "media"
    out.mkdir(parents=True, exist_ok=True)
    mp4, webp = out / f"hero-{version}.mp4", out / f"hero-{version}.webp"
    if not force and (mp4.exists() or webp.exists()):
        sys.exit(f"{mp4.name} existe déjà : changer de version (cache d'un an) ou ajouter --force.")
    with tempfile.TemporaryDirectory() as tmp:
        work = pathlib.Path(tmp)
        (work / "prise.mp4").symlink_to(raw)
        (work / "cut.html").write_text(PAGE, encoding="utf-8")
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required", "--allow-file-access-from-files"])
            page = browser.new_page()
            page.on("pageerror", lambda e: print(f"Erreur dans la page : {e}", file=sys.stderr))
            page.goto((work / "cut.html").as_uri())
            duration = page.evaluate("() => duration()")
            if not 0 <= t0 < t1 <= duration:
                sys.exit(f"Il faut 0 ≤ début < fin ≤ {duration:.1f} s (durée de la prise).")
            video = page.evaluate("a => cut(...a)", [t0, t1, HOLD_S, TOP_FRAC, BOTTOM_FRAC, RIGHT_FRAC, WIDTH, BITRATE])
            if video == "NO_MP4":
                sys.exit("Ce Chrome n'enregistre pas en MP4 : le mettre à jour.")
            data = base64.b64decode(video)
            if not data:
                sys.exit("Chrome n'a rien enregistré.")
            # MP4 classique (durée dans l'en-tête, un seul bloc) : boucle fiable sur Safari.
            try:
                data = defragment(data)
            except ValueError as e:
                sys.exit(f"MP4 produit inattendu : {e}")
            (work / "cut.mp4").write_bytes(data)
            poster = base64.b64decode(page.evaluate("s => poster(s)", "cut.mp4"))
            browser.close()
        # Les deux fichiers ensemble : pas de vidéo neuve avec une ancienne image.
        for dest, blob in ((mp4, data), (webp, poster)):
            part = dest.with_suffix(dest.suffix + ".part")
            part.write_bytes(blob)
        for dest in (mp4, webp):
            dest.with_suffix(dest.suffix + ".part").replace(dest)
    for f in (mp4, webp):
        print(f"{f.relative_to(out.parents[2])} : {f.stat().st_size // 1024} Ko")


if __name__ == "__main__":
    main()
