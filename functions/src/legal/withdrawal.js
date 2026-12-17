const admin = require("firebase-admin");
const { createHash, createHmac, randomInt } = require("node:crypto");
const { isIP } = require("node:net");
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { newResend } = require("../shared/runtime");
const { RECAP_UNSUBSCRIBE_SECRET, secretValue } = require("../shared/secrets");

// ============================================
// FONCTION DE RÉTRACTATION (art. L221-21 et D221-5 du Code de la consommation)
// ============================================
//
// Page publique https://suivibaby.com/retractation → réécriture Hosting
// /api/retractation → cette fonction (même origine, pas de CORS). Sans compte :
// la demande est TOUJOURS enregistrée dans withdrawalRequests (aucun accès
// client), même quand une limite est atteinte ou que le champ piège est rempli :
// une rétractation ne doit jamais être perdue. Seul l'accusé de réception
// (support durable) dépend des limites, pour qu'on ne puisse pas se servir du
// formulaire pour envoyer des e-mails à un tiers :
// - limite par IP (/64 en IPv6) et par e-mail normalisé : demande enregistrée
//   (rateLimited), sans accusé, support alerté au plus une fois par heure ;
// - quota global d'accusés par jour : au-delà, demande enregistrée sans e-mail,
//   support alerté une fois ;
// - champ piège rempli : demande enregistrée (suspected), sans accusé.
// L'accusé ne contient aucun texte saisi (ni nom, ni n° de commande) : le
// support garde le détail dans sa copie. Un accusé non parti est retenté toutes
// les 15 minutes par retryWithdrawalAcknowledgements (5 tentatives au plus).

const FUNCTION_NAME = "withdrawalRequest";
const RETRY_FUNCTION_NAME = "retryWithdrawalAcknowledgements";
const COLLECTION = "withdrawalRequests";
const SUPPORT_EMAIL = "support@suivibaby.com";
const FROM = "Suivi Baby <noreply@suivibaby.com>";

/** Corps JSON accepté au plus (octets) : le formulaire en fait moins de 1 Ko. */
const MAX_BODY_BYTES = 4 * 1024;
/**
 * Champs pièges invisibles : un humain les laisse vides. « website » est le nom
 * de la première version de la page (encore en cache chez certains visiteurs).
 */
const HONEYPOT_FIELDS = ["hp_x", "website"];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Par adresse IP (hachée, /64 en IPv6) : 5 demandes par heure avec accusé. */
const MAX_PER_IP_PER_HOUR = 5;
/** Par e-mail normalisé (haché) : 3 accusés par 24 h, contre l'envoi d'e-mails en rafale à un tiers. */
const MAX_PER_EMAIL_PER_DAY = 3;
/** Plafond global d'accusés de réception par jour (heure de Paris), persistant dans Firestore. */
const MAX_ACKS_PER_DAY = 200;
/** Plafond par instance, toutes adresses confondues (fenêtre fixe d'une minute). */
const MAX_PER_INSTANCE_PER_MINUTE = 30;
/** Tentatives de relance d'un accusé non parti (tâche toutes les 15 min). */
const MAX_ACK_RETRIES = 5;
/** Demandes relancées au plus par passage de la tâche. */
const RETRY_BATCH = 50;
/** Une demande restée « pending » plus longtemps que cela est relancée. */
const STALE_PENDING_MS = 10 * 60 * 1000;
/**
 * Conservation d'une demande : 5 ans (prescription des actions entre commerçant
 * et consommateur, art. 2224 du Code civil), puis effacement par la politique
 * TTL withdrawalRequests.expireAt (firestore.indexes.json).
 */
const RETENTION_MS = 5 * 365 * DAY_MS;
/**
 * Compteurs effacés par la politique TTL (rate_limits.expireAt) : empreinte de
 * l'IP au bout de 2 h (fenêtre d'une heure), de l'e-mail au bout de 25 h.
 */
const IP_DOC_TTL_MS = 2 * HOUR_MS;
const EMAIL_DOC_TTL_MS = DAY_MS + HOUR_MS;
const RATE_FIELD = "withdrawal_timestamps";

const STORES = { app_store: "App Store (Apple)", google_play: "Google Play" };
const PLANS = { monthly: "Abonnement mensuel", annual: "Abonnement annuel", lifetime: "Achat à vie" };

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Google : GPA.1234-5678-9012-34567 (éventuellement ..0 pour un renouvellement) ;
// Apple : n° de commande (MT5Q2XXXXX) ou identifiant de transaction (chiffres).
const ORDER_ID_RE = /^(?:GPA\.\d{4}-\d{4}-\d{4}-\d{4,6}(?:\.\.\d{1,4})?|[A-Za-z0-9]{6,40})$/;
// Caractères de contrôle et séparateurs de ligne Unicode, refusés dans le nom.
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Caractères invisibles retirés de toutes les saisies : largeur nulle et marques
// de direction (U+200B–U+200F), plongements et forçages bidirectionnels
// (U+202A–U+202E), isolats (U+2066–U+2069), et l'espace insécable de largeur
// nulle (U+FEFF). Ils permettent de maquiller un nom ou une adresse.
const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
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

/**
 * Empreinte courte : ni l'IP ni l'e-mail n'apparaissent en clair dans
 * rate_limits. HMAC-SHA256 avec RECAP_UNSUBSCRIBE_SECRET (seul secret HMAC du
 * projet ; entrée préfixée « withdrawal-rate| », sans collision possible avec
 * les jetons de désabonnement, calculés sur un uid). Sans le secret (tests,
 * émulateur), SHA-256 simple.
 */
function hashKey(prefix, value) {
  const secret = secretValue(RECAP_UNSUBSCRIBE_SECRET);
  const input = `withdrawal-rate|${prefix}|${value || "unknown"}`;
  const hash = secret ? createHmac("sha256", secret) : createHash("sha256");
  return `${prefix}_${hash.update(input).digest("hex").slice(0, 32)}`;
}

/**
 * Forme canonique de l'e-mail pour la limite de débit (pas pour l'envoi) :
 * minuscules, « +étiquette » retirée, points retirés chez Gmail
 * (googlemail.com = gmail.com). a.b+x@gmail.com et ab@googlemail.com
 * partagent donc le même compteur.
 */
function normalizeEmailForLimit(email) {
  const lower = String(email || "").trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 1) return lower;
  let local = lower.slice(0, at);
  let domain = lower.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    domain = "gmail.com";
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

/** Les 8 groupes d'une adresse IPv6 (forme développée, sans zéros de tête). */
function expandIpv6(addr) {
  let a = addr;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (v4) {
    const [p, q, r, t] = v4.slice(1).map(Number);
    a = `${a.slice(0, v4.index)}${((p << 8) | q).toString(16)}:${((r << 8) | t).toString(16)}`;
  }
  const parts = a.split("::");
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length > 1 && parts[1] ? parts[1].split(":") : [];
  const fill = parts.length > 1 ? Array(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
  return [...head, ...fill, ...tail].map((x) => parseInt(x, 16).toString(16));
}

/**
 * Clé IP de la limite de débit : l'adresse IPv4 telle quelle, le préfixe /64
 * pour une adresse IPv6 (un abonné dispose en général d'un /64 entier).
 */
function ipRateKey(ip) {
  const s = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (mapped) return mapped[1];
  const family = isIP(s);
  if (family === 4) return s;
  if (family !== 6) return s || "unknown";
  return `${expandIpv6(s).slice(0, 4).join(":")}::/64`;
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

/**
 * Fenêtre glissante dans rate_limits/{key} (transaction). Renvoie true si la
 * limite est atteinte. record : ajoute la demande au compteur quand la limite
 * n'est pas atteinte ; ttlMs : durée de vie du document.
 */
async function slidingWindow(db, key, max, windowMs, nowMs, { record, ttlMs = EMAIL_DOC_TTL_MS }) {
  const ref = db.doc(`rate_limits/${key}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const recent = ((snap.exists ? snap.data()?.[RATE_FIELD] : null) || []).filter((t) => t > nowMs - windowMs);
    const over = recent.length >= max;
    if (record && !over) {
      tx.set(ref, {
        [RATE_FIELD]: [...recent, nowMs],
        expireAt: admin.firestore.Timestamp.fromMillis(nowMs + ttlMs),
      }, { merge: true });
    }
    return over;
  });
}

/** Jour de Paris « AAAAMMJJ ». */
function parisDay(date) {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(date)
    .replace(/-/g, "");
}

/**
 * Quota global d'accusés par jour, dans rate_limits/withdrawal_global_AAAAMMJJ.
 * Renvoie { allowed, alert } : alert vaut true une seule fois par jour, à la
 * première demande refusée, pour prévenir le support.
 */
async function reserveAckSlot(db, nowMs) {
  const ref = db.doc(`rate_limits/withdrawal_global_${parisDay(new Date(nowMs))}`);
  const expireAt = admin.firestore.Timestamp.fromMillis(nowMs + 2 * DAY_MS);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = (snap.exists ? snap.data() : null) || {};
    const count = Number(data.ackCount) || 0;
    if (count < MAX_ACKS_PER_DAY) {
      tx.set(ref, { ackCount: count + 1, expireAt }, { merge: true });
      return { allowed: true, alert: false };
    }
    if (data.alerted) return { allowed: false, alert: false };
    tx.set(ref, { alerted: true, expireAt }, { merge: true });
    return { allowed: false, alert: true };
  });
}

/**
 * Réserve l'alerte support de l'heure en cours pour les demandes enregistrées
 * sans accusé (limite atteinte, champ piège). create() échoue si l'alerte de
 * l'heure est déjà partie : au plus une alerte par heure.
 */
async function claimHourlyAlert(db, nowMs) {
  const hour = Math.floor(nowMs / HOUR_MS);
  try {
    await db.doc(`rate_limits/withdrawal_alert_${hour}`).create({
      createdAt: admin.firestore.Timestamp.fromMillis(nowMs),
      expireAt: admin.firestore.Timestamp.fromMillis(nowMs + 2 * HOUR_MS),
    });
    return true;
  } catch (_e) {
    return false;
  }
}

/** Numéro de demande lisible : RET-AAAAMMJJ-XXXXXX (date de Paris). */
function newRequestId(now = new Date()) {
  let suffix = "";
  for (let i = 0; i < 6; i += 1) suffix += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  return `RET-${parisDay(now)}-${suffix}`;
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
  if (!iso) return "non renseignée";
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
  const str = (k) => (typeof src[k] === "string" ? src[k].replace(INVISIBLE_RE, "").trim() : "");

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

  // Facultative : la personne peut ne plus s'en souvenir.
  const purchaseDate = str("purchaseDate");
  if (purchaseDate) {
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
    if (!dateOk) errors.purchaseDate = "Indiquez une date d'achat valide, qui n'est pas dans le futur, ou laissez ce champ vide.";
  }

  const orderId = str("orderId");
  if (orderId && !ORDER_ID_RE.test(orderId)) {
    errors.orderId = "Numéro de commande non reconnu (exemple : GPA.1234-5678-9012-34567, ou le n° Apple). Ce champ est facultatif.";
  }

  if (Object.keys(errors).length > 0) return { errors };
  return { value: { name, email, store, plan, purchaseDate: purchaseDate || null, orderId: orderId || null } };
}

/** Récapitulatif complet, pour la copie support uniquement. */
function supportRows(request, receivedAt) {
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

/**
 * Récapitulatif de l'accusé : aucun texte saisi (ni nom, ni n° de commande),
 * pour que le formulaire ne serve pas à faire porter un message à un tiers.
 */
function acknowledgementRows(request, receivedAt) {
  return [
    ["Numéro de la demande", request.requestId],
    ["Reçue le", formatParis(receivedAt) + " (heure de Paris)"],
    ["Store", STORES[request.store]],
    ["Formule", PLANS[request.plan]],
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

const SUBSCRIPTION_REFUND_TEXT = "Abonnement mensuel ou annuel : si vous avez demandé que le service commence pendant le délai, vous ne payez que la part du service déjà fournie ; sinon, vous êtes remboursé intégralement.";
const LIFETIME_REFUND_TEXT = "Achat à vie : la rétractation dans les 14 jours donne lieu à un remboursement intégral.";

/** Accusé de réception envoyé au consommateur (support durable). */
function buildAcknowledgement(request, receivedAt) {
  const rows = acknowledgementRows(request, receivedAt);
  const subject = `Accusé de réception de votre rétractation (${request.requestId})`;
  const intro = "Nous avons bien reçu votre demande de rétractation du contrat SuiviBaby Premium. Conservez cet e-mail : il fait foi de la date et de l'heure de votre demande.";
  const next = request.store === "google_play"
    ? "Achat Google Play : TESFA procède au remboursement depuis la Play Console au plus tard 14 jours à compter de la réception de votre rétractation. Le remboursement arrive sur le moyen de paiement utilisé lors de l'achat."
    : "Achat App Store : Apple encaisse le paiement et seule Apple peut le rembourser directement. Demandez le remboursement sur https://reportaproblem.apple.com en indiquant « rétractation » ; si Apple n'a pas remboursé, TESFA vous rembourse par virement au plus tard 14 jours après la date de votre rétractation. Notre support vous contacte pour cela.";
  const refund = request.plan === "lifetime" ? LIFETIME_REFUND_TEXT : SUBSCRIPTION_REFUND_TEXT;
  const notYou = "Vous n'êtes pas à l'origine de cette demande ? Écrivez-nous : nous l'annulerons.";
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#1a1a1a;">
  <h2 style="margin:0 0 12px;">Votre demande de rétractation est enregistrée</h2>
  <p>${escapeHtml(intro)}</p>
  <table style="border-collapse:collapse;margin:16px 0;font-size:14px;">${rowsHtml(rows)}</table>
  <p>${escapeHtml(refund)}</p>
  <p>${escapeHtml(next)}</p>
  <p>Une question ? Répondez à cet e-mail ou écrivez à <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> en rappelant le numéro ${escapeHtml(request.requestId)}. ${escapeHtml(notYou)}</p>
  <p style="color:#666;font-size:12px;margin-top:28px;">TESFA SAS, éditeur de SuiviBaby. E-mail envoyé automatiquement après une demande faite sur https://suivibaby.com/retractation (art. L221-21 du Code de la consommation).</p>
</div>`;
  const text = `${intro}\n\n${rowsText(rows)}\n\n${refund}\n\n${next}\n\nUne question ? Écrivez à ${SUPPORT_EMAIL} en rappelant le numéro ${request.requestId}. ${notYou}\n\nTESFA SAS, éditeur de SuiviBaby.`;
  return { subject, html, text };
}

/** Copie interne pour le support (détail complet). */
function buildSupportCopy(request, receivedAt, { title = "Nouvelle demande de rétractation reçue sur le site.", tag = "Rétractation" } = {}) {
  const rows = supportRows(request, receivedAt);
  const subject = `[${tag}] ${request.requestId} — ${STORES[request.store]} — ${PLANS[request.plan]}`;
  const todo = request.store === "google_play"
    ? "À faire : rembourser dans la Play Console au plus tard 14 jours après réception (abonnement : part du service fournie retenue seulement si le client a demandé l'exécution pendant le délai, sinon intégral ; à vie : intégral) et révoquer l'accès."
    : "À faire : vérifier que le client a demandé le remboursement sur reportaproblem.apple.com ; si Apple n'a pas remboursé, virement TESFA au plus tard 14 jours après la rétractation.";
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;padding:12px;">
  <p>${escapeHtml(title)}</p>
  <table style="border-collapse:collapse;font-size:14px;">${rowsHtml(rows)}</table>
  <p><strong>${escapeHtml(todo)}</strong></p>
</div>`;
  return { subject, html, text: `${title}\n\n${rowsText(rows)}\n\n${todo}` };
}

/** Code d'erreur sans donnée personnelle (Resend peut citer l'adresse dans son message). */
function safeCode(value) {
  return String(value || "error").toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40);
}

/** Resend signale les refus (domaine, quota…) dans le résultat, pas par une exception. */
async function sendOrThrow(resend, payload) {
  const result = await resend.emails.send(payload);
  if (result?.error) {
    throw Object.assign(new Error("resend_rejected"), { code: `resend_${safeCode(result.error.name)}` });
  }
  return result;
}

function errorCodeOf(reason) {
  return typeof reason?.code === "string" && reason.code.startsWith("resend_") ? reason.code : "send_exception";
}

/**
 * Envoie l'accusé et/ou la copie support. Ne lève jamais : renvoie
 * { ackSent, supportSent, errorCode } (codes seulement, jamais d'adresse).
 */
async function sendWithdrawalEmails(request, receivedAt, { ack = true, support = true, supportCopy } = {}) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error(`${FUNCTION_NAME}: RESEND_API_KEY not configured (request ${request.requestId})`);
    return { ackSent: false, supportSent: false, errorCode: "resend_not_configured" };
  }
  const resend = newResend(apiKey);
  const none = Promise.resolve(null);
  const [ackResult, supportResult] = await Promise.allSettled([
    ack ? sendOrThrow(resend, { from: FROM, to: request.email, reply_to: SUPPORT_EMAIL, ...buildAcknowledgement(request, receivedAt) }) : none,
    support ? sendOrThrow(resend, { from: FROM, to: SUPPORT_EMAIL, reply_to: request.email, ...(supportCopy || buildSupportCopy(request, receivedAt)) }) : none,
  ]);
  const codes = [];
  if (ack && ackResult.status === "rejected") {
    const code = errorCodeOf(ackResult.reason);
    codes.push(`ack:${code}`);
    console.error(`${FUNCTION_NAME}: acknowledgement e-mail failed (request ${request.requestId}, code ${code})`);
  }
  if (support && supportResult.status === "rejected") {
    const code = errorCodeOf(supportResult.reason);
    codes.push(`support:${code}`);
    console.error(`${FUNCTION_NAME}: support copy failed (request ${request.requestId}, code ${code})`);
  }
  return {
    ackSent: ack && ackResult.status === "fulfilled",
    supportSent: support && supportResult.status === "fulfilled",
    errorCode: codes.join(" ") || null,
  };
}

/** Alerte interne au support, sans adresse dans les journaux. Ne lève jamais. */
async function sendSupportAlert(subject, text) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error(`${FUNCTION_NAME}: RESEND_API_KEY not configured (support alert)`);
    return false;
  }
  try {
    await sendOrThrow(newResend(apiKey), { from: FROM, to: SUPPORT_EMAIL, subject, text, html: `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>` });
    return true;
  } catch (e) {
    console.error(`${FUNCTION_NAME}: support alert failed (code ${errorCodeOf(e)})`);
    return false;
  }
}

function sendJson(res, status, body) {
  res.set("Cache-Control", "no-store");
  res.status(status).json(body);
}

const RATE_LIMITED_MESSAGE = "Trop de demandes envoyées. Réessayez plus tard ou écrivez à support@suivibaby.com.";

function isHoneypotFilled(body) {
  return HONEYPOT_FIELDS.some((k) => body[k] !== undefined && body[k] !== null && body[k] !== "");
}

/**
 * Demande enregistrée sans accusé (limite atteinte ou champ piège) : copie au
 * support, au plus une par heure (les suivantes se retrouvent dans Firestore,
 * withdrawalRequests où rateLimited ou suspected vaut true).
 */
async function alertFlaggedRequest(db, request, receivedAt, nowMs, reason) {
  if (!(await claimHourlyAlert(db, nowMs))) return "skipped";
  const label = reason === "suspected" ? "champ piège rempli (robot probable)" : "limite par e-mail ou par IP atteinte";
  const copy = buildSupportCopy(request, receivedAt, {
    tag: "Rétractation sans accusé",
    title: `Demande enregistrée SANS accusé de réception : ${label}. Au plus une alerte par heure : vérifiez dans Firestore les autres demandes withdrawalRequests marquées rateLimited ou suspected.`,
  });
  const mail = await sendWithdrawalEmails(request, receivedAt, { ack: false, support: true, supportCopy: copy });
  return mail.supportSent ? "sent" : "failed";
}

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
  // Champ piège rempli : robot probable, mais on enregistre quand même (un
  // gestionnaire de formulaires peut le remplir pour un humain), sans accusé.
  const suspected = isHoneypotFilled(body);
  const emailKey = hashKey("withdrawal_email", normalizeEmailForLimit(value.email));
  let rateLimited = false;
  if (!suspected) {
    try {
      const ipOver = await slidingWindow(db, hashKey("withdrawal_ip", ipRateKey(clientIp(req))), MAX_PER_IP_PER_HOUR, HOUR_MS, nowMs, { record: true, ttlMs: IP_DOC_TTL_MS });
      // L'e-mail n'est compté qu'après l'enregistrement (plus bas).
      const emailOver = await slidingWindow(db, emailKey, MAX_PER_EMAIL_PER_DAY, DAY_MS, nowMs, { record: false });
      rateLimited = ipOver || emailOver;
    } catch (e) {
      // Compteurs indisponibles : on enregistre la demande, mais sans accusé.
      console.error(`${FUNCTION_NAME}: rate limit check failed (code ${safeCode(e?.code)})`);
      rateLimited = true;
    }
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
      emailStatus: suspected || rateLimited ? "skipped" : "pending",
      rateLimited,
      suspected,
      expireAt: admin.firestore.Timestamp.fromMillis(nowMs + RETENTION_MS),
    });
  } catch (e) {
    console.error(`${FUNCTION_NAME}: could not store request ${requestId} (code ${safeCode(e?.code)})`);
    sendJson(res, 500, { ok: false, error: "internal", message: "La demande n'a pas pu être enregistrée. Réessayez ou écrivez à support@suivibaby.com." });
    return;
  }
  const done = (emailSent) => sendJson(res, 200, { ok: true, requestId, receivedAt: receivedAt.toISOString(), emailSent });

  if (suspected || rateLimited) {
    const reason = suspected ? "suspected" : "rate_limited";
    const alert = await alertFlaggedRequest(db, request, receivedAt, nowMs, reason);
    await ref.update({ supportCopyStatus: alert, emailUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
      .catch((e) => console.error(`${FUNCTION_NAME}: could not record alert status for ${requestId} (code ${safeCode(e?.code)})`));
    console.warn(JSON.stringify({ job: FUNCTION_NAME, outcome: `stored_${reason}`, requestId, supportAlert: alert }));
    done(false);
    return;
  }

  // Enregistrement réussi : la demande compte maintenant pour la limite par e-mail.
  await slidingWindow(db, emailKey, MAX_PER_EMAIL_PER_DAY, DAY_MS, nowMs, { record: true })
    .catch((e) => console.error(`${FUNCTION_NAME}: could not count e-mail limit for ${requestId} (code ${safeCode(e?.code)})`));

  let quota;
  try {
    quota = await reserveAckSlot(db, nowMs);
  } catch (e) {
    // Quota illisible : pas d'envoi maintenant, la tâche de relance s'en charge.
    console.error(`${FUNCTION_NAME}: global quota check failed for ${requestId} (code ${safeCode(e?.code)})`);
    await ref.update({ emailStatus: "failed", emailError: "quota_unavailable", emailUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
      .catch(() => {});
    done(false);
    return;
  }

  if (!quota.allowed) {
    let alert = "skipped";
    if (quota.alert) {
      const ok = await sendSupportAlert(
        `[Rétractation] Quota de ${MAX_ACKS_PER_DAY} accusés par jour atteint`,
        `Le quota global de ${MAX_ACKS_PER_DAY} accusés de réception par jour est atteint (première demande au-delà : ${requestId}).\n\nLes demandes suivantes de la journée sont enregistrées dans Firestore (withdrawalRequests, emailStatus = "skipped_quota") sans e-mail, ni au client ni au support. Afflux réel ou abus : vérifiez-les et répondez aux clients à la main.\n\nCette alerte n'est envoyée qu'une fois par jour.`
      );
      alert = ok ? "sent" : "failed";
    }
    await ref.update({ emailStatus: "skipped_quota", supportCopyStatus: alert, emailUpdatedAt: admin.firestore.FieldValue.serverTimestamp() })
      .catch((e) => console.error(`${FUNCTION_NAME}: could not record quota status for ${requestId} (code ${safeCode(e?.code)})`));
    console.warn(JSON.stringify({ job: FUNCTION_NAME, outcome: "stored_quota_exceeded", requestId, supportAlert: alert }));
    done(false);
    return;
  }

  const mail = await sendWithdrawalEmails(request, receivedAt);
  await ref
    .update({
      emailStatus: mail.ackSent ? "sent" : "failed",
      supportCopyStatus: mail.supportSent ? "sent" : "failed",
      emailError: mail.errorCode,
      emailRetryCount: 0,
      emailUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    })
    .catch((e) => console.error(`${FUNCTION_NAME}: could not record e-mail status for ${requestId} (code ${safeCode(e?.code)})`));

  console.log(JSON.stringify({ job: FUNCTION_NAME, outcome: "stored", requestId, store: value.store, plan: value.plan, ackSent: mail.ackSent, supportSent: mail.supportSent }));
  done(mail.ackSent);
}

/**
 * Relance des accusés non partis (emailStatus = "failed"). Chaque demande est
 * retentée MAX_ACK_RETRIES fois au plus ; après le dernier échec, elle passe à
 * « abandoned » et le support est alerté (une seule fois : la demande sort de
 * la requête). La copie support est aussi retentée si elle n'est pas partie.
 * Les demandes restées « pending » (fonction interrompue) sont reprises.
 * Exporté pour les tests.
 */
async function retryFailedAcknowledgements(nowMs = Date.now()) {
  const db = admin.firestore();
  const [failedSnap, pendingSnap] = await Promise.all([
    db.collection(COLLECTION).where("emailStatus", "==", "failed").limit(RETRY_BATCH).get(),
    // « pending » depuis plus de 10 minutes : la fonction s'est arrêtée entre
    // l'enregistrement et l'envoi (délai d'exécution : 30 s).
    db.collection(COLLECTION).where("emailStatus", "==", "pending").limit(RETRY_BATCH).get(),
  ]);
  const stalePending = pendingSnap.docs.filter((d) => {
    const at = d.data()?.receivedAt;
    return typeof at?.toMillis === "function" && at.toMillis() < nowMs - STALE_PENDING_MS;
  });
  const docs = [...failedSnap.docs, ...stalePending].slice(0, RETRY_BATCH);
  const counts = { sent: 0, failed: 0, abandoned: 0 };
  for (const doc of docs) {
    const data = doc.data() || {};
    const request = {
      requestId: data.requestId || doc.id,
      name: data.name,
      email: data.email,
      store: data.store,
      plan: data.plan,
      purchaseDate: data.purchaseDate || null,
      orderId: data.orderId || null,
    };
    const receivedAt = new Date(typeof data.receivedAt?.toMillis === "function" ? data.receivedAt.toMillis() : nowMs);
    const retrySupport = data.supportCopyStatus !== "sent";
    const mail = await sendWithdrawalEmails(request, receivedAt, { ack: true, support: retrySupport });
    const attempts = (Number(data.emailRetryCount) || 0) + 1;
    const update = { emailRetryCount: attempts, emailUpdatedAt: admin.firestore.FieldValue.serverTimestamp() };
    if (retrySupport && mail.supportSent) update.supportCopyStatus = "sent";
    if (mail.ackSent) {
      update.emailStatus = "sent";
      update.emailError = null;
      counts.sent += 1;
    } else {
      update.emailError = mail.errorCode;
      if (attempts >= MAX_ACK_RETRIES) {
        update.emailStatus = "abandoned";
        const alerted = await sendSupportAlert(
          `[Rétractation] Accusé non envoyé : ${request.requestId}`,
          `L'accusé de réception de la demande ${request.requestId} n'a pas pu être envoyé après ${attempts} relances (dernier code : ${mail.errorCode || "inconnu"}).\n\nLe détail de la demande est dans Firestore (withdrawalRequests/${request.requestId}). Envoyez l'accusé à la main au client.`
        );
        update.supportAlertStatus = alerted ? "sent" : "failed";
        counts.abandoned += 1;
      } else {
        counts.failed += 1;
      }
    }
    await doc.ref.update(update)
      .catch((e) => console.error(`${RETRY_FUNCTION_NAME}: could not record retry for ${request.requestId} (code ${safeCode(e?.code)})`));
  }
  console.log(JSON.stringify({ job: RETRY_FUNCTION_NAME, scanned: docs.length, ...counts }));
  return counts;
}

/**
 * withdrawalRequest — HTTPS, exposée par Hosting sur /api/retractation.
 * Pas d'App Check : il n'est pas configuré pour le site web.
 */
const withdrawalRequest = onRequest(
  {
    region: "europe-west1",
    secrets: ["RESEND_API_KEY", RECAP_UNSUBSCRIBE_SECRET],
    memory: "256MiB",
    timeoutSeconds: 30,
    maxInstances: 5,
    concurrency: 20,
  },
  (req, res) => handleWithdrawalRequest(req, res)
);

/** retryWithdrawalAcknowledgements — relance des accusés non partis, toutes les 15 minutes. */
const retryWithdrawalAcknowledgements = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "Europe/Paris",
    region: "europe-west1",
    memory: "256MiB",
    timeoutSeconds: 120,
    secrets: ["RESEND_API_KEY"],
  },
  async () => {
    await retryFailedAcknowledgements();
  }
);

module.exports = {
  withdrawalRequest,
  retryWithdrawalAcknowledgements,
  // Exportés pour les tests uniquement (pas dans index.js).
  _test: {
    buildAcknowledgement,
    buildSupportCopy,
    handleWithdrawalRequest,
    hashKey,
    ipRateKey,
    newRequestId,
    normalizeEmailForLimit,
    resetInstanceWindowForTests,
    retryFailedAcknowledgements,
    takeInstanceSlot,
    validateWithdrawal,
    MAX_ACK_RETRIES,
    MAX_ACKS_PER_DAY,
    MAX_BODY_BYTES,
    MAX_PER_EMAIL_PER_DAY,
    MAX_PER_INSTANCE_PER_MINUTE,
    MAX_PER_IP_PER_HOUR,
  },
};
