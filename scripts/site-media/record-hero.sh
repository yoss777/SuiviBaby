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
REMOTE=/sdcard/hero-raw.mp4
# Résolution réelle de l'écran du Samsung (S21 Ultra) : prise en HD.
SIZE="${SIZE:-1080x2400}"

# La prise brute montre tout l'écran (heure, notifications) : hors du dépôt.
case "$(cd "$(dirname "$RAW")" 2>/dev/null && pwd)/" in
  "$(cd "$(dirname "$0")/../.." && pwd)"/*) echo "Enregistrer la prise brute hors du dépôt." >&2; exit 1 ;;
esac
[ -d "$(dirname "$RAW")" ] || { echo "Dossier introuvable : $(dirname "$RAW")" >&2; exit 1; }
# Android plafonne screenrecord à 180 s.
if [ "$SECONDS_LIMIT" -gt 180 ]; then SECONDS_LIMIT=180; fi

STATE="$("$ADB" get-state 2>&1)" || {
  case "$STATE" in
    *"more than one"*) echo "Plusieurs appareils : exporter ANDROID_SERIAL (voir adb devices)." >&2 ;;
    *) echo "Aucun téléphone joignable (adb devices)." >&2 ;;
  esac
  exit 1
}

stop_recorder() {
  "$ADB" shell 'p=$(pidof screenrecord) && kill -INT $p' >/dev/null 2>&1 || true
}
# Attendre que l'enregistreur ait fini d'écrire le fichier (moov compris).
wait_recorder() {
  for _ in $(seq 1 20); do
    "$ADB" shell pidof screenrecord >/dev/null 2>&1 || return 0
    sleep 0.5
  done
}
trap '"$ADB" shell rm -f "$REMOTE" >/dev/null 2>&1 || true' EXIT
# Ctrl+C : arrêter l'enregistreur proprement, le fichier reste lisible.
trap 'stop_recorder' INT

echo "Prise de ${SECONDS_LIMIT} s en cours (Ctrl+C pour l'arrêter plus tôt)…"
"$ADB" shell screenrecord --size "$SIZE" --bit-rate 12000000 --time-limit "$SECONDS_LIMIT" "$REMOTE" \
  || echo "(enregistreur arrêté)"
trap - INT
wait_recorder
"$ADB" shell test -s "$REMOTE" || { echo "Vidéo vide ou absente (écran éteint ?) : la prise a échoué." >&2; exit 1; }
"$ADB" pull "$REMOTE" "$RAW" >/dev/null
echo "Prise enregistrée : $RAW (à supprimer après la découpe)"
echo "Repérer le début et la fin du bon passage, puis lancer cut-hero.py."
