// services/examRepository.ts
//
// Examens obligatoires notés : children/{childId}/exams/{clé}
// (docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md §5). Un document par examen,
// identifiant déterministe : noter deux fois n'ajoute rien. Écriture directe
// par un Parent (règles Firestore) ; hors ligne, Firestore garde l'écriture et
// l'envoie au retour du réseau.

import {
  collection,
  doc,
  getDocsFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  type FirestoreError,
  type Unsubscribe,
} from "firebase/firestore";

import { db } from "@/config/firebase";
import type { ExamRecord } from "@/utils/examSchedule";

const examsCollection = (childId: string) => collection(db, "children", childId, "exams");

function toRecords(docs: { id: string; data: () => Record<string, unknown> }[]): Record<string, ExamRecord> {
  const records: Record<string, ExamRecord> = {};
  for (const d of docs) {
    const data = d.data();
    const doneAt = data.doneAt instanceof Timestamp ? data.doneAt.toDate() : null;
    records[d.id] = { doneAt, hidden: data.hidden === true };
  }
  return records;
}

/** Écoute les examens notés d'un enfant (mise à jour en direct entre co-parents). */
export function subscribeExams(
  childId: string,
  onNext: (records: Record<string, ExamRecord>) => void,
  onError?: (error: FirestoreError) => void,
): Unsubscribe {
  return onSnapshot(examsCollection(childId), (snap) => onNext(toRecords(snap.docs)), onError);
}

/** Lecture serveur (rapport pour le pédiatre : période « depuis le dernier examen »). */
export async function getExamsFromServer(childId: string): Promise<Record<string, ExamRecord>> {
  const snap = await getDocsFromServer(examsCollection(childId));
  return toRecords(snap.docs);
}

/** Note l'examen comme fait à la date donnée (jamais dans le futur). */
export function markExamDone(childId: string, key: string, date: Date, uid: string): Promise<void> {
  const safe = date.getTime() > Date.now() ? new Date() : date;
  return setDoc(doc(examsCollection(childId), key), {
    doneAt: Timestamp.fromDate(safe),
    hidden: false,
    markedBy: uid,
    updatedAt: serverTimestamp(),
  });
}

/** Annule la date notée (l'examen reprend son statut selon la période). */
export function clearExam(childId: string, key: string, uid: string): Promise<void> {
  return setDoc(doc(examsCollection(childId), key), {
    doneAt: null,
    hidden: false,
    markedBy: uid,
    updatedAt: serverTimestamp(),
  });
}

/** Masque un examen non noté (le parent ne souhaite pas le voir). */
export function hideExam(childId: string, key: string, uid: string): Promise<void> {
  return setDoc(doc(examsCollection(childId), key), {
    doneAt: null,
    hidden: true,
    markedBy: uid,
    updatedAt: serverTimestamp(),
  });
}
