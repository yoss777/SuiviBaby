// Révocation du jeton de notification d'un téléphone, sans compte connecté
// (SUIVI_ACTIONS R22).
//
// Cas visé : déconnexion hors ligne (ou forcée) sur un iPhone. Le document
// device_tokens/<jeton> ne peut plus être supprimé par l'app (les règles
// exigent l'authentification du propriétaire), et sur iOS la désinscription
// locale ne rend pas le jeton invalide : l'ancien compte continuait de
// recevoir ses rappels (type de soin, délai) sur ce téléphone
// jusqu'à la prochaine connexion. L'app garde le jeton en attente et appelle
// cette fonction au retour du réseau.
//
// Preuve : le jeton Expo lui-même (aléatoire, connu seulement du téléphone et
// du serveur). L'identifiant de l'ancien compte est exigé en plus : si un
// autre compte a repris le jeton sur ce téléphone (même document), son
// document n'est jamais supprimé. Réponse identique dans tous les cas, pour
// ne rien révéler sur l'existence d'un jeton.
const { createHash } = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

const { monitorAppCheck, withAppCheck } = require("../shared/appCheck");
const { checkRateLimit } = require("../shared/rateLimit");

const FUNCTION_NAME = "revokeDeviceToken";
const TOKEN_RE = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_PER_MINUTE = 10;
// Pas de plafond global AVANT la vérification (revue ECC S4, P1 6) : décompté
// sans preuve, il laissait un script anonyme le remplir et bloquer toutes les
// révocations légitimes. Le débit total est borné par la fonction elle-même
// (maxInstances et concurrency ci-dessous) ; une lecture coûte peu. Les preuves
// invalides sont comptées APRÈS la lecture, pour l'alerte (métrique
// revoke_proof_failed), sans jamais bloquer une demande valide.
const MAX_INSTANCES = 2;
const CONCURRENCY = 20;
// Plafond de coût en mémoire, par instance, AVANT tout accès Firestore : il
// borne la facture d'un flot soutenu (2 instances × 300/min). Compromis assumé
// (ADR 0002) : un flot anonyme peut encore le remplir et retarder les vraies
// révocations tant qu'il dure ; l'app les retente (30 jours) et l'alerte
// revoke_rate_limited (limit="instance") prévient dès la première minute pleine.
const MAX_PER_INSTANCE_PER_MINUTE = 300;
let instanceWindow = { start: 0, count: 0 };

/** Plafond par instance (fenêtre fixe d'une minute). Exporté pour les tests. */
function takeInstanceSlot(nowMs = Date.now()) {
  if (nowMs - instanceWindow.start >= 60_000) instanceWindow = { start: nowMs, count: 0 };
  if (instanceWindow.count >= MAX_PER_INSTANCE_PER_MINUTE) return false;
  instanceWindow.count += 1;
  return true;
}

function resetInstanceWindowForTests() {
  instanceWindow = { start: 0, count: 0 };
}
// Compteurs par adresse effacés par la politique TTL (rate_limits.expireAt).
const RATE_DOC_TTL_MS = 24 * 60 * 60 * 1000;
// Demande plus vieille que 30 jours : ignorée (l'app la jette aussi).
const MAX_QUEUE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Même identifiant de document que l'app (services/pushTokenService.ts). */
function tokenDocId(token) {
  return token.replace(/[^a-zA-Z0-9]/g, "_");
}

/**
 * Clé de limitation de débit par adresse IP (sans compte, pas d'uid). L'adresse
 * est hachée : elle n'apparaît pas en clair dans rate_limits (minimisation).
 */
function rateLimitKey(ip) {
  const digest = createHash("sha256").update(String(ip || "unknown")).digest("hex").slice(0, 32);
  return `revoke_ip_${digest}`;
}

function toMillis(value) {
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return typeof value === "number" ? value : NaN;
}

async function revokeDeviceTokenCore(db, data, ip, nowMs = Date.now()) {
  const token = data?.token;
  const userId = data?.userId;
  const queuedAt = data?.queuedAt;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) {
    throw new HttpsError("invalid-argument", "Jeton invalide.");
  }
  if (typeof userId !== "string" || !UID_RE.test(userId)) {
    throw new HttpsError("invalid-argument", "Compte invalide.");
  }
  if (typeof queuedAt !== "number" || !Number.isFinite(queuedAt) || queuedAt <= 0) {
    throw new HttpsError("invalid-argument", "Date invalide.");
  }
  if (!takeInstanceSlot(nowMs)) {
    console.log(JSON.stringify({ job: FUNCTION_NAME, revoked: false, outcome: "rate_limited", limit: "instance" }));
    throw new HttpsError("resource-exhausted", "Trop de requêtes. Réessayez dans une minute.");
  }
  const ipKey = rateLimitKey(ip);
  try {
    // Compteur daté dans la même transaction (TTL rate_limits.expireAt) : une
    // seule écriture par appel.
    await checkRateLimit(db, ipKey, "revokeDeviceToken", MAX_PER_MINUTE, {
      expireAt: admin.firestore.Timestamp.fromMillis(nowMs + RATE_DOC_TTL_MS),
    });
  } catch (e) {
    if (e?.code === "resource-exhausted") {
      console.log(JSON.stringify({ job: FUNCTION_NAME, revoked: false, outcome: "rate_limited", limit: "ip" }));
    }
    throw e;
  }
  if (nowMs - queuedAt > MAX_QUEUE_AGE_MS) {
    return { ok: true };
  }

  const ref = db.doc(`device_tokens/${tokenDocId(token)}`);
  let revoked = false;
  // proof_failed : jeton inconnu ou autre compte (abus, ou demande déjà
  // traitée) ; reregistered : jeton réécrit après la demande ; revoked : supprimé.
  let outcome = "proof_failed";
  await db.runTransaction(async (tx) => {
    // Transaction rejouée : on repart de zéro (pas de « revoked » d'un essai annulé).
    outcome = "proof_failed";
    revoked = false;
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const doc = snap.data() || {};
    if (doc.token !== token || doc.userId !== userId) return;
    outcome = "reregistered";
    // Jeton réinscrit après la demande (même compte reconnecté sur ce
    // téléphone, requête arrivée en retard) : on ne supprime pas le document
    // tout juste réécrit. lastUsedAt et queuedAt viennent de la même horloge,
    // celle du téléphone.
    const lastUsed = toMillis(doc.lastUsedAt);
    if (Number.isFinite(lastUsed) && lastUsed > queuedAt) return;
    tx.delete(ref);
    revoked = true;
    outcome = "revoked";
  });
  console.log(JSON.stringify({ job: FUNCTION_NAME, revoked, outcome }));
  return { ok: true };
}

const revokeDeviceToken = onCall(
  withAppCheck({ region: "europe-west1", maxInstances: MAX_INSTANCES, concurrency: CONCURRENCY }, FUNCTION_NAME),
  async (request) => {
    monitorAppCheck(request, FUNCTION_NAME);
    return revokeDeviceTokenCore(admin.firestore(), request.data, request.rawRequest?.ip);
  },
);

module.exports = {
  revokeDeviceToken,
  revokeDeviceTokenCore,
  tokenDocId,
  rateLimitKey,
  takeInstanceSlot,
  resetInstanceWindowForTests,
};
