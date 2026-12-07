// hooks/useExamRemindersAllChildren.ts
//
// Rappels d'examen de TOUS les enfants dont on est Parent (revue ECC du 06/12,
// P1 19). La carte d'accueil ne suit que l'enfant affiché : le rappel d'un autre
// enfant pouvait sonner pour un examen déjà noté par l'autre parent. Au lancement,
// et quand le réglage ou la liste des enfants change, chaque autre enfant est
// relu (rôle, examens notés) puis son rappel replanifié ou annulé.
// Hors ligne ou en erreur : on ne touche à rien (pas d'annulation à l'aveugle).
import { useEffect } from "react";

import { getExamsFromServer } from "@/services/examRepository";
import { syncExamReminder } from "@/services/examReminderService";
import { parseBirthDateOrNull, type BirthDateInput } from "@/utils/ageUtils";
import { captureServiceError } from "@/utils/errorReporting";
import { computeExamSchedule } from "@/utils/examSchedule";
import { getUserChildAccess } from "@/utils/permissions";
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
): Promise<void> {
  const access = await getUserChildAccess(child.id, uid);
  const isParent = access?.role === "owner" || access?.role === "admin";
  if (!isParent || !enabled) {
    await syncExamReminder(child.id, [], false, quietHours);
    return;
  }
  const birth = parseBirthDateOrNull(child.birthDate);
  if (!birth) {
    await syncExamReminder(child.id, [], false, quietHours);
    return;
  }
  const records = await getExamsFromServer(child.id);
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

  useEffect(() => {
    if (!uid || enabled === null || !childrenKey) return undefined;
    let cancelled = false;
    const others = children.filter((c) => c.id !== activeChildId);
    void (async () => {
      for (const child of others) {
        if (cancelled) return;
        try {
          await resyncExamReminderForChild(child, uid, enabled, quietHours);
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
  }, [uid, enabled, activeChildId, childrenKey, qhKey]);
}
