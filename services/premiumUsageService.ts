import { functions } from "@/config/firebase";
import { httpsCallable } from "@/config/callable";

export type UsageFeature = "voice" | "export" | "sharing" | "pediatricReport";

export interface UsageQuotaStatus {
  feature: UsageFeature;
  allowed: boolean;
  isUnlimited: boolean;
  used: number;
  limit: number | null;
  remaining: number | null;
  resetDate: string | null;
  /** Rapport pour le pédiatre : rapport offert déjà utilisé pour cet enfant. */
  usedForChild?: boolean;
  /** Rapport pour le pédiatre : nouvel essai d'une requête déjà comptée. */
  replay?: boolean;
  /** Rapport offert : recréations encore possibles (3 en 7 jours), 0 si épuisées. */
  recreationsLeft?: number;
  /** Rapport offert : fin du délai de recréation (millisecondes), null sinon. */
  recreateUntil?: number | null;
}

const getUsageQuotaStatusCF = httpsCallable<
  { feature: UsageFeature; childId?: string },
  UsageQuotaStatus
>(functions, "getUsageQuotaStatus");

const consumeUsageQuotaCF = httpsCallable<
  { feature: Extract<UsageFeature, "voice" | "export">; childIds?: string[] },
  UsageQuotaStatus
>(functions, "consumeUsageQuota");

export const createShareInvitationCF = httpsCallable<
  { childId: string; childName?: string; invitedEmail: string },
  { id: string }
>(functions, "createShareInvitation");

export async function getUsageQuotaStatus(
  feature: UsageFeature,
  options?: { childId?: string },
): Promise<UsageQuotaStatus> {
  const result = await getUsageQuotaStatusCF({
    feature,
    childId: options?.childId,
  });
  return result.data;
}

export async function getVoiceUsageStatus(): Promise<UsageQuotaStatus> {
  return getUsageQuotaStatus("voice");
}

export async function getExportUsageStatus(): Promise<UsageQuotaStatus> {
  return getUsageQuotaStatus("export");
}

export async function getSharingUsageStatus(
  childId: string,
): Promise<UsageQuotaStatus> {
  return getUsageQuotaStatus("sharing", { childId });
}

export async function consumeVoiceQuota(): Promise<UsageQuotaStatus> {
  const result = await consumeUsageQuotaCF({ feature: "voice" });
  return result.data;
}

export async function consumeExportQuota(childIds: string[]): Promise<UsageQuotaStatus> {
  if (!Array.isArray(childIds) || childIds.length === 0) {
    throw new Error("childIds (array non vide) requis pour consommer le quota export.");
  }
  const result = await consumeUsageQuotaCF({ feature: "export", childIds });
  return result.data;
}

const startPediatricReportCF = httpsCallable<
  { childId: string; requestId: string },
  UsageQuotaStatus
>(functions, "startPediatricReport");

/** Rapport pour le pédiatre : rapport offert encore disponible pour cet enfant ? */
export async function getPediatricReportStatus(childId: string): Promise<UsageQuotaStatus> {
  return getUsageQuotaStatus("pediatricReport", { childId });
}

/**
 * Consomme le rapport offert (ou vérifie Premium) AVANT l'impression.
 * Idempotent : réutiliser le même `requestId` après un échec ne compte rien.
 */
export async function startPediatricReport(childId: string, requestId: string): Promise<UsageQuotaStatus> {
  const result = await startPediatricReportCF({ childId, requestId });
  return result.data;
}
