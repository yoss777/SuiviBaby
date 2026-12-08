#!/usr/bin/env bash
# Métrique et alerte sur les révocations de jeton sans preuve valide (revue ECC
# S4, P1 6). revokeDeviceToken n'a plus de plafond global avant la
# vérification : un flot de faux jetons ne bloque plus les vraies révocations,
# mais il doit se voir. Source : functions/src/notifications/deviceToken.js
# journalise {"job":"revokeDeviceToken","revoked":…,"outcome":"proof_failed"}.
# Idempotent. Usage : revoke-proof-failed.sh
set -euo pipefail
PROJECT=samaye-53723
export CLOUDSDK_PYTHON="${CLOUDSDK_PYTHON:-/usr/local/bin/python3.13}"
G="${GCLOUD:-gcloud}"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

if "$G" logging metrics describe revoke_proof_failed --project "$PROJECT" >/dev/null 2>&1; then
  echo "Métrique déjà présente : revoke_proof_failed"
else
  "$G" logging metrics create revoke_proof_failed --project "$PROJECT" \
    --description="Révocations de jeton sans preuve valide (jeton inconnu ou autre compte)" \
    --log-filter='resource.type="cloud_run_revision" AND jsonPayload.job="revokeDeviceToken" AND jsonPayload.outcome="proof_failed"'
fi

CHANNEL=$("$G" alpha monitoring channels list --project "$PROJECT" \
  --filter='displayName="Propriétaire SuiviBaby"' --format="value(name)" | head -1)
[ -n "$CHANNEL" ] || { echo "Canal « Propriétaire SuiviBaby » introuvable" >&2; exit 1; }

if "$G" alpha monitoring policies list --project "$PROJECT" \
     --filter='displayName="SuiviBaby — revoke_proof_failed"' --format="value(name)" | grep -q .; then
  echo "Alerte déjà présente : SuiviBaby — revoke_proof_failed"
else
  # Une demande légitime déjà traitée compte aussi comme preuve invalide :
  # seuil large (plus de 100 en 15 min), un flot anormal dépasse vite.
  cat > "$TMP/policy.json" <<JSON
{
  "displayName": "SuiviBaby — revoke_proof_failed",
  "documentation": { "content": "Flot de révocations de jeton sans preuve valide (revokeDeviceToken, sans compte ni App Check). Les révocations légitimes passent toujours ; vérifier l'origine (journaux), le coût, et au besoin baisser maxInstances.", "mimeType": "text/markdown" },
  "combiner": "OR",
  "conditions": [{
    "displayName": "Plus de 100 preuves invalides en 15 min",
    "conditionThreshold": {
      "filter": "metric.type=\"logging.googleapis.com/user/revoke_proof_failed\" AND resource.type=\"cloud_run_revision\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 100,
      "duration": "0s",
      "aggregations": [{ "alignmentPeriod": "900s", "perSeriesAligner": "ALIGN_SUM", "crossSeriesReducer": "REDUCE_SUM" }],
      "trigger": { "count": 1 }
    }
  }],
  "notificationChannels": ["$CHANNEL"],
  "enabled": true
}
JSON
  "$G" alpha monitoring policies create --project "$PROJECT" --policy-from-file="$TMP/policy.json"
fi
echo "OK"
