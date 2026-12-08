#!/usr/bin/env bash
# Local Android release build for SuiviBaby (EAS --local), with the settings
# that broke the 1.0.14 release when forgotten:
#   - ANDROID_HOME: the agent shell does not load ~/.zshrc ("SDK location not found")
#   - SENTRY_DISABLE_AUTO_UPLOAD: no Sentry auth token on this Mac
#   - nvm default Node (pinned in eas.json)
# Each failed attempt still consumes a remote versionCode, so check before
# launching rather than retrying blindly.
#
# Usage: build-android.sh <absolute-log-file-outside-the-repo>
# Prints VERSION_NAME, VERSION_CODE, SHA1, then AAB=<path> ONLY once the
# signature and verify-aab.sh (bundle content) pass; exit 6 or 7 otherwise.
# The build log can contain keystore details: never print it, delete it after.
set -uo pipefail

REPO="/Users/yoss/Projects/Samaye"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOG="${1:?usage: build-android.sh <absolute-log-file-outside-the-repo>}"
# Le journal peut contenir des détails du keystore : jamais dans le dépôt.
case "$LOG" in
  /*) ;;
  *) echo "ERROR: log path must be absolute" >&2; exit 1 ;;
esac
case "$LOG" in
  "$REPO"/*) echo "ERROR: log must be outside the repo (keystore details)" >&2; exit 1 ;;
esac
MIN_FREE_KB=$((9 * 1024 * 1024))   # ~9 GB needed (project copy, npm ci, Gradle cache)
WATCH_FLOOR_KB=$((1536 * 1024))    # stop the build under 1.5 GB free
EXPECTED_SHA1="AB:65:66:08:B6:FA:6F:04:B5:F8:8C:02:CC:E0:F5:AF:F1:64:EA:73"

cd "$REPO" || exit 1

free_kb=$(df -k / | tail -1 | awk '{print $4}')
if [ "$free_kb" -lt "$MIN_FREE_KB" ]; then
  echo "ERROR: only $((free_kb / 1024 / 1024)) GB free, ~9 GB needed. Ask Yoss before deleting anything." >&2
  exit 2
fi
[ -f google-services.json ] || { echo "ERROR: google-services.json missing at repo root" >&2; exit 2; }

# Leftovers of earlier local builds fill the disk.
rm -rf "${TMPDIR:-/tmp}"/eas-build-local-nodejs/* 2>/dev/null

# shellcheck disable=SC1091
source "$HOME/.nvm/nvm.sh" >/dev/null && nvm use default >/dev/null
export ANDROID_HOME="$HOME/Library/Android/sdk"
export SENTRY_DISABLE_AUTO_UPLOAD=true
export PATH="$HOME/.local/bin:$PATH:$ANDROID_HOME/platform-tools"

before=$(ls -t build-*.aab 2>/dev/null | head -1)

npx eas-cli build --local --platform android --profile production --non-interactive > "$LOG" 2>&1 &
BUILD_PID=$!

# Disk watchdog
while kill -0 "$BUILD_PID" 2>/dev/null; do
  avail=$(df -k / | tail -1 | awk '{print $4}')
  if [ "$avail" -lt "$WATCH_FLOOR_KB" ]; then
    echo "ERROR: low disk (${avail} KB), stopping the build" >&2
    pkill -f gradle; kill "$BUILD_PID" 2>/dev/null
    exit 3
  fi
  sleep 30
done
wait "$BUILD_PID"; status=$?

if [ "$status" -ne 0 ]; then
  echo "ERROR: build failed (exit $status). Reason:" >&2
  grep -A6 'What went wrong' "$LOG" | grep -viE 'password|storePass|keyPass|token' | head -12 >&2
  grep -E 'Incremented versionCode' "$LOG" >&2
  exit 4
fi

aab=$(ls -t build-*.aab 2>/dev/null | head -1)
if [ -z "$aab" ] || [ "$aab" = "$before" ]; then echo "ERROR: no new .aab produced" >&2; exit 5; fi

sha1=$(keytool -printcert -jarfile "$aab" 2>/dev/null | awk '/SHA1:/{print $2}')
vname=$(unzip -p "$aab" base/manifest/AndroidManifest.xml | strings | grep -E '^[0-9]+\.[0-9]+\.[0-9]+' | head -1 | tr -cd '0-9.')
vcode=$(grep -oE 'Incremented versionCode from [0-9]+ to [0-9]+' "$LOG" | awk '{print $NF}')

echo "VERSION_NAME=$vname"
echo "VERSION_CODE=$vcode"
echo "SHA1=$sha1"
if [ "$sha1" != "$EXPECTED_SHA1" ]; then echo "ERROR: unexpected signing SHA-1" >&2; exit 6; fi

# Contenu du bundle (App Check natif, Play Integrity, uses-feature facultatifs) :
# préalable à l'activation d'App Check, équivalent du contrôle de l'IPA iOS.
if ! bash "$SCRIPT_DIR/verify-aab.sh" "$aab"; then
  echo "ERROR: bundle check failed (see above). Do not upload this .aab." >&2
  exit 7
fi
echo "AAB=$REPO/$aab"
