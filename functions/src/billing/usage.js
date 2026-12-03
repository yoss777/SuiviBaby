const admin = require("firebase-admin");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { hasChildRole } = require("../../accessControl");
const {
  FREE_TOTAL_PDF_EXPORTS,
  consumePediatricReport,
  getExportQuotaStatus,
  getPediatricReportStatus,
  getSharingQuotaStatus,
  getVoiceQuotaStatus,
  reserveVoiceQuota,
} = require("./quotas");
const { getSubscriptionState, hasUnlimitedFeature } = require("./subscription");
const { checkChildAccess } = require("../shared/access");
const { monitorAppCheck, withAppCheck } = require("../shared/appCheck");

/** Enfant supprimé (ou en cours de suppression) : plus de rapport. */
async function assertChildNotDeleted(db, childId) {
  const snap = await db.doc(`children/${childId}`).get();
  if (!snap.exists || snap.data().deletedAt) {
    throw new HttpsError("failed-precondition", "Cet enfant n'est plus disponible.");
  }
}

const getUsageQuotaStatus = onCall(
  withAppCheck({ region: "europe-west1", concurrency: 50 }, "getUsageQuotaStatus"),
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    monitorAppCheck(request, "getUsageQuotaStatus");

    const uid = request.auth.uid;
    const { feature, childId } = request.data || {};
    const db = admin.firestore();

    if (!["voice", "export", "sharing", "pediatricReport"].includes(feature)) {
      throw new HttpsError("invalid-argument", "Feature invalide.");
    }

    if (feature === "voice") {
      return await getVoiceQuotaStatus(db, uid);
    }

    if (feature === "export") {
      return await getExportQuotaStatus(db, uid);
    }

    if (!childId || typeof childId !== "string") {
      throw new HttpsError("invalid-argument", "childId est requis.");
    }

    if (feature === "pediatricReport") {
      // Rapport pour le pédiatre : Parents seulement (cadrage v2, D2).
      await checkChildAccess(db, uid, childId, ["owner", "admin"]);
      await assertChildNotDeleted(db, childId);
      return await getPediatricReportStatus(db, uid, childId);
    }

    const accessDoc = await db.doc(`children/${childId}/access/${uid}`).get();
    if (!accessDoc.exists || !hasChildRole(accessDoc.data(), ["owner", "admin"])) {
      throw new HttpsError("permission-denied", "Accès insuffisant à cet enfant.");
    }

    return await getSharingQuotaStatus(db, uid, childId);
  }
);

const consumeUsageQuota = onCall(
  withAppCheck({ region: "europe-west1", concurrency: 50 }, "consumeUsageQuota"),
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    monitorAppCheck(request, "consumeUsageQuota");

    const uid = request.auth.uid;
    const { feature, childIds } = request.data || {};
    const db = admin.firestore();

    if (!["voice", "export"].includes(feature)) {
      throw new HttpsError("invalid-argument", "Feature invalide.");
    }

    // B5.S1 — pour les features scopées par enfant (export PDF), exiger
    // que l'appelant ait accès à TOUS les enfants exportés. Quota reste
    // GLOBAL (1 export free, peu importe le nombre d'enfants) mais on
    // bloque l'exploit "consommer le quota pour un childId random qu'on
    // ne possède pas". Voice = user-level, pas de scope childId.
    if (feature === "export") {
      if (!Array.isArray(childIds) || childIds.length === 0) {
        throw new HttpsError("invalid-argument", "childIds (array non vide) requis pour les exports.");
      }
      if (childIds.length > 20) {
        // Garde-fou : 20 enfants en un export, c'est déjà énorme. Au-delà,
        // soit c'est un bug client, soit une tentative d'abus.
        throw new HttpsError("invalid-argument", "Trop d'enfants dans un seul export (max 20).");
      }
      for (const id of childIds) {
        if (typeof id !== "string" || id.trim().length === 0) {
          throw new HttpsError("invalid-argument", "childId invalide dans childIds.");
        }
        // Parents seulement : un Proche ne consomme pas l'essai (cadrage v2, D2).
        await checkChildAccess(db, uid, id, ["owner", "admin"]);
      }
    }

    if (feature === "voice") {
      return await reserveVoiceQuota(db, uid);
    }

    const subscriptionState = await getSubscriptionState(db, uid);
    if (hasUnlimitedFeature(subscriptionState, feature)) {
      return {
        feature,
        allowed: true,
        isUnlimited: true,
        used: 0,
        limit: null,
        remaining: null,
        resetDate: null,
      };
    }

    const usageRef = db.doc(`usage_limits/${uid}`);
    return await db.runTransaction(async (tx) => {
      const usageDoc = await tx.get(usageRef);
      const usageData = usageDoc.exists ? usageDoc.data() : {};

      const used = usageData.pdfExportCount || 0;
      if (used >= FREE_TOTAL_PDF_EXPORTS) {
        throw new HttpsError(
          "resource-exhausted",
          "Votre export gratuit a déjà été utilisé. Passez en Premium pour des exports illimités."
        );
      }

      tx.set(
        usageRef,
        {
          pdfExportCount: used + 1,
          lastPdfExportAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      return {
        feature: "export",
        allowed: true,
        isUnlimited: false,
        used: used + 1,
        limit: FREE_TOTAL_PDF_EXPORTS,
        remaining: Math.max(0, FREE_TOTAL_PDF_EXPORTS - (used + 1)),
        resetDate: null,
      };
    });
  }
);

/**
 * Rapport pour le pédiatre : vérifie le rôle (Parent), l'abonnement et le quota
 * gratuit (1 par enfant, 2 par compte) et le consomme AVANT l'impression.
 * Idempotent par requestId (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md §6).
 */
const startPediatricReport = onCall(
  withAppCheck({ region: "europe-west1", concurrency: 50 }, "startPediatricReport"),
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentification requise.");
    }
    monitorAppCheck(request, "startPediatricReport");

    const uid = request.auth.uid;
    const { childId, requestId } = request.data || {};
    if (typeof childId !== "string" || childId.trim().length === 0 || childId.length > 128) {
      throw new HttpsError("invalid-argument", "childId invalide.");
    }
    const db = admin.firestore();
    await checkChildAccess(db, uid, childId, ["owner", "admin"]);
    await assertChildNotDeleted(db, childId);
    return await consumePediatricReport(db, uid, childId, requestId);
  }
);

module.exports = {
  consumeUsageQuota,
  getUsageQuotaStatus,
  startPediatricReport,
};
