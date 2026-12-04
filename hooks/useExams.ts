// hooks/useExams.ts
// Calendrier des examens d'un enfant : examens notés (en direct) + calcul pur.
import { useEffect, useMemo, useState } from "react";

import { subscribeExams } from "@/services/examRepository";
import { parseBirthDateOrNull, type BirthDateInput } from "@/utils/ageUtils";
import { captureServiceError } from "@/utils/errorReporting";
import { computeExamSchedule, type ExamRecord, type ScheduledExam } from "@/utils/examSchedule";

export function useExams(childId: string | null | undefined, birthDate: BirthDateInput) {
  const [records, setRecords] = useState<{ childId: string; data: Record<string, ExamRecord> } | null>(null);
  const [error, setError] = useState<{ childId: string } | null>(null);

  useEffect(() => {
    if (!childId) return undefined;
    return subscribeExams(
      childId,
      (data) => {
        setRecords({ childId, data });
        // Données revenues après une coupure : l'erreur passée ne masque plus rien.
        setError(null);
      },
      (e) => {
        captureServiceError(e, { service: "exams", operation: "subscribe" });
        setError({ childId });
      },
    );
  }, [childId]);

  const birth = useMemo(() => parseBirthDateOrNull(birthDate), [birthDate]);
  const current = records && records.childId === childId ? records.data : null;
  // Recalcul quotidien suffisant : la date du jour ne change qu'à minuit.
  const dayKey = new Date().toDateString();

  const schedule: ScheduledExam[] = useMemo(
    () => (birth ? computeExamSchedule(birth, current ?? {}, new Date()) : []),
    // dayKey : nouveau calcul au changement de jour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [birth, current, dayKey],
  );

  return {
    schedule,
    records: current,
    loading: Boolean(childId) && !current && !(error && error.childId === childId),
    error: Boolean(error && error.childId === childId),
    hasBirthDate: Boolean(birth),
  };
}
