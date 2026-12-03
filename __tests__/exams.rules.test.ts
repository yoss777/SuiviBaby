/**
 * Examens obligatoires notés : children/{childId}/exams/{clé}
 * (docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md). Lus par tout aidant, écrits
 * par un Parent (owner, admin), clé de la table officielle, forme stricte,
 * jamais supprimés côté client, rien sur un enfant supprimé.
 *
 * Run: npm run test:rules (émulateurs Firestore + Storage).
 */
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "samaye-53723";

import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { readFileSync } from "fs";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

const PROJECT_ID = process.env.GCLOUD_PROJECT as string;
const MOTHER = "mother";
const FATHER = "father";
const NANNY = "nanny";
const STRANGER = "stranger";
const CHILD = "childExams";

let testEnv: RulesTestEnvironment;

const asUser = (uid: string) =>
  testEnv.authenticatedContext(uid, { email: `${uid}@test.com`, email_verified: true }).firestore();

const exam = (db: any, key = "m2") => doc(db, "children", CHILD, "exams", key);

const done = (uid: string, extra: Record<string, unknown> = {}) => ({
  doneAt: Timestamp.fromMillis(Date.now() - 86_400_000),
  hidden: false,
  markedBy: uid,
  updatedAt: serverTimestamp(),
  ...extra,
});

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as any;
    await setDoc(doc(db, "children", CHILD), { name: "Lina", birthDate: Timestamp.now(), ownerId: MOTHER });
    await setDoc(doc(db, "children", CHILD, "access", MOTHER), { userId: MOTHER, role: "owner", grantedBy: MOTHER });
    await setDoc(doc(db, "children", CHILD, "access", FATHER), { userId: FATHER, role: "admin", grantedBy: MOTHER });
    await setDoc(doc(db, "children", CHILD, "access", NANNY), { userId: NANNY, role: "contributor", grantedBy: MOTHER });
  });
});

describe("children/{childId}/exams", () => {
  it("un Parent note, retire la date ou masque ; tout aidant lit", async () => {
    await assertSucceeds(setDoc(exam(asUser(MOTHER)), done(MOTHER)));
    await assertSucceeds(setDoc(exam(asUser(FATHER)), done(FATHER, { doneAt: null })));
    await assertSucceeds(setDoc(exam(asUser(FATHER), "m3"), done(FATHER, { doneAt: null, hidden: true })));
    await assertSucceeds(getDoc(exam(asUser(NANNY))));
  });

  it("la nounou et un inconnu ne peuvent pas écrire ; l'inconnu ne lit pas", async () => {
    await assertFails(setDoc(exam(asUser(NANNY)), done(NANNY)));
    await assertFails(setDoc(exam(asUser(STRANGER)), done(STRANGER)));
    await assertFails(getDoc(exam(asUser(STRANGER))));
  });

  it("refuse une clé hors table, une date future, un champ en trop, un auteur usurpé", async () => {
    const db = asUser(MOTHER);
    await assertFails(setDoc(exam(db, "m1"), done(MOTHER)));
    await assertFails(setDoc(exam(db), done(MOTHER, { doneAt: Timestamp.fromMillis(Date.now() + 3 * 86_400_000) })));
    await assertFails(setDoc(exam(db), done(MOTHER, { note: "texte libre" })));
    await assertFails(setDoc(exam(db), done(FATHER)));
    await assertFails(setDoc(exam(db), done(MOTHER, { updatedAt: Timestamp.now() })));
    await assertFails(setDoc(exam(db), done(MOTHER, { hidden: "oui" })));
    await assertFails(setDoc(exam(db), done(MOTHER, { doneAt: Timestamp.fromDate(new Date(1990, 0, 1)) })));
    await assertFails(setDoc(exam(db), done(MOTHER, { hidden: true })));
  });

  it("aucune suppression côté client", async () => {
    await assertSucceeds(setDoc(exam(asUser(MOTHER)), done(MOTHER)));
    await assertFails(deleteDoc(exam(asUser(MOTHER))));
  });

  it("enfant supprimé : ni lecture ni écriture", async () => {
    await assertSucceeds(setDoc(exam(asUser(MOTHER)), done(MOTHER)));
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as any, "children", CHILD), { deletedAt: Timestamp.now() });
    });
    await assertFails(getDoc(exam(asUser(MOTHER))));
    await assertFails(setDoc(exam(asUser(MOTHER)), done(MOTHER, { doneAt: null })));
  });
});
