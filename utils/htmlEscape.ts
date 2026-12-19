// Échappement HTML de tout texte saisi librement avant insertion dans un gabarit
// (rapport PDF généré par expo-print). Couvre aussi l'apostrophe : les valeurs
// peuvent finir dans un attribut.
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
