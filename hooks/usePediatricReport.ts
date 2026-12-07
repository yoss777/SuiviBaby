// hooks/usePediatricReport.ts
//
// Rapport pour le pédiatre (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md) :
// collecte serveur → aperçu (gratuit) → consommation du rapport offert côté
// serveur AVANT l'impression → impression → avertissement → partage.
// Un nouvel essai réutilise le même requestId (7 jours et 3 fois côté
// serveur) : rien n'est compté deux fois. Il est gardé même après le partage :
// la feuille de partage ne dit pas si le parent a vraiment partagé ou l'a
// fermée, et un rapport offert ne doit pas se perdre sur une feuille fermée. Aucune donnée de santé n'est envoyée
// à Sentry.

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Print from "expo-print";
import { useCallback, useEffect, useRef, useState } from "react";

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
  periodSinceExam,
  toDate,
  type PediatricReportModel,
  type ReportPeriodChoice,
} from "@/utils/pediatricReportAggregate";
import { renderPediatricReportHtml } from "@/utils/pediatricReportHtml";

export interface ReportPreview {
  /** Enfant de l'aperçu : un PDF n'est jamais créé pour un autre enfant. */
  childId: string;
  model: PediatricReportModel;
  html: string;
  truncated: boolean;
}

export type GenerateOutcome = "shared" | "cancelled" | "paywall" | "error";

export class IncompleteChildError extends Error {
  constructor() {
    super("La fiche de l'enfant est incomplète (date de naissance). Complétez-la, puis réessayez.");
    this.name = "IncompleteChildError";
  }
}

const errorCode = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? "");

export const CHILD_UNAVAILABLE_MESSAGE = "Cet enfant n'est plus disponible.";
export const ROLE_CHANGED_MESSAGE = "Seul un parent peut préparer le rapport pour le pédiatre.";

/** Message d'erreur à montrer au parent (jamais le détail technique). */
export function reportErrorMessage(error: unknown): string {
  if (error instanceof ExportOfflineError) return EXPORT_OFFLINE_MESSAGE;
  if (error instanceof ReportRoleError || error instanceof IncompleteChildError) return error.message;
  const code = errorCode(error);
  if (code.endsWith("failed-precondition")) return CHILD_UNAVAILABLE_MESSAGE;
  if (code.endsWith("permission-denied")) return ROLE_CHANGED_MESSAGE;
  return "Le rapport n'a pas pu être préparé. Réessayez dans quelques instants.";
}

export const SHARE_INTERRUPTED_NOTICE =
  "Le partage a été interrompu. Le rapport est déjà compté : vous pouvez le recréer et le partager sans qu'il soit recompté, pendant 7 jours.";

export const REPLAY_EXPIRED_NOTICE =
  "Le rapport offert de cet enfant a déjà été créé, et le délai pour le recréer gratuitement est dépassé.";

const replayExpired = (error: unknown) =>
  (error as { details?: { reason?: unknown } } | null)?.details?.reason === "replay-expired";

// Identifiant de requête gardé par enfant, même après le partage (la feuille ne
// dit pas si le parent a partagé) : un nouvel aperçu, un redémarrage ou un
// partage fermé réutilise la requête déjà comptée, jusqu'à « replay-expired ». Copie en mémoire si le stockage échoue.
const requestKey = (childId: string) => `@suivibaby_pediatric_report_request_${childId}`;
const memoryRequestIds = new Map<string, string>();

async function getOrCreateRequestId(childId: string, uid: string): Promise<string> {
  const inMemory = memoryRequestIds.get(childId);
  if (inMemory) return inMemory;
  try {
    const saved = await AsyncStorage.getItem(requestKey(childId));
    if (saved) {
      memoryRequestIds.set(childId, saved);
      return saved;
    }
  } catch {
    // stockage indisponible : la copie en mémoire suffit pour la session
  }
  const id = generateIdempotencyKey(uid);
  memoryRequestIds.set(childId, id);
  await AsyncStorage.setItem(requestKey(childId), id).catch(() => {});
  return id;
}

async function clearRequestId(childId: string): Promise<void> {
  memoryRequestIds.delete(childId);
  await AsyncStorage.removeItem(requestKey(childId)).catch(() => {});
}

/** Réservé aux tests : oublie les identifiants gardés en mémoire. */
export function __resetPediatricReportMemoryForTests(): void {
  memoryRequestIds.clear();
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
  const [statusError, setStatusError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  // Messages liés à l'enfant pour lequel ils ont été produits.
  const [messages, setMessages] = useState<{ childId: string; error: string | null; notice: string | null }>({
    childId,
    error: null,
    notice: null,
  });
  const setError = useCallback(
    (value: string | null) => setMessages((m) => ({ childId, error: value, notice: m.childId === childId ? m.notice : null })),
    [childId],
  );
  const setNotice = useCallback(
    (value: string | null) => setMessages((m) => ({ childId, notice: value, error: m.childId === childId ? m.error : null })),
    [childId],
  );
  // Verrous synchrones : deux appuis rapides ne lancent jamais deux opérations.
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  // Enfant courant : une réponse arrivée pour un autre enfant est ignorée.
  const childIdRef = useRef(childId);
  useEffect(() => {
    childIdRef.current = childId;
  }, [childId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Changement d'enfant : rien de l'enfant précédent n'est exposé ni utilisable
  // (aperçu et statut dérivés de l'enfant courant, sans effet de remise à zéro).
  const [statusChildId, setStatusChildId] = useState<string | null>(null);

  /** Réglage modifié après l'aperçu : il faut le refaire avant de créer le PDF. */
  const invalidate = useCallback(() => {
    setPreview(null);
    setNotice(null);
  }, [setNotice]);

  const refreshStatus = useCallback(async () => {
    try {
      const next = await getPediatricReportStatus(childId);
      if (!mountedRef.current || childIdRef.current !== childId) return;
      setStatus(next);
      setStatusChildId(childId);
      setStatusError(false);
    } catch (e) {
      if (!mountedRef.current || childIdRef.current !== childId) return;
      setStatus(null);
      setStatusChildId(childId);
      const code = errorCode(e);
      if (code.endsWith("failed-precondition") || code.endsWith("permission-denied")) {
        // Refus définitif : le dire, plutôt que « vous pourrez quand même ».
        setMessages({ childId, error: reportErrorMessage(e), notice: null });
        setStatusError(false);
        return;
      }
      captureServiceError(e, { service: "pediatricReport", operation: "status" });
      setStatusError(true);
    }
  }, [childId]);

  const buildPreview = useCallback(
    async (
      choice: ReportPeriodChoice,
      custom: { from: Date; to: Date } | null,
      parentNotes: string,
      lastExam: Date | null = null,
    ) => {
      if (busyRef.current) return null;
      busyRef.current = true;
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const now = new Date();
        const collected = await collectPediatricReportData(childId, uid, (growth) => {
          if (choice === "custom" && custom) return clampReportPeriod(custom.from, custom.to, now);
          if (choice === "lastExam" && lastExam) return periodSinceExam(lastExam, now);
          if (choice === "last30") return defaultReportPeriod([], now);
          const dates = growth.map((g) => toDate(g.date as Date)).filter((d): d is Date => !!d);
          return defaultReportPeriod(dates, now);
        });
        const child = collected.child;
        const birthDate = child ? parseBirthDateOrNull(child.birthDate as never) : null;
        if (!child || !birthDate) throw new IncompleteChildError();
        const pendingCount = await getQueueSize().catch(() => 0);
        const model = buildPediatricReport({
          child: {
            name: typeof child.name === "string" && child.name.trim() ? child.name : "Enfant",
            birthDate,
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
        const next: ReportPreview = {
          childId,
          model,
          html: renderPediatricReportHtml(model),
          truncated: collected.truncated,
        };
        if (mountedRef.current) setPreview(next);
        void trackOnboardingEvent("report_preview_opened", { days: model.quality.daysWithEntries });
        return next;
      } catch (e) {
        if (!(e instanceof ExportOfflineError) && !(e instanceof ReportRoleError) && !(e instanceof IncompleteChildError)) {
          captureServiceError(e, { service: "pediatricReport", operation: "collect" });
        }
        if (mountedRef.current) {
          setError(reportErrorMessage(e));
          setPreview(null);
        }
        return null;
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setLoading(false);
      }
    },
    [childId, uid, setError, setNotice],
  );

  const generate = useCallback(async (): Promise<GenerateOutcome> => {
    if (!preview || preview.childId !== childId || busyRef.current) return "error";
    busyRef.current = true;
    setGenerating(true);
    setError(null);
    setNotice(null);
    let uri: string | null = null;
    try {
      // 1. Rapport offert consommé (ou Premium vérifié) AVANT l'impression.
      const requestId = await getOrCreateRequestId(childId, uid);
      try {
        const result = await startPediatricReport(childId, requestId);
        if (mountedRef.current) {
          setStatus(result);
          setStatusChildId(childId);
        }
      } catch (e) {
        if (errorCode(e).endsWith("resource-exhausted")) {
          if (replayExpired(e)) {
            // Requête périmée : l'oublier, et dire pourquoi le rapport n'est plus offert.
            await clearRequestId(childId);
            if (mountedRef.current) setNotice(REPLAY_EXPIRED_NOTICE);
          }
          void trackOnboardingEvent("report_paywall_seen");
          return "paywall";
        }
        throw e;
      }
      // 2. Impression (le même requestId reste valable en cas d'échec).
      ({ uri } = await Print.printToFileAsync({ html: preview.html, base64: false }));
      uri = await adoptTempFile(uri, `rapport_pediatre_${Date.now()}.pdf`);
      void trackOnboardingEvent("report_generated", { days: preview.model.quality.daysWithEntries });
      // Écran quitté entre-temps : pas d'alerte ni de feuille de partage orpheline.
      if (!mountedRef.current) {
        await deleteTempFile(uri);
        return "cancelled";
      }
      // 3. Avertissement données de santé, puis partage.
      if (!(await confirmShare())) {
        await deleteTempFile(uri);
        return "cancelled";
      }
      let shared: boolean;
      try {
        shared = await shareTempFile(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
      } catch (shareError) {
        // Feuille interrompue : le rapport est compté, il pourra être recréé.
        captureServiceError(shareError, { service: "pediatricReport", operation: "share" });
        await deleteTempFile(uri);
        if (mountedRef.current) setNotice(SHARE_INTERRUPTED_NOTICE);
        return "cancelled";
      }
      if (!shared) {
        await deleteTempFile(uri);
        if (mountedRef.current) setError("Le partage n'est pas disponible sur cet appareil.");
        return "error";
      }
      // requestId gardé : la feuille se résout aussi quand on la ferme sans
      // partager. Le serveur borne les recréations (7 jours, 3 fois).
      return "shared";
    } catch (e) {
      captureServiceError(e, { service: "pediatricReport", operation: "generate" });
      if (uri) await deleteTempFile(uri).catch(() => {});
      if (mountedRef.current) setError(reportErrorMessage(e));
      return "error";
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setGenerating(false);
    }
  }, [preview, uid, childId, confirmShare, setError, setNotice]);

  const currentPreview = preview?.childId === childId ? preview : null;
  const sameChildStatus = statusChildId === childId;
  return {
    preview: currentPreview,
    status: sameChildStatus ? status : null,
    statusError: sameChildStatus && statusError,
    loading,
    generating,
    error: messages.childId === childId ? messages.error : null,
    notice: messages.childId === childId ? messages.notice : null,
    busy: loading || generating,
    invalidate,
    refreshStatus,
    buildPreview,
    generate,
  };
}
