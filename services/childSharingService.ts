// services/childSharingService.ts
import { auth, db, functions } from "@/config/firebase";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { httpsCallable } from "@/config/callable";
import { revokeChildAccess } from "@/services/accessRepository";
import { captureServiceError } from "@/utils/errorReporting";
import { createEmailNotVerifiedError, isEmailNotVerifiedError } from "@/utils/emailVerification";
import { createShareInvitationCF } from "@/services/premiumUsageService";

export interface ShareCode {
  code: string;
  childId: string;
  childName: string;
  createdBy: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  used: boolean;
  usedBy?: string;
  usedByEmail?: string;
  usedAt?: Timestamp;
}

export interface ShareInvitation {
  id?: string;
  childId: string;
  childName: string;
  inviterId: string;
  inviterEmail: string;
  invitedEmail: string;
  invitedUserId?: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: Timestamp;
}

/**
 * Crée un code de partage pour un enfant (valide 7 jours, un seul usage).
 *
 * Sprint 12.6 : le code est généré et écrit par la Cloud Function
 * createShareCode (aléa serveur, créateur vérifié owner/admin). Le client
 * n'écrit plus dans shareCodes.
 */
export async function createShareCode(childId: string): Promise<string> {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error("Utilisateur non connecté");

    const create = httpsCallable<{ childId: string }, { code: string; expiresAt: number }>(
      functions,
      "createShareCode",
    );
    const result = await create({ childId });
    return result.data.code;
  } catch (error: any) {
    if (error?.message === "Utilisateur non connecté") throw error;
    if (isEmailNotVerifiedError(error)) throw createEmailNotVerifiedError();
    if (error?.code === "functions/permission-denied") {
      throw new Error("Seul un parent de l'enfant peut créer un code de partage");
    }
    if (error?.code === "functions/resource-exhausted") {
      throw new Error("Trop de tentatives. Réessayez dans une minute.");
    }
    if (error?.code === "functions/not-found") {
      throw new Error("Enfant introuvable");
    }
    console.error("Erreur lors de la création du code de partage:", error);
    captureServiceError(error, { service: "childSharing", operation: "createShareCode" });
    throw error;
  }
}

/**
 * Passe un membre en « Parent » (admin) ou « Proche » (contributor).
 * Réservé au propriétaire : la Cloud Function setMemberRole écrit l'accès.
 */
export async function setMemberRole(
  childId: string,
  memberId: string,
  role: "admin" | "contributor",
): Promise<void> {
  try {
    const call = httpsCallable<
      { childId: string; memberId: string; role: string },
      { success: boolean; role: string }
    >(functions, "setMemberRole");
    await call({ childId, memberId, role });
  } catch (error: any) {
    if (error?.code === "functions/permission-denied") {
      throw new Error("Seul le propriétaire peut changer un rôle");
    }
    if (error?.code === "functions/failed-precondition") {
      throw new Error("Le rôle d'un propriétaire ne peut pas être modifié");
    }
    if (error?.code === "functions/not-found") {
      throw new Error("Membre introuvable");
    }
    if (error?.code === "functions/resource-exhausted") {
      throw new Error("Trop de tentatives. Réessayez dans une minute.");
    }
    console.error("Erreur lors du changement de rôle:", error);
    captureServiceError(error, { service: "childSharing", operation: "setMemberRole" });
    throw error;
  }
}

/**
 * Utilise un code de partage pour accéder à un enfant.
 *
 * B1.1 — délègue à la CF transactional redeemShareCodeCF. Les 3 reads/writes
 * Firestore individuels (race condition) sont remplacés par un seul appel
 * CF qui fait tout dans une transaction. Le rate limit anti brute-force,
 * le check d'existence d'accès, et la création du doc access se font
 * atomiquement côté serveur.
 */
export async function redeemShareCode(
  code: string,
): Promise<{ childId: string; childName: string }> {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error("Utilisateur non connecté");

    const redeem = httpsCallable<
      { code: string },
      { childId: string; childName: string }
    >(functions, "redeemShareCodeCF");
    const result = await redeem({ code: code.toUpperCase() });
    return result.data;
  } catch (error: any) {
    // Mapper les codes d'erreur Firebase Functions en messages user-friendly.
    if (isEmailNotVerifiedError(error)) throw createEmailNotVerifiedError();
    if (error?.code === "functions/not-found") {
      throw new Error("Code invalide ou expiré");
    }
    if (error?.code === "functions/already-exists") {
      throw new Error("Vous avez déjà accès à cet enfant");
    }
    if (error?.code === "functions/resource-exhausted") {
      throw new Error("Trop de tentatives. Réessayez dans une minute.");
    }
    if (error?.code === "functions/failed-precondition") {
      throw new Error(error.message || "Action impossible");
    }
    console.error("Erreur lors de l'utilisation du code:", error);
    captureServiceError(error, { service: "childSharing", operation: "redeemShareCode" });
    throw error;
  }
}

/**
 * Crée une invitation par email pour partager un enfant
 *
 * Workflow:
 * 1. User1 invite l'email de User2
 * 2. Le système trouve l'id de User2 basé sur son email
 * 3. Comparaison si l'id de User2 est dans la liste des parentIds de l'enfant
 * 4. Si oui → blocage (déjà lié)
 * 5. Si non → vérification s'il n'y a pas déjà une invitation en cours
 * 6. Si oui → blocage (doublon)
 * 7. Si non → envoi de l'invitation
 */
export async function createEmailInvitation(
  childId: string,
  childName: string,
  invitedEmail: string,
): Promise<string> {
  try {
    const user = auth.currentUser;
    if (!user || !user.email) throw new Error("Utilisateur non connecté");
    if (!childId) {
      console.error("Invitation: childId manquant", {
        childId,
        childName,
        inviterId: user.uid,
      });
      throw new Error("Enfant introuvable");
    }

    const invitedEmailLower = invitedEmail.trim().toLowerCase();

    const result = await createShareInvitationCF({
      childId,
      childName,
      invitedEmail: invitedEmailLower,
    });

    return result.data.id;
  } catch (error) {
    const rawCode = (error as { code?: string } | null)?.code;
    const reason = (error as { details?: { reason?: string } } | null)?.details?.reason;
    let code = rawCode;

    if (reason === "self-invite") code = "self-invite";
    if (isEmailNotVerifiedError(error)) code = "email-not-verified";
    if (reason === "already-pending") code = "already-pending";
    if (reason === "already-linked") code = "already-linked";
    if (reason === "sharing-limit") code = "sharing-limit";

    if (code === "already-linked") {
      (error as Error & { email?: string }).email = invitedEmail;
    }

    const expectedCodes = new Set([
      "self-invite",
      "email-not-verified",
      "already-linked",
      "already-pending",
      "sharing-limit",
    ]);
    if (!code || !expectedCodes.has(code)) {
      console.error("Erreur lors de la création de l'invitation:", error);
      captureServiceError(error, { service: "childSharing", operation: "createEmailInvitation" });
    }
    if (code) {
      (error as Error & { code?: string }).code = code;
    }
    throw error;
  }
}

/**
 * Recherche des invitations par adresse e-mail : seulement une adresse
 * vérifiée. Les règles l'exigeront (R15) ; l'acceptation l'exige déjà. Les
 * invitations liées au compte (invitedUserId) restent visibles dans tous les
 * cas.
 */
function canQueryByEmail(user: { email: string | null; emailVerified: boolean }): user is { email: string; emailVerified: true } {
  return !!user.email && user.emailVerified === true;
}

function isPermissionDenied(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? "";
  return code === "permission-denied" || code.endsWith("/permission-denied");
}

/**
 * Récupère les invitations en attente pour l'utilisateur connecté. Une
 * requête refusée (adresse non vérifiée, par exemple) n'efface pas les
 * résultats de l'autre.
 */
export async function getPendingInvitations(): Promise<ShareInvitation[]> {
  try {
    const user = auth.currentUser;
    if (!user) return [];

    const userIdQuery = query(
      collection(db, "shareInvitations"),
      where("invitedUserId", "==", user.uid),
      where("status", "==", "pending"),
    );
    const queries = [getDocs(userIdQuery)];
    if (canQueryByEmail(user)) {
      queries.push(
        getDocs(
          query(
            collection(db, "shareInvitations"),
            where("invitedEmail", "==", user.email.toLowerCase()),
            where("status", "==", "pending"),
          ),
        ),
      );
    }

    const results = await Promise.allSettled(queries);
    const invitesById = new Map<string, ShareInvitation>();
    for (const result of results) {
      if (result.status === "rejected") {
        if (!isPermissionDenied(result.reason)) {
          captureServiceError(result.reason, { service: "childSharing", operation: "getPendingInvitations" });
        }
        continue;
      }
      result.value.docs.forEach((docSnap) => {
        invitesById.set(docSnap.id, { id: docSnap.id, ...docSnap.data() } as ShareInvitation);
      });
    }
    return Array.from(invitesById.values());
  } catch (error) {
    console.error("Erreur lors de la récupération des invitations:", error);
    captureServiceError(error, { service: "childSharing", operation: "getPendingInvitations" });
    return [];
  }
}

/**
 * Écoute les invitations en temps réel
 */
export function listenToPendingInvitations(
  callback: (invitations: ShareInvitation[]) => void,
): () => void {
  const user = auth.currentUser;
  if (!user) {
    callback([]);
    return () => {};
  }

  const emailQuery = canQueryByEmail(user)
    ? query(
        collection(db, "shareInvitations"),
        where("invitedEmail", "==", user.email.toLowerCase()),
        where("status", "==", "pending"),
        limit(200),
      )
    : null;

  const userIdQuery = query(
    collection(db, "shareInvitations"),
    where("invitedUserId", "==", user.uid),
    where("status", "==", "pending"),
    limit(200)
  );

  let emailInvites: ShareInvitation[] = [];
  let userInvites: ShareInvitation[] = [];

  const mergeAndEmit = () => {
    const invitesById = new Map<string, ShareInvitation>();
    emailInvites.forEach((invite) => {
      if (invite.id) invitesById.set(invite.id, invite);
    });
    userInvites.forEach((invite) => {
      if (invite.id) invitesById.set(invite.id, invite);
    });
    callback(Array.from(invitesById.values()));
  };

  // Une écoute en erreur vide seulement sa propre part de la liste : avant,
  // callback([]) effaçait aussi les invitations de l'autre écoute.
  const unsubscribeEmail = emailQuery
    ? onSnapshot(
        emailQuery,
        (snapshot) => {
          emailInvites = snapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })) as ShareInvitation[];
          mergeAndEmit();
        },
        (error) => {
          if (!isPermissionDenied(error)) {
            console.error("Erreur écoute invitations (email):", error);
            captureServiceError(error, { service: "childSharing", operation: "listenToPendingInvitations.email" });
          }
          emailInvites = [];
          mergeAndEmit();
        },
      )
    : () => {};

  const unsubscribeUserId = onSnapshot(
    userIdQuery,
    (snapshot) => {
      userInvites = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as ShareInvitation[];
      mergeAndEmit();
    },
    (error) => {
      console.error("Erreur écoute invitations (uid):", error);
      captureServiceError(error, { service: "childSharing", operation: "listenToPendingInvitations.uid" });
      userInvites = [];
      mergeAndEmit();
    }
  );

  return () => {
    unsubscribeEmail();
    unsubscribeUserId();
  };
}

/**
 * Nettoie les invitations en doublon (même enfant, même destinataire).
 */
export async function cleanupDuplicatePendingInvitations(
  invitedEmail?: string,
): Promise<number> {
  const user = auth.currentUser;
  // Sa propre adresse non vérifiée : la recherche serait refusée (R15).
  if (!invitedEmail && user && !canQueryByEmail(user)) return 0;
  const email = (invitedEmail ?? user?.email ?? "").toLowerCase();
  if (!email) return 0;

  const q = query(
    collection(db, "shareInvitations"),
    where("invitedEmail", "==", email),
    where("status", "==", "pending"),
    limit(200)
  );

  const snapshot = await getDocs(q);
  if (snapshot.empty) return 0;

  const byChildId = new Map<string, typeof snapshot.docs>();
  snapshot.docs.forEach((docSnap) => {
    const data = docSnap.data() as ShareInvitation;
    const key = data.childId;
    const list = byChildId.get(key) ?? [];
    list.push(docSnap);
    byChildId.set(key, list);
  });

  const batch = writeBatch(db);
  let updatedCount = 0;

  byChildId.forEach((docs) => {
    if (docs.length <= 1) return;
    const sorted = [...docs].sort((a, b) => {
      const aTime = (a.data() as ShareInvitation).createdAt?.toMillis?.() ?? 0;
      const bTime = (b.data() as ShareInvitation).createdAt?.toMillis?.() ?? 0;
      return bTime - aTime;
    });
    const duplicates = sorted.slice(1);
    duplicates.forEach((dup) => {
      batch.update(dup.ref, { status: "rejected" });
      updatedCount += 1;
    });
  });

  if (updatedCount > 0) {
    await batch.commit();
  }

  return updatedCount;
}

/**
 * Supprime les invitations en attente si le destinataire est déjà lié à l'enfant.
 */
export async function cleanupAlreadyLinkedInvitations(
  invitedEmail?: string,
): Promise<number> {
  const user = auth.currentUser;
  // Sa propre adresse non vérifiée : la recherche serait refusée (R15).
  if (!invitedEmail && user && !canQueryByEmail(user)) return 0;
  const email = (invitedEmail ?? user?.email ?? "").toLowerCase();
  if (!email || !user?.uid) return 0;

  const q = query(
    collection(db, "shareInvitations"),
    where("invitedEmail", "==", email),
    where("status", "==", "pending"),
    limit(200)
  );

  const snapshot = await getDocs(q);
  if (snapshot.empty) return 0;

  const batch = writeBatch(db);
  let updatedCount = 0;

  await Promise.all(
    snapshot.docs.map(async (docSnap) => {
      const data = docSnap.data() as ShareInvitation;
      const accessDoc = await getDoc(
        doc(db, "children", data.childId, "access", user.uid)
      );
      if (accessDoc.exists()) {
        batch.update(docSnap.ref, { status: "rejected" });
        updatedCount += 1;
      }
    }),
  );

  if (updatedCount > 0) {
    await batch.commit();
  }

  return updatedCount;
}

/**
 * Accepte une invitation
 */
export async function acceptInvitation(invitationId: string): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error("Utilisateur non connecté");

    // B1.4 — délègue à la CF transactional acceptInvitationCF (race-free).
    const accept = httpsCallable<{ invitationId: string }, { success: boolean }>(
      functions,
      "acceptInvitationCF",
    );
    await accept({ invitationId });
  } catch (error: any) {
    if (isEmailNotVerifiedError(error)) throw createEmailNotVerifiedError();
    if (error?.code === "functions/not-found") {
      throw new Error("Invitation introuvable");
    }
    if (error?.code === "functions/permission-denied") {
      throw new Error("Cette invitation ne vous est pas destinée");
    }
    if (error?.code === "functions/failed-precondition") {
      throw new Error("Cette invitation a déjà été traitée");
    }
    if (error?.code === "functions/resource-exhausted") {
      throw new Error("Trop de tentatives. Réessayez dans une minute.");
    }
    console.error("Erreur lors de l'acceptation de l'invitation:", error);
    captureServiceError(error, { service: "childSharing", operation: "acceptInvitation" });
    throw error;
  }
}

/**
 * Refuse une invitation
 */
export async function rejectInvitation(invitationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, "shareInvitations", invitationId), {
      status: "rejected",
    });
  } catch (error) {
    console.error("Erreur lors du refus de l'invitation:", error);
    captureServiceError(error, { service: "childSharing", operation: "rejectInvitation" });
    throw error;
  }
}

/**
 * Récupère le code de partage actif pour un enfant (s'il existe)
 */
export async function getActiveShareCode(
  childId: string,
): Promise<string | null> {
  try {
    const user = auth.currentUser;
    if (!user) return null;

    const q = query(
      collection(db, "shareCodes"),
      where("childId", "==", childId),
      where("createdBy", "==", user.uid),
      where("used", "==", false),
    );

    const snapshot = await getDocs(q);

    // Trouver un code non expiré
    for (const doc of snapshot.docs) {
      const shareCode = doc.data() as ShareCode;
      if (shareCode.expiresAt.toDate() > new Date()) {
        return shareCode.code;
      }
    }

    return null;
  } catch (error) {
    console.error("Erreur lors de la récupération du code:", error);
    captureServiceError(error, { service: "childSharing", operation: "getActiveShareCode" });
    return null;
  }
}

/**
 * Écoute le code de partage actif pour un enfant (s'il existe).
 */
export function listenToActiveShareCode(
  childId: string,
  callback: (code: string | null) => void,
): () => void {
  const user = auth.currentUser;
  if (!user) {
    callback(null);
    return () => {};
  }

  const q = query(
    collection(db, "shareCodes"),
    where("childId", "==", childId),
    where("createdBy", "==", user.uid),
    where("used", "==", false),
  );

  return onSnapshot(q, (snapshot) => {
    let activeCode: string | null = null;
    for (const doc of snapshot.docs) {
      const shareCode = doc.data() as ShareCode;
      if (shareCode.expiresAt.toDate() > new Date()) {
        activeCode = shareCode.code;
        break;
      }
    }
    callback(activeCode);
  });
}

/**
 * Supprime un code de partage actif (non utilisé).
 */
export async function deleteShareCode(code: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Utilisateur non connecté");

  await deleteDoc(doc(db, "shareCodes", code));
}

/**
 * Supprime les codes de partage expirés (non utilisés) pour un enfant.
 */
export async function cleanupExpiredShareCodes(
  childId: string,
): Promise<number> {
  try {
    const user = auth.currentUser;
    if (!user) return 0;

    const q = query(
      collection(db, "shareCodes"),
      where("childId", "==", childId),
      where("createdBy", "==", user.uid),
      where("used", "==", false),
    );

    const snapshot = await getDocs(q);
    if (snapshot.empty) return 0;

    const now = new Date();
    const batch = writeBatch(db);
    let deleted = 0;

    snapshot.docs.forEach((docSnap) => {
      const shareCode = docSnap.data() as ShareCode;
      if (shareCode.expiresAt.toDate() <= now) {
        batch.delete(docSnap.ref);
        deleted += 1;
      }
    });

    if (deleted > 0) {
      await batch.commit();
    }

    return deleted;
  } catch (error) {
    console.warn("Erreur lors du nettoyage des codes expirés:", error);
    captureServiceError(error, { service: "childSharing", operation: "cleanupExpiredShareCodes" });
    return 0;
  }
}

/**
 * Retire l'accès d'un parent à un enfant.
 *
 * B1.3 — empêche le cas "dernier owner" : si la cible est owner et qu'aucun
 * autre owner n'existe, on refuse (sinon l'enfant devient orphelin sans
 * owner pour reprendre la gestion). Ce check n'est pas atomique (race
 * théorique : 2 owners A et B se suppriment simultanément), mais le risque
 * est marginal dans un usage humain et la mitigation totale demanderait
 * une transaction Firestore ou une CF.
 */
export async function removeParentAccess(
  childId: string,
  parentUid: string,
): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error("Utilisateur non connecté");

    const myAccess = await getDoc(
      doc(db, "children", childId, "access", user.uid)
    );
    if (!myAccess.exists() || myAccess.data().role !== "owner") {
      throw new Error("Vous n'avez pas la permission de retirer cet accès");
    }

    if (parentUid === user.uid) {
      throw new Error("Impossible de retirer votre propre accès owner");
    }

    // B1.3 — Lire l'access doc de la cible. Si la cible est owner, compter
    // les owners restants après suppression. Si zéro, refuser.
    const targetAccessRef = doc(db, "children", childId, "access", parentUid);
    const targetAccess = await getDoc(targetAccessRef);
    if (targetAccess.exists() && targetAccess.data().role === "owner") {
      const ownersSnap = await getDocs(
        query(
          collection(db, "children", childId, "access"),
          where("role", "==", "owner"),
        ),
      );
      if (ownersSnap.size <= 1) {
        throw new Error(
          "Impossible de retirer le dernier propriétaire de l'enfant. Promouvez d'abord un autre parent."
        );
      }
    }

    await revokeChildAccess(childId, parentUid);
  } catch (error) {
    console.error("Erreur lors du retrait de l'accès:", error);
    captureServiceError(error, { service: "childSharing", operation: "removeParentAccess" });
    throw error;
  }
}
