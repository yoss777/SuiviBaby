const admin = require("firebase-admin");
const { createHash, randomInt } = require("node:crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { checkRateLimit } = require("../shared/rateLimit");
const { newResend } = require("../shared/runtime");

// ============================================
// FONCTION DE RÉTRACTATION (art. L221-21 et D221-5 du Code de la consommation)
// ============================================
//
// Page publique https://suivibaby.com/retractation → réécriture Hosting
// /api/retractation → cette fonction (même origine, pas de CORS). Sans compte :
// la demande est enregistrée dans withdrawalRequests (aucun accès client), puis
// un accusé de réception (support durable) part immédiatement à l'adresse
// saisie, avec copie à support@suivibaby.com. Si l'e-mail échoue, la demande
// reste enregistrée et la page affiche quand même le numéro.

const FUNCTION_NAME = "withdrawalRequest";
const COLLECTION = "withdrawalRequests";
const SUPPORT_EMAIL = "support@suivibaby.com";
const FROM = "Suivi Baby <noreply@suivibaby.com>";

/** Corps JSON accepté au plus (octets) : le formulaire en fait moins de 1 Ko. */
const MAX_BODY_BYTES = 4 * 1024;
/** Champ piège invisible : un humain le laisse vide. */
const HONEYPOT_FIELD = "website";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Par adresse IP (hachée) : 5 demandes par heure. */
const MAX_PER_IP_PER_HOUR = 5;
/** Par e-mail (haché) : 3 demandes par 24 h, contre l'envoi d'e-mails en rafale à un tiers. */
const MAX_PER_EMAIL_PER_DAY = 3;
/** Plafond par instance, toutes adresses confondues (fenêtre fixe d'une minute). */
const MAX_PER_INSTANCE_PER_MINUTE = 30;
/**
 * Conservation d'une demande : 5 ans (prescription des actions entre commerçant
 * et consommateur, art. 2224 du Code civil), puis effacement par la politique
 * TTL withdrawalRequests.expireAt (firestore.indexes.json).
 */
const RETENTION_MS = 5 * 365 * DAY_MS;
/** Compteurs effacés par la politique TTL (rate_limits.expireAt). */
const RATE_DOC_TTL_MS = DAY_MS + HOUR_MS;

const STORES = { app_store: "App Store (Apple)", google_play: "Google Play" };
const PLANS = { monthly: "Abonnement mensuel", annual: "Abonnement annuel", lifetime: "Achat à vie" };

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Google : GPA.1234-5678-9012-34567 (éventuellement ..0 pour un renouvellement) ;
// Apple : n° de commande (MT5Q2XXXXX) ou identifiant de transaction (chiffres).
const ORDER_ID_RE = /^(?:GPA\.\d{4}-\d{4}-\d{4}-\d{4,6}(?:\.\.\d{1,4})?|[A-Za-z0-9]{6,40})$/;
// Caractères de contrôle et séparateurs de ligne Unicode, refusés dans le nom.
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Lettres du numéro de demande, sans 0/O ni 1/I/L (lecture au téléphone).
const ID_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

let instanceWindow = { start: 0, count: 0 };

/** Plafond par instance. Exporté pour les tests. */
function takeInstanceSlot(nowMs = Date.now()) {
  if (nowMs - instanceWindow.start >= 60_000) instanceWindow = { start: nowMs, count: 0 };
  if (instanceWindow.count >= MAX_PER_INSTANCE_PER_MINUTE) return false;
  instanceWindow.count += 1;
  return true;
}

function resetInstanceWindowForTests() {
  instanceWindow = { start: 0, count: 0 };
}

/** Empreinte courte : ni l'IP ni l'e-mail n'apparaissent en clair dans rate_limits. */
function hashKey(prefix, value) {
  const digest = createHash("sha256").update(String(value || "unknown")).digest("hex").slice(0, 32);
  return `${prefix}_${digest}`;
}

/**
 * Adresse du client. Derrière Firebase Hosting, fastly-client-ip est posé par
 * le CDN (le client ne peut pas l'imposer) ; sinon première entrée de
 * X-Forwarded-For, puis req.ip.
 */
function clientIp(req) {
  const fastly = req.headers?.["fastly-client-ip"];
  if (typeof fastly === "string" && fastly) return fastly.trim();
  const xff = req.headers?.["x-forwarded-for"];
  if (typeof xff === "string" && xff) return xff.split(",")[0].trim();
  return req.ip || "unknown";
}

/** Numéro de demande lisible : RET-AAAAMMJJ-XXXXXX (date de Paris). */
function newRequestId(now = new Date()) {
  const day = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(now)
    .replace(/-/g, "");
  let suffix = "";
  for (let i = 0; i < 6; i += 1) suffix += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  return `RET-${day}-${suffix}`;
}

/** « 17 décembre 2026 à 14:05 » (heure de Paris). */
function formatParis(date) {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    dateStyle: "long",
    timeStyle: "short",
  }).format(date);
}

function formatPurchaseDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", dateStyle: "long" }).format(new Date(Date.UTC(y, m - 1, d)));
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Valide le corps de la demande. Renvoie { value } ou { errors } (champ →
 * message en français, affiché sous le champ par la page).
 */
function validateWithdrawal(body, nowMs = Date.now()) {
  const errors = {};
  const src = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const str = (k) => (typeof src[k] === "string" ? src[k].trim() : "");

  const name = str("name").replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 100 || CONTROL_RE.test(name)) {
    errors.name = "Indiquez votre nom (2 à 100 caractères).";
  }

  const email = str("email").toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    errors.email = "Indiquez l'adresse e-mail de votre compte SuiviBaby (exemple : nom@domaine.fr).";
  }

  const store = str("store");
  if (!Object.hasOwn(STORES, store)) errors.store = "Choisissez le store de l'achat : App Store ou Google Play.";

  const plan = str("plan");
  if (!Object.hasOwn(PLANS, plan)) errors.plan = "Choisissez la formule achetée : mensuelle, annuelle ou à vie.";

  const purchaseDate = str("purchaseDate");
  const m = DATE_RE.exec(purchaseDate);
  let dateOk = false;
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = Date.UTC(y, mo - 1, d);
    const back = new Date(t);
    // Date réelle (pas de 31 février), après 2020, au plus le lendemain (fuseaux).
    dateOk = back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d
      && y >= 2020 && t <= nowMs + DAY_MS;
  }
  if (!dateOk) errors.purchaseDate = "Indiquez une date d'achat valide, qui n'est pas dans le futur.";

  const orderId = str("orderId");
  if (orderId && !ORDER_ID_RE.test(orderId)) {
    errors.orderId = "Numéro de commande non reconnu (exemple : GPA.1234-5678-9012-34567, ou le n° Apple). Ce champ est facultatif.";
  }

  if (Object.keys(errors).length > 0) return { errors };
  return { value: { name, email, store, plan, purchaseDate, orderId: orderId || null } };
}

/** Lignes du récapitulatif, communes à l'accusé et à la copie support. */
function summaryRows(request, receivedAt) {
  return [
    ["Numéro de la demande", request.requestId],
    ["Reçue le", formatParis(receivedAt) + " (heure de Paris)"],
    ["Nom", request.name],
    ["E-mail du compte", request.email],
    ["Store", STORES[request.store]],
    ["Formule", PLANS[request.plan]],
    ["Date d'achat", formatPurchaseDate(request.purchaseDate)],
    ["N° de commande", request.orderId || "non renseigné"],
  ];
}

function rowsHtml(rows) {
  return rows
    .map(([k, v]) => `<tr><th style="text-align:left;padding:6px 12px 6px 0;vertical-align:top;">${escapeHtml(k)}</th><td style="padding:6px 0;">${escapeHtml(v)}</td></tr>`)
    .join("");
}

function rowsText(rows) {
  return rows.map(([k, v]) => `${k} : ${v}`).join("\n");
}

/** Accusé de réception envoyé au consommateur (support durable). */
function buildAcknowledgement(request, receivedAt) {
  const rows = summaryRows(request, receivedAt);
  const subject = `Accusé de réception de votre rétractation (${request.requestId})`;
  const intro = "Nous avons bien reçu votre demande de rétractation du contrat SuiviBaby Premium. Conservez cet e-mail : il fait foi de la date et de l'heure de votre demande.";
  const next = request.store === "google_play"
    ? "Achat Google Play : TESFA procède au remboursement depuis la Play Console dans un délai de 14 jours. Le remboursement arrive sur le moyen de paiement utilisé lors de l'achat."
    : "Achat App Store : Apple encaisse le paiement et seule Apple peut le rembourser directement. Demandez le remboursement sur https://reportaproblem.apple.com en indiquant « rétractation » ; si Apple refuse, TESFA vous rembourse par virement dans un délai de 14 jours. Notre support vous contacte pour cela.";
  const proration = request.plan === "lifetime"
    ? "Pour un achat à vie, la rétractation dans les 14 jours donne lieu à un remboursement intégral."
    : "Pour un abonnement, le montant remboursé tient compte, au prorata, de la période déjà utilisée.";
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#1a1a1a;">
  <h2 style="margin:0 0 12px;">Votre demande de rétractation est enregistrée</h2>
  <p>${escapeHtml(intro)}</p>
  <table style="border-collapse:collapse;margin:16px 0;font-size:14px;">${rowsHtml(rows)}</table>
  <p>${escapeHtml(proration)}</p>
  <p>${escapeHtml(next)}</p>
  <p>Une question ? Répondez à cet e-mail ou écrivez à <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> en rappelant le numéro ${escapeHtml(request.requestId)}.</p>
  <p style="color:#666;font-size:12px;margin-top:28px;">TESFA SAS, éditeur de SuiviBaby. E-mail envoyé automatiquement après une demande faite sur https://suivibaby.com/retractation (art. L221-21 du Code de la consommation).</p>
</div>`;
  const text = `${intro}\n\n${rowsText(rows)}\n\n${proration}\n\n${next}\n\nUne question ? Écrivez à ${SUPPORT_EMAIL} en rappelant le numéro ${request.requestId}.\n\nTESFA SAS, éditeur de SuiviBaby.`;
  return { subject, html, text };
}

/** Copie interne pour le support. */
function buildSupportCopy(request, receivedAt) {
  const rows = summaryRows(request, receivedAt);
  const subject = `[Rétractation] ${request.requestId} — ${STORES[request.store]} — ${PLANS[request.plan]}`;
  const todo = request.store === "google_play"
    ? "À faire : rembourser dans la Play Console sous 14 jours (abonnement : au prorata ; à vie : intégral) et révoquer l'accès."
    : "À faire : vérifier que le client a demandé le remboursement sur reportaproblem.apple.com ; si Apple refuse, virement TESFA sous 14 jours.";
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;padding:12px;">
  <p>Nouvelle demande de rétractation reçue sur le site.</p>
  <table style="border-collapse:collapse;font-size:14px;">${rowsHtml(rows)}</table>
  <p><strong>${escapeHtml(todo)}</strong></p>
</div>`;
  return { subject, html, text: `Nouvelle demande de rétractation.\n\n${rowsText(rows)}\n\n${todo}` };
}

/** Resend signale les refus (domaine, quota…) dans le résultat, pas par une exception. */
async function sendOrThrow(resend, payload) {
  const result = await resend.emails.send(payload);
  if (result?.error) {
    throw new Error(`Resend: ${result.error.name ?? "error"} ${result.error.message ?? ""}`.trim());
  }
  return result;
}

/**
 * Envoie l'accusé et la copie support. Ne lève jamais : renvoie
 * { ackSent, supportSent, error }.
 */
async function sendWithdrawalEmails(request, receivedAt) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error(`${FUNCTION_NAME}: RESEND_API_KEY not configured (request ${request.requestId})`);
    return { ackSent: false, supportSent: false, error: "resend_not_configured" };
  }
  const resend = newResend(apiKey);
  const ack = buildAcknowledgement(request, receivedAt);
  const copy = buildSupportCopy(request, receivedAt);
  const [ackResult, supportResult] = await Promise.allSettled([
    sendOrThrow(resend, { from: FROM, to: request.email, reply_to: SUPPORT_EMAIL, ...ack }),
    sendOrThrow(resend, { from: FROM, to: SUPPORT_EMAIL, reply_to: request.email, ...copy }),
  ]);
  if (ackResult.status === "rejected") {
    console.error(`${FUNCTION_NAME}: acknowledgement e-mail failed (request ${request.requestId})`, ackResult.reason?.message ?? ackResult.reason);
  }
  if (supportResult.status === "rejected") {
    console.error(`${FUNCTION_NAME}: support copy failed (request ${request.requestId})`, supportResult.reason?.message ?? supportResult.reason);
  }
  const error = [ackResult, supportResult]
    .filter((r) => r.status === "rejected")
    .map((r) => String(r.reason?.message ?? r.reason).slice(0, 300))
    .join(" | ");
  return {
    ackSent: ackResult.status === "fulfilled",
    supportSent: supportResult.status === "fulfilled",
    error: error || null,
  };
}

function sendJson(res, status, body) {
  res.set("Cache-Control", "no-store");
  res.status(status).json(body);
}

const RATE_LIMITED_MESSAGE = "Trop de demandes envoyées. Réessayez plus tard ou écrivez à support@suivibaby.com.";

/**
 * Cœur de la fonction (req/res Express). Exporté pour les tests.
 */
async function handleWithdrawalRequest(req, res, nowMs = Date.now()) {
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    sendJson(res, 405, { ok: false, error: "method_not_allowed" });
    return;
  }
  const contentType = String(req.headers?.["content-type"] || "");
  if (!contentType.toLowerCase().startsWith("application/json")) {
    sendJson(res, 415, { ok: false, error: "unsupported_media_type" });
    return;
  }
  const declared = Number(req.headers?.["content-length"]);
  const rawLength = req.rawBody ? req.rawBody.length : 0;
  if ((Number.isFinite(declared) && declared > MAX_BODY_BYTES) || rawLength > MAX_BODY_BYTES) {
    sendJson(res, 413, { ok: false, error: "payload_too_large" });
    return;
  }
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendJson(res, 400, { ok: false, error: "invalid_body" });
    return;
  }

  // Champ piège rempli : robot. Réponse neutre qui renvoie un humain égaré vers le support.
  const trap = body[HONEYPOT_FIELD];
  if (trap !== undefined && trap !== null && trap !== "") {
    console.warn(JSON.stringify({ job: FUNCTION_NAME, outcome: "honeypot" }));
    sendJson(res, 400, { ok: false, error: "rejected", message: "Demande refusée. Écrivez à support@suivibaby.com pour vous rétracter." });
    return;
  }

  const { value, errors } = validateWithdrawal(body, nowMs);
  if (errors) {
    sendJson(res, 400, { ok: false, error: "invalid_fields", fields: errors });
    return;
  }

  if (!takeInstanceSlot(nowMs)) {
    console.warn(JSON.stringify({ job: FUNCTION_NAME, outcome: "rate_limited", limit: "instance" }));
    res.set("Retry-After", "60");
    sendJson(res, 429, { ok: false, error: "rate_limited", message: RATE_LIMITED_MESSAGE });
    return;
  }

  const db = admin.firestore();
  const expireAt = admin.firestore.Timestamp.fromMillis(nowMs + RATE_DOC_TTL_MS);
  try {
    await checkRateLimit(db, hashKey("withdrawal_ip", clientIp(req)), "withdrawal", MAX_PER_IP_PER_HOUR, { expireAt }, HOUR_MS);
    await checkRateLimit(db, hashKey("withdrawal_email", value.email), "withdrawal", MAX_PER_EMAIL_PER_DAY, { expireAt }, DAY_MS);
  } catch (e) {
    if (e?.code === "resource-exhausted") {
      console.warn(JSON.stringify({ job: FUNCTION_NAME, outcome: "rate_limited" }));
      res.set("Retry-After", "3600");
      sendJson(res, 429, { ok: false, error: "rate_limited", message: RATE_LIMITED_MESSAGE });
      return;
    }
    console.error(`${FUNCTION_NAME}: rate limit check failed`, e?.message ?? e);
    sendJson(res, 500, { ok: false, error: "internal" });
    return;
  }

  const receivedAt = new Date(nowMs);
  const requestId = newRequestId(receivedAt);
  const request = { requestId, ...value };
  const ref = db.collection(COLLECTION).doc(requestId);
  try {
    await ref.create({
      ...request,
      source: "web",
      status: "received",
      receivedAt: admin.firestore.Timestamp.fromMillis(nowMs),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      emailStatus: "pending",
      expireAt: admin.firestore.Timestamp.fromMillis(nowMs + RETENTION_MS),
    });
  } catch (e) {
    console.error(`${FUNCTION_NAME}: could not store request ${requestId}`, e?.message ?? e);
    sendJson(res, 500, { ok: false, error: "internal", message: "La demande n'a pas pu être enregistrée. Réessayez ou écrivez à support@suivibaby.com." });
    return;
  }

  const mail = await sendWithdrawalEmails(request, receivedAt);
  await ref
    .update({
      emailStatus: mail.ackSent ? "sent" : "failed",
      supportCopyStatus: mail.supportSent ? "sent" : "failed",
      emailError: mail.error,
      emailUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    })
    .catch((e) => console.error(`${FUNCTION_NAME}: could not record e-mail status for ${requestId}`, e?.message ?? e));

  console.log(JSON.stringify({ job: FUNCTION_NAME, outcome: "stored", requestId, store: value.store, plan: value.plan, ackSent: mail.ackSent, supportSent: mail.supportSent }));
  sendJson(res, 200, { ok: true, requestId, receivedAt: receivedAt.toISOString(), emailSent: mail.ackSent });
}

/**
 * withdrawalRequest — HTTPS, exposée par Hosting sur /api/retractation.
 * Pas d'App Check : il n'est pas configuré pour le site web.
 */
const withdrawalRequest = onRequest(
  {
    region: "europe-west1",
    secrets: ["RESEND_API_KEY"],
    memory: "256MiB",
    timeoutSeconds: 30,
    maxInstances: 5,
    concurrency: 20,
  },
  (req, res) => handleWithdrawalRequest(req, res)
);

module.exports = {
  withdrawalRequest,
  // Exportés pour les tests uniquement (pas dans index.js).
  _test: {
    buildAcknowledgement,
    buildSupportCopy,
    handleWithdrawalRequest,
    newRequestId,
    resetInstanceWindowForTests,
    takeInstanceSlot,
    validateWithdrawal,
    MAX_BODY_BYTES,
    MAX_PER_EMAIL_PER_DAY,
    MAX_PER_INSTANCE_PER_MINUTE,
    MAX_PER_IP_PER_HOUR,
  },
};
