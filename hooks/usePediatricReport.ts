// hooks/usePediatricReport.ts
//
// Rapport pour le pédiatre (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md) :
// collecte serveur → aperçu (gratuit) → consommation du rapport offert côté
// serveur AVANT l'impression → impression → avertissement → partage.
// Un nouvel essai après un échec réutilise le même requestId : rien n'est
// compté deux fois. Aucune donnée de santé n'est envoyée à Sentry.

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Print from "expo-print";
import { useCallback, useState } from "react";

import {
  collectPediatricReportData,
  EXPORT_OFFLINE_MESSAGE,
  ExportOfflineError,
  ReportRoleError,
} from "@/services/exportCollector";
import { getQueueSize } from "@/services/offlineQueueService";
import { trackOnboardingEvent } from "@/services/onboardingAnalytics";
import { getPediatricReportStatus, startPediatricReport, type UsageQuotaStatus } from "@/services/premiumUsageService";
import { adoptTempFile, deleteTempFile, shareTempFile } from "@/services/tempShareService";
import { parseBirthDateOrNull } from "@/utils/ageUtils";
import { captureServiceError } from "@/utils/errorReporting";
import { generateIdempotencyKey } from "@/utils/idempotencyKey";
import {
  buildPediatricReport,
  clampReportPeriod,
  defaultReportPeriod,
  toDate,
  type PediatricReportModel,
  type ReportPeriodChoice,
} from "@/utils/pediatricReportAggregate";
import { renderPediatricReportHtml } from "@/utils/pediatricReportHtml";

export interface ReportPreview {
  model: PediatricReportModel;
  html: string;
  truncated: boolean;
}

export type GenerateOutcome = "shared" | "cancelled" | "paywall" | "error";

/** Message d'erreur à montrer au parent (jamais le détail technique). */
export function reportErrorMessage(error: unknown): string {
  if (error instanceof ExportOfflineError) return EXPORT_OFFLINE_MESSAGE;
  if (error instanceof ReportRoleError) return error.message;
  return "Le rapport n'a pas pu être préparé. Réessayez dans quelques instants.";
}

const errorCode = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? "");

// Identifiant de requête gardé par enfant jusqu'au partage effectif : un nouvel
// aperçu, ou un redémarrage de l'app après une impression échouée, réutilise
// la requête déjà comptée au lieu de consommer (ou refuser) un nouveau rapport.
const requestKey = (childId: string) => `@suivibaby_pediatric_report_request_${childId}`;

async function getOrCreateRequestId(childId: string, uid: string): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(requestKey(childId));
    if (saved) return saved;
  } catch {
    // stockage indisponible : identifiant de session
  }
  const id = generateIdempotencyKey(uid);
  await AsyncStorage.setItem(requestKey(childId), id).catch(() => {});
  return id;
}

async function clearRequestId(childId: string): Promise<void> {
  await AsyncStorage.removeItem(requestKey(childId)).catch(() => {});
}

interface Options {
  childId: string;
  uid: string;
  /** Confirmation avant la feuille de partage (avertissement données de santé). */
  confirmShare: () => Promise<boolean>;
}

export function usePediatricReport({ childId, uid, confirmShare }: Options) {
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [status, setStatus] = useState<UsageQuotaStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await getPediatricReportStatus(childId));
    } catch (e) {
      captureServiceError(e, { service: "pediatricReport", operation: "status" });
      setStatus(null);
    }
  }, [childId]);

  const buildPreview = useCallback(
    async (choice: ReportPeriodChoice, custom: { from: Date; to: Date } | null, parentNotes: string) => {
      setLoading(true);
      setError(null);
      try {
        const now = new Date();
        const collected = await collectPediatricReportData(childId, uid, (growth) => {
          if (choice === "custom" && custom) return clampReportPeriod(custom.from, custom.to, now);
          if (choice === "last30") return defaultReportPeriod([], now);
          const dates = growth.map((g) => toDate(g.date as Date)).filter((d): d is Date => !!d);
          return defaultReportPeriod(dates, now);
        });
        const child = collected.child ?? {};
        const pendingCount = await getQueueSize().catch(() => 0);
        const model = buildPediatricReport({
          child: {
            name: typeof child.name === "string" ? child.name : "Enfant",
            birthDate: parseBirthDateOrNull(child.birthDate as never) ?? collected.period.from,
            sex: typeof child.gender === "string" ? child.gender : null,
            allergies: child.allergies,
            termWeeks: typeof child.termWeeks === "number" ? child.termWeeks : null,
          },
          events: collected.events as never,
          growthEvents: collected.growthEvents as never,
          period: collected.period,
          generatedAt: now,
          authorRoles: collected.authorRoles,
          pendingCount,
          parentNotes,
        });
        const next = { model, html: renderPediatricReportHtml(model), truncated: collected.truncated };
        setPreview(next);
        void trackOnboardingEvent("report_preview_opened", { days: model.quality.daysWithEntries });
        return next;
      } catch (e) {
        if (!(e instanceof ExportOfflineError) && !(e instanceof ReportRoleError)) {
          captureServiceError(e, { service: "pediatricReport", operation: "collect" });
        }
        setError(reportErrorMessage(e));
        setPreview(null);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [childId, uid],
  );

  const generate = useCallback(async (): Promise<GenerateOutcome> => {
    if (!preview || generating) return "error";
    setGenerating(true);
    setError(null);
    let uri: string | null = null;
    try {
      // 1. Rapport offert consommé (ou Premium vérifié) AVANT l'impression.
      const requestId = await getOrCreateRequestId(childId, uid);
      try {
        const result = await startPediatricReport(childId, requestId);
        setStatus(result);
      } catch (e) {
        if (errorCode(e).endsWith("resource-exhausted")) {
          void trackOnboardingEvent("report_paywall_seen", { used: status?.used ?? 0 });
          return "paywall";
        }
        throw e;
      }
      // 2. Impression (le même requestId reste valable en cas d'échec).
      ({ uri } = await Print.printToFileAsync({ html: preview.html, base64: false }));
      uri = await adoptTempFile(uri, `rapport_pediatre_${Date.now()}.pdf`);
      void trackOnboardingEvent("report_generated", { days: preview.model.quality.daysWithEntries });
      // 3. Avertissement données de santé, puis partage.
      if (!(await confirmShare())) {
        await deleteTempFile(uri);
        return "cancelled";
      }
      const shared = await shareTempFile(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
      if (!shared) {
        await deleteTempFile(uri);
        setError("Le partage n'est pas disponible sur cet appareil.");
        return "error";
      }
      await clearRequestId(childId); // rapport livré : le prochain est une nouvelle requête
      return "shared";
    } catch (e) {
      captureServiceError(e, { service: "pediatricReport", operation: "generate" });
      if (uri) await deleteTempFile(uri).catch(() => {});
      setError(reportErrorMessage(e));
      return "error";
    } finally {
      setGenerating(false);
    }
  }, [preview, generating, uid, childId, status?.used, confirmShare]);

  return { preview, status, loading, generating, error, refreshStatus, buildPreview, generate };
}
