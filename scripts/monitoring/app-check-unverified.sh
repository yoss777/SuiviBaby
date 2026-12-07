#!/usr/bin/env bash
# Métrique et alerte sur les appels sans preuve App Check (revue ECC S4, P1 16).
# Préalable à l'activation d'App Check (PR #140) : après l'activation, un pic de
# refus (anciennes versions, appareil sans attestation, build mal configuré)
# doit prévenir le propriétaire au lieu de passer pour des saisies qui échouent.
# Source : functions/src/shared/appCheck.js (monitorAppCheck) écrit
# « [AppCheck] <fonction>: UNVERIFIED (…) — enforcement=<bool> ».
# Idempotent : relancer ne recrée rien. Usage : app-check-unverified.sh
set -euo pipefail
PROJECT=samaye-53723
export CLOUDSDK_PYTHON="${CLOUDSDK_PYTHON:-/usr/local/bin/python3.13}"
G="${GCLOUD:-gcloud}"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/metric.yaml" <<'YAML'
name: app_check_unverified
description: Appels de fonctions sans preuve App Check (par fonction)
filter: resource.type="cloud_run_revision" AND textPayload:"[AppCheck]" AND textPayload:"UNVERIFIED"
labelExtractors:
  function: 'REGEXP_EXTRACT(textPayload, "AppCheck. ([A-Za-z0-9_]+): UNVERIFIED")'
  enforced: 'REGEXP_EXTRACT(textPayload, "enforcement=(true|false)")'
metricDescriptor:
  metricKind: DELTA
  valueType: INT64
  labels:
    - key: function
      valueType: STRING
    - key: enforced
      valueType: STRING
YAML

if "$G" logging metrics describe app_check_unverified --project "$PROJECT" >/dev/null 2>&1; then
  echo "Métrique déjà présente : app_check_unverified"
else
  "$G" logging metrics create app_check_unverified --project "$PROJECT" --config-from-file="$TMP/metric.yaml"
fi

CHANNEL=$("$G" alpha monitoring channels list --project "$PROJECT" \
  --filter='displayName="Propriétaire SuiviBaby"' --format="value(name)" | head -1)
[ -n "$CHANNEL" ] || { echo "Canal « Propriétaire SuiviBaby » introuvable" >&2; exit 1; }

if "$G" alpha monitoring policies list --project "$PROJECT" \
     --filter='displayName="SuiviBaby — app_check_unverified"' --format="value(name)" | grep -q .; then
  echo "Alerte déjà présente : SuiviBaby — app_check_unverified"
else
  # Seuil : plus de 3 appels sans preuve en 15 min (quelques refus isolés
  # d'anciennes versions sont attendus ; un pic signale un vrai problème).
  cat > "$TMP/policy.json" <<JSON
{
  "displayName": "SuiviBaby — app_check_unverified",
  "documentation": { "content": "Appels sans preuve App Check. Voir docs/FIREBASE_MONITORING.md et ADR 0002 : versions anciennes, build sans App Check natif (verify-aab.sh), jetons de débogage. Avant l'activation, enforcement=false.", "mimeType": "text/markdown" },
  "combiner": "OR",
  "conditions": [{
    "displayName": "Plus de 3 appels sans preuve en 15 min",
    "conditionThreshold": {
      "filter": "metric.type=\"logging.googleapis.com/user/app_check_unverified\" AND resource.type=\"cloud_run_revision\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 3,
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
