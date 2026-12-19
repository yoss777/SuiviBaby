#!/usr/bin/env bash
# Métrique et alerte sur les appels sans preuve App Check (revue ECC S4, P1 16).
# Préalable à l'activation d'App Check (PR #140) : après l'activation, un pic de
# refus (anciennes versions, appareil sans attestation, build mal configuré)
# doit prévenir le propriétaire au lieu de passer pour des saisies qui échouent.
# Source : functions/src/shared/appCheck.js (monitorAppCheck) écrit
# « [AppCheck] <fonction>: UNVERIFIED (…) — enforcement=<bool> ».
# Crée ou met à jour (lib.sh). Usage : app-check-unverified.sh
set -euo pipefail
PROJECT=samaye-53723
export CLOUDSDK_PYTHON="${CLOUDSDK_PYTHON:-/usr/local/bin/python3.13}"
G="${GCLOUD:-gcloud}"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

cat > "$TMP/metric.yaml" <<'YAML'
name: app_check_unverified
description: Appels de fonctions sans preuve App Check (par fonction)
filter: resource.type="cloud_run_revision" AND (textPayload:"[AppCheck]" OR jsonPayload.message:"[AppCheck]") AND (textPayload:"UNVERIFIED" OR jsonPayload.message:"UNVERIFIED")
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

ensure_metric app_check_unverified "$TMP/metric.yaml"

CHANNEL=$(owner_channel)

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
ensure_policy "SuiviBaby — app_check_unverified" "$TMP/policy.json"
# Après l'activation (enforceAppCheck), firebase-functions rejette AVANT le code
# de la fonction : jeton absent = 401 sans aucun journal, jeton invalide =
# « Failed to validate AppCheck token. » puis 401 (firebase-functions 5.x,
# lib/common/providers/https.js). monitorAppCheck ne voit donc plus ces refus :
# cette seconde métrique compte les 401 des fonctions et ce journal. Un 401 peut
# aussi venir d'un jeton Auth invalide (rare : le SDK le rafraîchit).
cat > "$TMP/rejected.yaml" <<'YAML'
name: app_check_rejected
description: Appels refusés en 401 par les fonctions (App Check imposé, ou Auth invalide)
filter: resource.type="cloud_run_revision" AND (httpRequest.status=401 OR textPayload:"Failed to validate AppCheck token" OR jsonPayload.message:"Failed to validate AppCheck token")
labelExtractors:
  service: EXTRACT(resource.labels.service_name)
metricDescriptor:
  metricKind: DELTA
  valueType: INT64
  labels:
    - key: service
      valueType: STRING
YAML
ensure_metric app_check_rejected "$TMP/rejected.yaml"
cat > "$TMP/rejected-policy.json" <<JSON
{
  "displayName": "SuiviBaby — app_check_rejected",
  "documentation": { "content": "Appels refusés en 401 par les fonctions. Après l'activation d'App Check : versions sans App Check natif, appareil sans attestation, jeton de débogage absent. Retour arrière : ADR 0002 (APPCHECK_ENFORCE). Avant l'activation : jetons Auth invalides.", "mimeType": "text/markdown" },
  "combiner": "OR",
  "conditions": [{
    "displayName": "Plus de 5 refus 401 en 15 min",
    "conditionThreshold": {
      "filter": "metric.type=\"logging.googleapis.com/user/app_check_rejected\" AND resource.type=\"cloud_run_revision\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 5,
      "duration": "0s",
      "aggregations": [{ "alignmentPeriod": "900s", "perSeriesAligner": "ALIGN_SUM", "crossSeriesReducer": "REDUCE_SUM" }],
      "trigger": { "count": 1 }
    }
  }],
  "notificationChannels": ["$CHANNEL"],
  "enabled": true
}
JSON
ensure_policy "SuiviBaby — app_check_rejected" "$TMP/rejected-policy.json"
echo "OK"
