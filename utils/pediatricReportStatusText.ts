import type { UsageQuotaStatus } from "@/services/premiumUsageService";
import { formatLongDate } from "@/utils/pediatricReportAggregate";

/**
 * Texte d'état du rapport offert (écran « Préparer la visite »), compteur de
 * recréations compris. Fonction pure pour être testée (revue du 08/12, P1 28).
 */
export function pediatricReportStatusText(
  status: UsageQuotaStatus | null,
  statusError: boolean,
): string | null {
  if (statusError) return "Impossible de vérifier votre rapport offert pour le moment. Vous pourrez quand même créer le PDF si votre accès le permet.";
  const s = status;
  if (!s) return null;
  if (s.isUnlimited) return "Premium : rapports illimités.";
  if (s.allowed) {
    return "Le rapport de cet enfant vous est offert. L'aperçu est gratuit ; le rapport est compté quand vous créez le PDF. Vous pourrez ensuite le recréer 3 fois en 7 jours (période ou notes à corriger).";
  }
  if (s.usedForChild && (s.recreationsLeft ?? 0) > 0 && s.recreateUntil) {
    const n = s.recreationsLeft as number;
    return `Rapport offert utilisé. Vous pouvez encore le recréer ${n} fois, jusqu'au ${formatLongDate(new Date(s.recreateUntil))}.`;
  }
  if (s.usedForChild && s.recreateUntil && (s.recreationsLeft ?? 0) === 0) {
    return "Les 3 recréations du rapport offert de cet enfant sont utilisées.";
  }
  return s.usedForChild
    ? "Le rapport offert pour cet enfant a déjà été utilisé."
    : "Les rapports offerts de ce compte ont déjà été utilisés.";
}
