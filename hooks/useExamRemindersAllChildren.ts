// hooks/useExamRemindersAllChildren.ts
//
// Rappels d'examen de TOUS les enfants dont on est Parent (revue ECC du 06/12,
// P1 19). La carte d'accueil ne suit que l'enfant affiché : le rappel d'un autre
// enfant pouvait sonner pour un examen déjà noté par l'autre parent. Au lancement,
// et quand le réglage ou la liste des enfants change, chaque autre enfant est
// relu (rôle, examens notés) puis son rappel replanifié ou annulé.
// Hors ligne ou en erreur : on ne touche à rien (pas d'annulation à l'aveugle).
import { useEffect, useRef } from "react";

import { getExamsFromServer } from "@/services/examRepository";
import { syncExamReminder } from "@/services/examReminderService";
import { parseBirthDateOrNull, type BirthDateInput } from "@/utils/ageUtils";
import { captureServiceError } from "@/utils/errorReporting";
import { computeExamSchedule } from "@/utils/examSchedule";
import { getAccessDocFromServer } from "@/services/accessRepository";
import { useNotificationPermissionVersion } from "@/services/notificationPermissionStore";
import type { QuietHours } from "@/utils/quietHours";

export interface ReminderChild {
  id: string;
  birthDate: BirthDateInput;
}

/** Resynchronise un enfant. Exporté pour les tests. */
export async function resyncExamReminderForChild(
  child: ReminderChild,
  uid: string,
  enabled: boolean,
  quietHours: QuietHours | undefined,
  isCancelled: () => boolean = () => false,
): Promise<void> {
  // Réglage coupé : annuler suffit, sans lire le rôle.
  if (!enabled) {
    await syncExamReminder(child.id, [], false, quietHours);
    return;
  }
  // Lecture serveur (pas le cache) : un accès retiré ne doit pas replanifier.
  const accessSnap = await getAccessDocFromServer(child.id, uid);
  if (isCancelled()) return;
  const role = accessSnap.exists() ? (accessSnap.data() as { role?: string }).role : null;
  const isParent = role === "owner" || role === "admin";
  if (!isParent) {
    await syncExamReminder(child.id, [], false, quietHours);
    return;
  }
  const birth = parseBirthDateOrNull(child.birthDate);
  if (!birth) {
    await syncExamReminder(child.id, [], false, quietHours);
    return;
  }
  const records = await getExamsFromServer(child.id);
  // Relecture devenue périmée (enfant affiché entre-temps, la carte le suit en
  // direct) : ne pas écraser un rappel plus récent avec un instantané ancien.
  if (isCancelled()) return;
  await syncExamReminder(child.id, computeExamSchedule(birth, records, new Date()), true, quietHours);
}

export function useExamRemindersAllChildren(params: {
  children: ReminderChild[];
  activeChildId: string | null | undefined;
  uid: string | null | undefined;
  /** null tant que le réglage n'est pas lu : rien n'est fait. */
  enabled: boolean | null;
  quietHours?: QuietHours;
}): void {
  const { children, activeChildId, uid, enabled, quietHours } = params;
  // Clés primitives : pas de nouvelle passe à chaque rendu de l'accueil.
  const childrenKey = children
    .filter((c) => c.id !== activeChildId)
    .map((c) => `${c.id}:${String(c.birthDate ?? "")}`)
    .sort()
    .join(",");
  const qhKey = quietHours ? `${quietHours.enabled}|${quietHours.start}|${quietHours.end}|${quietHours.timeZone ?? ""}` : "";
  // Enfants déjà resynchronisés avec ce réglage : pas relus à chaque changement
  // d'enfant affiché (coût Firestore). Nouveau lancement = tout relu.
  const doneRef = useRef(new Set<string>());
  // Autorisation des notifications accordée (n'importe où) : nouvelle passe,
  // les clés « fait » calculées sans elle sont périmées.
  const permissionVersion = useNotificationPermissionVersion();

  useEffect(() => {
    // Attendre l'enfant affiché : sinon tous les enfants passent pour « autres ».
    if (!uid || enabled === null || !childrenKey || !activeChildId) return undefined;
    let cancelled = false;
    const isCancelled = () => cancelled;
    const others = children.filter((c) => c.id !== activeChildId);
    void (async () => {
      for (const child of others) {
        if (cancelled) return;
        const doneKey = `${uid}|${child.id}|${String(child.birthDate ?? "")}|${enabled}|${qhKey}|p${permissionVersion}`;
        if (doneRef.current.has(doneKey)) continue;
        try {
          await resyncExamReminderForChild(child, uid, enabled, quietHours, isCancelled);
          if (!cancelled) doneRef.current.add(doneKey);
        } catch (e) {
          captureServiceError(e, { service: "examReminders", operation: "resyncOtherChild" });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // childrenKey et qhKey résument children et quietHours.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, enabled, activeChildId, childrenKey, qhKey, permissionVersion]);
}
