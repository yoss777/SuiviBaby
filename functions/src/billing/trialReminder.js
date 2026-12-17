const admin = require("firebase-admin");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const reminderLib = require("../../lib/reminders");
const { JOB_USER_CONCURRENCY, usersWithPendingDeletion } = require("../notifications/eligibility");
const { getExpoClient, getExpoModule, newResend } = require("../shared/runtime");

// ============================================
// RAPPEL J-3 AVANT LA FIN DE L'ESSAI (D1 du board)
// ============================================

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/**
 * Fenêtre ciblée : fin d'essai entre maintenant + 2,5 j et maintenant + 3,5 j,
 * plus une heure pour le passage à l'heure d'hiver (la tâche de 10:00 à Paris
 * tourne alors 25 h après la précédente). Le marqueur évite les doublons.
 */
const WINDOW_START_MS = 2.5 * DAY_MS;
const WINDOW_END_MS = 3.5 * DAY_MS + HOUR_MS;
/**
 * Rattrapage : un essai qui finit entre + 1,5 j et + 2,5 j sans marqueur n'a
 * pas eu son rappel (envoi en échec la veille, marqueur retiré). Il le reçoit
 * avec un jour de retard (J-2) ; le texte reste exact puisqu'il donne la date.
 */
const CATCH_UP_START_MS = 1.5 * DAY_MS;
/** Statuts d'un essai encore en cours (« cancelled » : l'utilisateur a déjà résilié). */
const REMINDABLE_STATUSES = ["active", "trial"];
/** Écran de l'abonnement ouvert par le toucher sur la notification. */
const PREMIUM_ROUTE = "/settings/premium";
const FROM = "Suivi Baby <noreply@suivibaby.com>";

/** Date au format JJ/MM/AAAA, heure de Paris. */
function formatDateFr(ms) {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(ms));
}

/** Montant mémorisé par le webhook pour ce produit (« 29,99 € »), sinon null. */
function knownAmount(sub) {
  const amount = sub.priceAmount;
  const currency = sub.priceCurrency;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  // Un prix payé pour un autre produit (ancien abonnement) ne vaut pas pour celui-ci.
  if (sub.priceProductId && sub.productId && sub.priceProductId !== sub.productId) return null;
  try {
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(amount);
  } catch {
    return null;
  }
}

/** Le document est-il un essai en cours qui se termine dans la fenêtre, sans rappel déjà envoyé ? */
function isTrialReminderDue(sub, nowMs) {
  if (!sub || sub.periodType !== "TRIAL") return false;
  if (!REMINDABLE_STATUSES.includes(sub.status)) return false;
  if ((sub.tier || "free") === "free") return false;
  if (sub.trialReminderSentAt) return false;
  if (typeof sub.expiresAt !== "string") return false;
  const expiresMs = Date.parse(sub.expiresAt);
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs >= nowMs + CATCH_UP_START_MS && expiresMs <= nowMs + WINDOW_END_MS;
}

/** Textes de l'e-mail et de la notification. */
function buildTrialReminder(sub) {
  const endDate = formatDateFr(Date.parse(sub.expiresAt));
  const period = sub.billingPeriod === "monthly" ? "mensuel" : sub.billingPeriod === "annual" ? "annuel" : "";
  const amount = knownAmount(sub);
  const charge = amount
    ? `${amount} sera prélevé`
    : `le prix ${period || "de l'abonnement"} affiché par votre store sera prélevé`;
  const subscription = period ? `votre abonnement ${period}` : "votre abonnement";
  const lines = [
    `Votre essai SuiviBaby Premium se termine le ${endDate}.`,
    `Sans résiliation avant cette date (sur iPhone, au moins 24 h avant), ${subscription} démarre et ${charge}.`,
    "Pour résilier :",
    "- iPhone : Réglages → votre nom → Abonnements ;",
    "- Android : Google Play → Paiements et abonnements.",
  ];
  const escape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e2a36;line-height:1.5;margin:0;padding:24px">
<p>${escape(lines[0])}</p>
<p>${escape(lines[1])}</p>
<p>${escape(lines[2])}</p>
<ul><li>iPhone : Réglages → votre nom → Abonnements ;</li><li>Android : Google Play → Paiements et abonnements.</li></ul>
<p style="color:#5b6b7a;font-size:13px">Cet e-mail est envoyé une seule fois, quelques jours avant la fin de votre essai.</p>
</body></html>`;
  return {
    endDate,
    subject: `Votre essai SuiviBaby Premium se termine le ${endDate}`,
    text: `${lines.join("\n")}\n\nCet e-mail est envoyé une seule fois, quelques jours avant la fin de votre essai.`,
    html,
    // Écran verrouillé : ni prénom ni montant.
    push: {
      title: "Fin de votre essai Premium",
      body: `Votre essai se termine le ${endDate}. Sans résiliation avant, votre abonnement démarre.`,
    },
  };
}

/**
 * Pose trialReminderSentAt dans une transaction, après avoir relu le document :
 * un seul envoi même si deux exécutions se chevauchent. Renvoie le document
 * relu si ce passage a la main, sinon null.
 */
async function claimTrialReminder(db, ref, nowMs) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = snap.data();
    if (!isTrialReminderDue(data, nowMs)) return null;
    tx.update(ref, { trialReminderSentAt: admin.firestore.Timestamp.fromMillis(nowMs) });
    return data;
  });
}

async function sendReminderEmail(resend, email, content) {
  const result = await resend.emails.send({
    from: FROM,
    to: email,
    subject: content.subject,
    html: content.html,
    text: content.text,
  });
  // Resend signale ses échecs dans le résultat au lieu de lever.
  if (result?.error) {
    throw new Error(`Resend: ${result.error.name ?? "error"} ${result.error.message ?? ""}`.trim());
  }
}

/** Notification push sur les appareils actifs du compte ; renvoie le nombre d'appareils joints. */
async function sendReminderPush(db, uid, content, stats) {
  const prefsSnap = await db.doc(`user_preferences/${uid}`).get();
  if (prefsSnap.exists && prefsSnap.data()?.notifications?.push === false) return 0;
  const tokensSnap = await db
    .collection("device_tokens")
    .where("userId", "==", uid)
    .where("enabled", "==", true)
    .get();
  const tokenDocs = tokensSnap.docs
    .map((d) => ({ ref: d.ref, token: d.data().token }))
    .filter((t) => getExpoModule().Expo.isExpoPushToken(t.token));
  if (tokenDocs.length === 0) return 0;
  const messages = tokenDocs.map(({ token }) => ({
    to: token,
    sound: "default",
    title: content.push.title,
    body: content.push.body,
    data: { type: "trial_reminder", route: PREMIUM_ROUTE },
  }));
  const { delivered, dead } = await reminderLib.sendPushWithTickets(getExpoClient(), messages);
  if (dead.size > 0) stats.deadTokens += await reminderLib.removeDeadTokens(tokenDocs, dead);
  return delivered;
}

/**
 * Cœur du job, exporté pour les tests. Sélection : plage sur expiresAt (index
 * simple, pas d'index composite), puis filtre en mémoire (essai, statut,
 * rappel pas encore envoyé). Une erreur sur un compte n'arrête pas les autres.
 */
async function runTrialEndingReminders({ db = admin.firestore(), resend = null, nowMs = Date.now() } = {}) {
  const startedAt = Date.now();
  const stats = { candidates: 0, due: 0, emailed: 0, pushed: 0, skipped: 0, errors: 0, deadTokens: 0 };

  // expiresAt est une chaîne ISO UTC (toISOString) : l'ordre alphabétique est l'ordre chronologique.
  const from = new Date(nowMs + CATCH_UP_START_MS).toISOString();
  const to = new Date(nowMs + WINDOW_END_MS).toISOString();
  const snap = await db
    .collection("subscriptions")
    .where("expiresAt", ">=", from)
    .where("expiresAt", "<=", to)
    .get();
  stats.candidates = snap.size;

  const due = snap.docs.filter((d) => isTrialReminderDue(d.data(), nowMs));
  stats.due = due.length;
  const leaving = due.length > 0 ? await usersWithPendingDeletion(db, due.map((d) => d.id)) : new Set();

  await reminderLib.mapInChunks(due, JOB_USER_CONCURRENCY, async (subDoc) => {
    const uid = subDoc.id;
    if (leaving.has(uid)) {
      stats.skipped++;
      return;
    }
    let claimed = false;
    try {
      const sub = await claimTrialReminder(db, subDoc.ref, nowMs);
      if (!sub) {
        stats.skipped++;
        return;
      }
      claimed = true;
      const content = buildTrialReminder(sub);

      let user = null;
      try {
        user = await admin.auth().getUser(uid);
      } catch (err) {
        if (err?.code !== "auth/user-not-found") throw err;
      }
      if (!user || user.disabled) {
        stats.skipped++;
        logger.info("sendTrialEndingReminders: compte absent ou désactivé", { uid });
        return;
      }

      let emailed = false;
      let emailError = null;
      if (user.email && !resend) {
        emailError = new Error("RESEND_API_KEY not configured");
      } else if (user.email) {
        try {
          await sendReminderEmail(resend, user.email, content);
          emailed = true;
          stats.emailed++;
        } catch (err) {
          emailError = err;
        }
      }
      let pushed = 0;
      let pushError = null;
      try {
        pushed = await sendReminderPush(db, uid, content, stats);
        if (pushed > 0) stats.pushed++;
      } catch (err) {
        pushError = err;
      }

      if (emailError || pushError) {
        stats.errors++;
        logger.error("sendTrialEndingReminders: envoi partiel ou en échec", {
          uid,
          emailed,
          pushed,
          emailError: emailError?.message ?? null,
          pushError: pushError?.message ?? null,
        });
      }
      // Rien n'est parti : le marqueur est retiré ; la fenêtre de rattrapage
      // renvoie le rappel au passage suivant (J-2).
      if (!emailed && pushed === 0) {
        await subDoc.ref.update({ trialReminderSentAt: admin.firestore.FieldValue.delete() });
        if (!emailError && !pushError) {
          // Ni e-mail ni appareil joignable : rien à envoyer, pas un échec.
          stats.skipped++;
          logger.info("sendTrialEndingReminders: skipped, ni e-mail ni jeton push", { uid });
        }
        return;
      }
      const late = Date.parse(sub.expiresAt) < nowMs + WINDOW_START_MS;
      logger.info("sendTrialEndingReminders: rappel envoyé", { uid, emailed, pushed, late, endDate: content.endDate });
    } catch (err) {
      stats.errors++;
      logger.error("sendTrialEndingReminders: compte en échec", { uid, claimed, error: err?.message ?? String(err) });
      if (claimed) {
        try {
          await subDoc.ref.update({ trialReminderSentAt: admin.firestore.FieldValue.delete() });
        } catch (e) {
          logger.error("sendTrialEndingReminders: marqueur non retiré", { uid, error: e?.message ?? String(e) });
        }
      }
    }
  });

  reminderLib.logJobSummary("sendTrialEndingReminders", startedAt, stats);
  return stats;
}

/**
 * sendTrialEndingReminders — chaque jour à 10:00 (Paris) : e-mail et push aux
 * comptes dont l'essai se termine dans trois jours (± 12 h, + 1 h au passage
 * à l'heure d'hiver), une seule fois par compte (trialReminderSentAt). Un
 * rappel en échec est rattrapé le lendemain (J-2).
 */
const sendTrialEndingReminders = onSchedule(
  {
    schedule: "every day 10:00",
    timeZone: "Europe/Paris",
    region: "europe-west1",
    memory: "256MiB",
    timeoutSeconds: 300,
    secrets: ["RESEND_API_KEY"],
  },
  async () => {
    const apiKey = process.env.RESEND_API_KEY;
    // Sans clé, le push part quand même ; l'absence d'e-mail est signalée.
    if (!apiKey) logger.error("sendTrialEndingReminders: RESEND_API_KEY not configured, push only");
    await runTrialEndingReminders({ resend: apiKey ? newResend(apiKey) : null });
  }
);

module.exports = {
  buildTrialReminder,
  isTrialReminderDue,
  runTrialEndingReminders,
  sendTrialEndingReminders,
};
