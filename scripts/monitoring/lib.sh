#!/usr/bin/env bash
# Fonctions communes aux scripts de monitoring : créer OU mettre à jour (revue
# du 08/12, P1 26). Relancer un script après une modification du filtre ou du
# seuil applique la modification au lieu d'afficher « déjà présente ».
# Attend PROJECT et G (commande gcloud) dans l'environnement appelant.

# ensure_metric <nom> <fichier de configuration YAML>
ensure_metric() {
  local name="$1" config="$2"
  if "$G" logging metrics describe "$name" --project "$PROJECT" >/dev/null 2>&1; then
    "$G" logging metrics update "$name" --project "$PROJECT" --config-from-file="$config" >/dev/null
    echo "Métrique mise à jour : $name"
  else
    "$G" logging metrics create "$name" --project "$PROJECT" --config-from-file="$config"
    echo "Métrique créée : $name"
  fi
}

# owner_channel : canal de notification « Propriétaire SuiviBaby »
owner_channel() {
  local ch
  ch=$("$G" alpha monitoring channels list --project "$PROJECT" \
    --filter='displayName="Propriétaire SuiviBaby"' --format="value(name)" | head -1)
  [ -n "$ch" ] || { echo "Canal « Propriétaire SuiviBaby » introuvable" >&2; return 1; }
  echo "$ch"
}

# ensure_policy <displayName> <fichier JSON de la politique>
ensure_policy() {
  local display="$1" file="$2" existing count
  existing=$("$G" alpha monitoring policies list --project "$PROJECT" \
    --filter="displayName=\"$display\"" --format="value(name)")
  count=$(printf '%s\n' "$existing" | grep -c . || true)
  if [ "$count" -gt 1 ]; then
    echo "Plusieurs alertes « $display » : à dédoublonner à la main" >&2; return 1
  elif [ "$count" -eq 1 ]; then
    "$G" alpha monitoring policies update "$existing" --project "$PROJECT" --policy-from-file="$file" >/dev/null
    echo "Alerte mise à jour : $display"
  else
    "$G" alpha monitoring policies create --project "$PROJECT" --policy-from-file="$file" >/dev/null
    echo "Alerte créée : $display"
  fi
}
