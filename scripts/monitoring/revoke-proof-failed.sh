#!/usr/bin/env bash
# Métriques et alertes de revokeDeviceToken (révocation sans compte).
# - revoke_proof_failed (revue ECC S4, P1 6) : révocations sans preuve valide.
#   Plus de plafond global en Firestore : un flot de faux jetons doit se voir
#   (il reste borné par le plafond par instance, voir ci-dessous).
# - revoke_rate_limited (revue du 08/12, P1 22) : demandes refusées par le
#   plafond par instance (limit="instance", 300/min) ou par adresse
#   (limit="ip", 10/min). Le plafond par instance peut retarder de vraies
#   révocations pendant un flot : alerte dès qu'il se remplit.
# Source : functions/src/notifications/deviceToken.js journalise
# {"job":"revokeDeviceToken","revoked":…,"outcome":…,"limit":…}.
# Crée ou met à jour (lib.sh). Usage : revoke-proof-failed.sh
set -euo pipefail
PROJECT=samaye-53723
export CLOUDSDK_PYTHON="${CLOUDSDK_PYTHON:-/usr/local/bin/python3.13}"
G="${GCLOUD:-gcloud}"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

cat > "$TMP/proof.yaml" <<'YAML'
name: revoke_proof_failed
description: Révocations de jeton sans preuve valide (jeton inconnu ou autre compte)
filter: resource.type="cloud_run_revision" AND jsonPayload.job="revokeDeviceToken" AND jsonPayload.outcome="proof_failed"
YAML
ensure_metric revoke_proof_failed "$TMP/proof.yaml"

cat > "$TMP/limited.yaml" <<'YAML'
name: revoke_rate_limited
description: Révocations refusées par un plafond (limit=instance ou ip)
filter: resource.type="cloud_run_revision" AND jsonPayload.job="revokeDeviceToken" AND jsonPayload.outcome="rate_limited"
labelExtractors:
  limit: EXTRACT(jsonPayload.limit)
metricDescriptor:
  metricKind: DELTA
  valueType: INT64
  labels:
    - key: limit
      valueType: STRING
YAML
ensure_metric revoke_rate_limited "$TMP/limited.yaml"

CHANNEL=$(owner_channel)

# Une demande légitime déjà traitée compte aussi comme preuve invalide :
# seuil large (plus de 100 en 15 min), un flot anormal dépasse vite.
cat > "$TMP/proof-policy.json" <<JSON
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
ensure_policy "SuiviBaby — revoke_proof_failed" "$TMP/proof-policy.json"

# Plafond par instance atteint : un seul refus suffit (jamais en usage normal).
cat > "$TMP/limited-policy.json" <<JSON
{
  "displayName": "SuiviBaby — revoke_rate_limited",
  "documentation": { "content": "Le plafond par instance de revokeDeviceToken (300/min) est plein : un flot anonyme retarde peut-être de vraies révocations (l'app les retente pendant 30 jours). Vérifier l'origine dans les journaux ; compromis décrit dans l'ADR 0002.", "mimeType": "text/markdown" },
  "combiner": "OR",
  "conditions": [{
    "displayName": "Plafond par instance atteint",
    "conditionThreshold": {
      "filter": "metric.type=\"logging.googleapis.com/user/revoke_rate_limited\" AND resource.type=\"cloud_run_revision\" AND metric.label.limit=\"instance\"",
      "comparison": "COMPARISON_GT",
      "thresholdValue": 0,
      "duration": "0s",
      "aggregations": [{ "alignmentPeriod": "900s", "perSeriesAligner": "ALIGN_SUM", "crossSeriesReducer": "REDUCE_SUM" }],
      "trigger": { "count": 1 }
    }
  }],
  "notificationChannels": ["$CHANNEL"],
  "enabled": true
}
JSON
ensure_policy "SuiviBaby — revoke_rate_limited" "$TMP/limited-policy.json"
echo "OK"
