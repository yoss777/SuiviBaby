#!/usr/bin/env bash
# Tourne la vidéo du haut de page de suivibaby.com, filmée dans l'app.
#
# Usage : bash scripts/site-media/record-hero.sh <version> [secondes]
#   ex.  bash scripts/site-media/record-hero.sh 1.0.38 18
#
# Avant de lancer :
#   - téléphone Android branché ou en débogage Wi-Fi (adb devices le liste ;
#     s'il y en a plusieurs, exporter ANDROID_SERIAL) ;
#   - app ouverte sur l'accueil, avec le compte de test (enfant fictif « Léo ») ;
#   - personne prête à maintenir le micro et dire « Biberon de 150 ml »,
#     vérifier la fenêtre puis toucher « Confirmer ».
#
# Produit, dans public/assets/media :
#   hero-<version>.mp4   H.264, 720 × 1600, sans son, ~1 Mo
#   hero-<version>.webp  image d'attente (1re image), 720 × 1600
# Puis mettre à jour les deux chemins dans public/index.html (#hero-video).
#
# Pas de ffmpeg : l'enregistreur d'Android encode directement en H.264.
# La barre d'état passe en mode démo (heure fixe, aucune notification).
set -euo pipefail

VERSION="${1:?Usage : record-hero.sh <version> [secondes]}"
SECONDS_LIMIT="${2:-18}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/public/assets/media"
ADB="${ADB:-$HOME/Library/Android/sdk/platform-tools/adb}"
SHARP="$ROOT/functions/node_modules/sharp"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"; demo_off || true' EXIT

"$ADB" get-state >/dev/null || { echo "Aucun téléphone joignable (adb devices)." >&2; exit 1; }
[ -d "$SHARP" ] || { echo "sharp introuvable : lancer npm ci dans functions/." >&2; exit 1; }
mkdir -p "$OUT"

demo() { "$ADB" shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
demo_on() {
  "$ADB" shell settings put global sysui_demo_allowed 1
  demo enter
  demo clock -e hhmm 0940
  demo battery -e level 100 -e plugged false
  demo network -e wifi show -e level 4
  demo network -e mobile hide
  demo notifications -e visible false
}
demo_off() { demo exit; }

echo "Barre d'état en mode démo…"
demo_on
sleep 1

echo "Image d'attente…"
"$ADB" exec-out screencap -p > "$TMP/poster.png"

echo "Enregistrement de ${SECONDS_LIMIT} s : dictez maintenant « Biberon de 150 ml », puis Confirmer."
"$ADB" shell screenrecord --size 720x1600 --bit-rate 1200000 --time-limit "$SECONDS_LIMIT" /sdcard/hero.mp4
"$ADB" pull /sdcard/hero.mp4 "$OUT/hero-$VERSION.mp4" >/dev/null
"$ADB" shell rm /sdcard/hero.mp4

node -e '
const sharp = require(process.argv[1]);
sharp(process.argv[2]).resize(720, 1600, { fit: "cover", position: "top" })
  .webp({ quality: 80 }).toFile(process.argv[3])
  .then(() => console.log("Image d’attente prête."))
  .catch((e) => { console.error(e.message); process.exit(1); });
' "$SHARP" "$TMP/poster.png" "$OUT/hero-$VERSION.webp"

ls -lh "$OUT/hero-$VERSION.mp4" "$OUT/hero-$VERSION.webp"
echo "Mettre à jour poster et data-src de #hero-video dans public/index.html."
