#!/usr/bin/env bash
# Étape 1 : filme une longue prise de l'écran du téléphone, pour la vidéo du
# haut de page de suivibaby.com. Étape 2 : cut-hero.py garde le bon passage.
#
# Usage : bash scripts/site-media/record-hero.sh <fichier.mp4> [secondes=120]
#
# Avant de lancer :
#   - téléphone Android branché ou en débogage Wi-Fi (adb devices le liste ;
#     s'il y en a plusieurs, exporter ANDROID_SERIAL) ;
#   - app ouverte en haut de l'accueil, compte de test (enfant fictif « Léo »).
# Pendant la prise, faire la scène autant de fois que nécessaire : maintenir
# le micro, dire « Biberon de 150 ml », Confirmer, OK, puis 5 s sans toucher.
#
# Pas de ffmpeg : l'enregistreur d'Android encode directement en H.264.
# Le mode démo de la barre d'état n'est pas utilisé : Samsung l'ignore ;
# cut-hero.py retire la barre d'état et la barre de navigation.
set -euo pipefail

RAW="${1:?Usage : record-hero.sh <fichier.mp4> [secondes]}"
SECONDS_LIMIT="${2:-120}"
ADB="${ADB:-$HOME/Library/Android/sdk/platform-tools/adb}"

"$ADB" get-state >/dev/null || { echo "Aucun téléphone joignable (adb devices)." >&2; exit 1; }

echo "Prise de ${SECONDS_LIMIT} s en cours (Ctrl+C pour l'arrêter plus tôt)…"
# Ctrl+C arrête l'enregistreur proprement : le fichier reste lisible.
trap '"$ADB" shell pkill -INT screenrecord || true' INT
"$ADB" shell screenrecord --size 720x1600 --bit-rate 4000000 --time-limit "$SECONDS_LIMIT" /sdcard/hero-raw.mp4 || true
trap - INT
sleep 1
"$ADB" pull /sdcard/hero-raw.mp4 "$RAW" >/dev/null
"$ADB" shell rm /sdcard/hero-raw.mp4
echo "Prise enregistrée : $RAW"
echo "Repérer le début et la fin du bon passage, puis lancer cut-hero.py."
