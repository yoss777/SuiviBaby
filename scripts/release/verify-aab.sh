#!/usr/bin/env bash
# Vérifie un .aab Android avant l'envoi sur Play (préalable à l'activation
# d'App Check, revue ECC S4 P1 12). Équivalent Android du contrôle de l'IPA
# signée du workflow iOS :
#   1. App Check natif embarqué : extra.appCheck.nativeConfiguredAndroid === true
#      dans la configuration Expo du bundle (base/assets/app.config) ;
#   2. Play Integrity présent (classe du fournisseur dans le code du bundle) ;
#   3. uses-feature facultatifs : android.hardware.screen.portrait et
#      android.hardware.wifi avec required=false (sinon avertissement Play),
#      lus par aab-features.py dans le manifeste protobuf du bundle.
# Sans App Check natif, une fois l'enforcement activé sur les fonctions
# appelables (ADR 0002), tous leurs appels depuis Android seraient refusés.
#
# Usage : verify-aab.sh <fichier.aab>    Sortie : 0 si tout est bon, 7 sinon.
set -uo pipefail
AAB="${1:?usage: verify-aab.sh <fichier.aab>}"
[ -f "$AAB" ] || { echo "ERROR: $AAB introuvable" >&2; exit 7; }
fail=0

# 1. Drapeau App Check natif dans la configuration Expo embarquée.
cfg=$(unzip -p "$AAB" base/assets/app.config 2>/dev/null || true)
if [ -z "$cfg" ]; then
  echo "ERROR: configuration Expo absente du bundle (base/assets/app.config)" >&2; fail=1
else
  flag=$(printf '%s' "$cfg" | python3 -I -c 'import json,sys
try:
    c = json.load(sys.stdin)
    print("true" if (c.get("extra") or {}).get("appCheck", {}).get("nativeConfiguredAndroid") is True else "false")
except Exception:
    print("false")')
  if [ "$flag" != "true" ]; then
    echo "ERROR: App Check natif non activé dans le bundle (extra.appCheck.nativeConfiguredAndroid != true)" >&2; fail=1
  else
    echo "OK: App Check natif activé"
  fi
fi

# 2. Fournisseur Play Integrity présent dans le code.
# Lecture dans un fichier (un grep -q en bout de tube couperait unzip, et
# pipefail ferait échouer un bon bundle). « PlayIntegrity » survit à la
# minification mieux que le nom complet de la classe.
DEX_TMP=$(mktemp); trap 'rm -f "$DEX_TMP"' EXIT
unzip -p "$AAB" 'base/dex/*.dex' > "$DEX_TMP" 2>/dev/null || true
if [ -s "$DEX_TMP" ] && LC_ALL=C grep -aq "PlayIntegrity" "$DEX_TMP"; then
  echo "OK: fournisseur Play Integrity présent"
else
  echo "ERROR: fournisseur Play Integrity introuvable dans le bundle" >&2; fail=1
fi

# 3. uses-feature facultatifs : manifeste protobuf du bundle lu par aab-features.py
# (le bundletool du cache Gradle est une bibliothèque, pas un outil exécutable).
features=$(python3 -I "$(dirname "$0")/aab-features.py" "$AAB" 2>/dev/null || true)
if [ -z "$features" ]; then
  echo "ERROR: manifeste du bundle illisible" >&2; fail=1
else
  for feat in android.hardware.screen.portrait android.hardware.wifi; do
    if printf '%s\n' "$features" | grep -qx "$feat required=false"; then
      echo "OK: $feat facultatif"
    else
      echo "ERROR: $feat absent ou obligatoire dans le manifeste" >&2; fail=1
    fi
  done
fi

[ "$fail" -eq 0 ] || exit 7
echo "AAB_CHECK=ok"
