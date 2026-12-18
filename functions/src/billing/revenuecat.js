const admin = require("firebase-admin");
const { Buffer } = require("node:buffer");
const crypto = require("node:crypto");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest } = require("firebase-functions/v2/https");
const { isEntitledStatus, subscriptionStateFrom } = require("./subscription");
const { BATCH_LIMIT } = require("../shared/batch");
const { logExpireAt } = require("../shared/logging");


/**
 * cleanupExpiredSubscriptions — B4.S5.
 *
 * Force EXPIRATION sur les subscriptions dont expiresAt est dépassé mais
 * dont le status est toujours "active" (ou "cancelled" sans "expired"
 * follow-up). Garde-fou si RevenueCat oublie d'envoyer l'EXPIRATION
 * webhook (réseau, bug RC, etc.).
 *
 * NB : subscriptions.expiresAt est stocké en ISO string par revenueCatWebhook.
 * Pas de query Firestore directe par expiresAt < now (string compare peu
 * fiable). On scan les subs candidates par status, puis on filtre côté
 * code via Date.parse(). Coût accepté : 1 scan/jour avec un volume
 * subscriptions limité (≤ active user count).
 */
const cleanupExpiredSubscriptions = onSchedule(
  { schedule: "every 24 hours", region: "europe-west1" },
  async () => {
    const db = admin.firestore();
    const nowMs = Date.now();
    let lastDoc = null;
    let flipped = 0;
    let scanned = 0;

    // Scan tous les subs avec status susceptible d'être stale.
    // Lifetime n'a pas d'expiresAt → on skip.
    const stalableStatuses = ["active", "cancelled", "billing_issue"];

    for (const status of stalableStatuses) {
      lastDoc = null;
      while (true) {
        let query = db
          .collection("subscriptions")
          .where("status", "==", status)
          .limit(BATCH_LIMIT);
        if (lastDoc) query = query.startAfter(lastDoc);

        const snap = await query.get();
        if (snap.empty) break;
        scanned += snap.size;

        const batch = db.batch();
        let batchCount = 0;
        for (const doc of snap.docs) {
          const data = doc.data();
          // Skip subs sans expiresAt (lifetime ou data incomplete).
          if (!data.expiresAt || typeof data.expiresAt !== "string") continue;
          const parsedMs = Date.parse(data.expiresAt);
          if (!Number.isFinite(parsedMs) || parsedMs > nowMs) continue;

          // Expired : flip à status=expired tier=free.
          batch.set(
            doc.ref,
            {
              status: "expired",
              tier: "free",
              updatedAt: admin.firestore.Timestamp.now(),
              lastEvent: "cleanupExpiredSubscriptions",
            },
            { merge: true }
          );
          batchCount++;
          flipped++;
        }
        if (batchCount > 0) await batch.commit();

        lastDoc = snap.docs[snap.docs.length - 1];
        if (snap.size < BATCH_LIMIT) break;
      }
    }

    console.log(
      `cleanupExpiredSubscriptions: scanned=${scanned}, flipped=${flipped} to expired`
    );
  }
);

// ============================================
// REVENUECAT WEBHOOK
// ============================================

/** RevenueCat app_user_id that can be a Firestore doc id (uid): no anonymous ids, no path separators. */
function isRevenueCatUid(value) {
  return typeof value === "string" && !value.startsWith("$RCAnonymous") && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

/**
 * uid Firebase de l'événement. Un achat fait avant que l'app ait pu appeler
 * Purchases.logIn (hors connexion) porte un app_user_id anonyme ; le uid peut
 * alors figurer en alias (aliases / original_app_user_id). On ne devine
 * jamais : plusieurs uid possibles → aucun choix (droit au mauvais compte).
 * @returns {{ uid: string } | { reason: "anonymous" | "ambiguous" }}
 */
function resolveAppUserId(event) {
  const direct = event.app_user_id;
  if (typeof direct === "string" && direct && !direct.startsWith("$RCAnonymous")) {
    return { uid: direct }; // format contrôlé ensuite, comme avant
  }
  const candidates = [
    ...new Set(
      [...(Array.isArray(event.aliases) ? event.aliases.slice(0, 50) : []), event.original_app_user_id].filter(
        isRevenueCatUid,
      ),
    ),
  ];
  if (candidates.length === 1) return { uid: candidates[0] };
  return { reason: candidates.length === 0 ? "anonymous" : "ambiguous" };
}

/**
 * Le document porte un droit « À vie » encore valable : produit dont l'identifiant
 * contient « lifetime » (achat du store ou droit promotionnel nommé ainsi).
 */
function holdsLifetime(data, now) {
  return (data.tier || "free") !== "free" &&
    data.billingPeriod === "lifetime" &&
    isEntitledStatus(subscriptionStateFrom({ exists: true, data: () => data }), now);
}

/**
 * RevenueCat TRANSFER: the purchases of one or more app_user_ids moved to
 * others (login on a device that had an anonymous or another id). The event
 * carries `transferred_from` / `transferred_to` and no `app_user_id`, so it
 * is handled before the per-user flow. The entitlement stored for the source
 * account(s) moves to the destination account(s) and the sources fall back to
 * free, in one transaction together with the dedup marker.
 *
 * With no stored entitlement on the sources (anonymous id), the event's own
 * entitlement_ids / expiration are used when present; otherwise there is
 * nothing to move and the next RENEWAL event re-establishes the state.
 */
// ============================================
// MESURE O3 : premier essai, premier paiement
// ============================================
const O3_MIN_PURCHASE_MS = Date.UTC(2020, 0, 1);
const O3_FIRST_FIELDS = ["firstTrialStartedAt", "firstPaidAt", "sandboxFirstTrialStartedAt", "sandboxFirstPaidAt"];

/**
 * Champs O3 à écrire pour cet événement : date d'achat du premier essai
 * (INITIAL_PURCHASE en période TRIAL) et du premier paiement (achat ou
 * renouvellement en période NORMAL). Les achats de test (SANDBOX : TestFlight,
 * testeurs, examen des stores) vont dans des champs à part, pour mesurer le
 * lancement discret sans fausser la mesure réelle. Une date aberrante (avant
 * 2020 ou après l'événement) est remplacée par celle de l'événement.
 */
function conversionFirsts(event, eventTs, existingData) {
  const out = {};
  const periodType = typeof event.period_type === "string" ? event.period_type : null;
  if (periodType !== "TRIAL" && periodType !== "NORMAL") return out;
  const refMs = eventTs ?? Date.now();
  const raw = event.purchased_at_ms;
  const purchasedMs = Number.isFinite(raw) && raw >= O3_MIN_PURCHASE_MS && raw <= refMs + 24 * 60 * 60 * 1000
    ? raw
    : refMs;
  const prefix = event.environment === "SANDBOX" ? "sandboxF" : "f";
  const keep = (field) => {
    const name = `${prefix}${field}`;
    if (typeof existingData[name] !== "number" || purchasedMs < existingData[name]) out[name] = purchasedMs;
  };
  if (event.type === "INITIAL_PURCHASE" && periodType === "TRIAL") keep("irstTrialStartedAt");
  if (["INITIAL_PURCHASE", "RENEWAL", "NON_RENEWING_PURCHASE"].includes(event.type) && periodType === "NORMAL") {
    keep("irstPaidAt");
  }
  return out;
}

/** Dates O3 les plus anciennes parmi plusieurs abonnements (TRANSFER). */
function oldestConversionFirsts(datas) {
  const out = {};
  for (const field of O3_FIRST_FIELDS) {
    const values = datas.map((d) => d && d[field]).filter((v) => typeof v === "number");
    if (values.length > 0) out[field] = Math.min(...values);
  }
  return out;
}

/** Types de période RevenueCat (period_type) gardés dans subscriptions/{uid}. */
const PERIOD_TYPES = ["TRIAL", "INTRO", "NORMAL", "PROMOTIONAL", "PREPAID"];

/**
 * Type de période (TRIAL, NORMAL…) et dernier prix payé, pour le rappel J-3
 * de fin d'essai. Le prix est celui de la devise d'achat
 * (price_in_purchased_currency), pas event.price qui est en dollars ; il n'est
 * gardé que s'il est positif (un essai coûte 0) et avec son produit, pour ne
 * pas l'annoncer sur un autre abonnement.
 */
function pricingFields(event) {
  const out = {};
  if (PERIOD_TYPES.includes(event.period_type)) out.periodType = event.period_type;
  const amount = event.price_in_purchased_currency;
  const currency = event.currency;
  if (Number.isFinite(amount) && amount > 0 && typeof currency === "string" && /^[A-Z]{3}$/.test(currency)) {
    out.priceAmount = amount;
    out.priceCurrency = currency;
    if (typeof event.product_id === "string" && event.product_id) out.priceProductId = event.product_id;
  }
  return out;
}

/** Champs du rappel de fin d'essai qui suivent un droit transféré. */
const TRANSFER_TRIAL_FIELDS = ["periodType", "priceAmount", "priceCurrency", "priceProductId", "trialReminderSentAt"];

/**
 * Champs du rappel de fin d'essai à écrire sur la destination d'un TRANSFER :
 * la valeur de la source, sinon un effacement explicite. Sans cela, le merge
 * garderait un ancien « TRIAL », un ancien prix ou un ancien marqueur de la
 * destination (rappel envoyé à tort, ou jamais).
 */
function carriedTrialFields(source) {
  return Object.fromEntries(
    TRANSFER_TRIAL_FIELDS.map((f) => [f, source[f] !== undefined ? source[f] : admin.firestore.FieldValue.delete()]),
  );
}

async function handleRevenueCatTransfer(db, event, eventId, eventTs, res) {
  const fromIds = [...new Set((Array.isArray(event.transferred_from) ? event.transferred_from : []).filter(isRevenueCatUid))].slice(0, 20);
  const toIds = [...new Set((Array.isArray(event.transferred_to) ? event.transferred_to : []).filter(isRevenueCatUid))].slice(0, 20);
  if (toIds.length === 0) {
    res.status(200).send("OK - transfer without destination");
    return;
  }

  // Destination accounts that no longer exist must not get a ghost document.
  const targets = [];
  for (const uid of toIds) {
    try {
      await admin.auth().getUser(uid);
      targets.push(uid);
    } catch (err) {
      if (err?.code === "auth/user-not-found") continue;
      console.error("revenueCatWebhook: TRANSFER getUser check failed:", err?.message ?? err);
      res.status(500).send("Auth lookup failed");
      return;
    }
  }

  const dedupRef = eventId ? db.doc(`revenuecat_webhook_events/${eventId}`) : null;
  const now = Date.now();
  const stamp = {
    lastEvent: "TRANSFER",
    updatedAt: admin.firestore.Timestamp.now(),
    ...(eventTs !== null && { lastEventTimestampMs: eventTs }),
  };
  const isNewerThanEvent = (data) =>
    eventTs !== null && typeof data.lastEventTimestampMs === "number" && data.lastEventTimestampMs > eventTs;
  const expiryOf = (data) => (data.expiresAt ? Date.parse(data.expiresAt) : Infinity);

  let duplicate = false;
  try {
    await db.runTransaction(async (tx) => {
      const dedupSnap = dedupRef ? await tx.get(dedupRef) : null;
      if (dedupSnap?.exists) {
        duplicate = true;
        return;
      }
      const sources = [];
      for (const uid of fromIds) {
        const snap = await tx.get(db.doc(`subscriptions/${uid}`));
        if (snap.exists) sources.push({ uid, data: snap.data() });
      }
      const targetSnaps = [];
      for (const uid of targets) {
        const snap = await tx.get(db.doc(`subscriptions/${uid}`));
        targetSnaps.push({ uid, data: snap.exists ? snap.data() : {} });
      }

      if (dedupRef) {
        tx.create(dedupRef, {
          eventId,
          eventType: "TRANSFER",
          receivedAt: admin.firestore.FieldValue.serverTimestamp(),
          expireAt: admin.firestore.Timestamp.fromMillis(now + 30 * 24 * 60 * 60 * 1000),
        });
      }

      // Entitlement to move: the stored one that lasts longest, else the event's own.
      const entitled = sources
        .filter(({ data }) => !isNewerThanEvent(data))
        .filter(({ data }) => (data.tier || "free") !== "free" && isEntitledStatus(subscriptionStateFrom({ exists: true, data: () => data }), now))
        .sort((a, b) => expiryOf(b.data) - expiryOf(a.data));
      let moved = null;
      if (entitled.length > 0) {
        const { tier, status, billingPeriod, expiresAt, productId } = entitled[0].data;
        // Le type de période, le prix et le marqueur du rappel suivent le droit.
        moved = {
          tier, status, billingPeriod: billingPeriod || "unknown", ...(expiresAt && { expiresAt }), ...(productId && { productId }),
          ...carriedTrialFields(entitled[0].data),
          // L'abonnement gardé à part derrière un achat à vie suit le droit.
          otherSubscription: entitled[0].data.otherSubscription ?? admin.firestore.FieldValue.delete(),
        };
      } else if (Array.isArray(event.entitlement_ids) && event.entitlement_ids.length > 0) {
        const ids = event.entitlement_ids;
        const tier = ids.includes("family") ? "family" : ids.includes("premium") ? "premium" : null;
        if (tier) {
          const productId = event.product_id || "";
          const expiryMs = event.expiration_at_ms;
          moved = {
            tier,
            status: "active",
            billingPeriod: productId.includes("lifetime") ? "lifetime" : productId.includes("annual") ? "annual" : productId.includes("monthly") ? "monthly" : "unknown",
            ...(Number.isFinite(expiryMs) && expiryMs > 0 && { expiresAt: new Date(expiryMs).toISOString() }),
            ...(productId && { productId }),
            ...carriedTrialFields(pricingFields(event)),
            otherSubscription: admin.firestore.FieldValue.delete(),
          };
        }
      }
      if (!moved) return;

      // Sources lose the entitlement (unless a later event already updated them).
      // Les dates O3 quittent les sources (sinon l'essai compterait deux fois).
      for (const { uid, data } of sources) {
        if (targets.includes(uid)) continue;
        const dropFirsts = Object.fromEntries(
          O3_FIRST_FIELDS.filter((f) => typeof data[f] === "number").map((f) => [f, admin.firestore.FieldValue.delete()]),
        );
        if ((data.tier || "free") === "free" || isNewerThanEvent(data)) {
          if (Object.keys(dropFirsts).length > 0) tx.set(db.doc(`subscriptions/${uid}`), dropFirsts, { merge: true });
          continue;
        }
        tx.set(db.doc(`subscriptions/${uid}`), {
          tier: "free", status: "expired", ...stamp, ...dropFirsts,
          otherSubscription: admin.firestore.FieldValue.delete(),
        }, { merge: true });
      }
      // Mesure O3 : le premier essai et le premier paiement suivent l'achat
      // (dates les plus anciennes entre sources et destination).
      const sourceFirsts = sources.map(({ data }) => data);
      // Destinations receive it, except one that already holds a longer entitlement.
      for (const { uid, data } of targetSnaps) {
        const firsts = oldestConversionFirsts([...sourceFirsts, data]);
        const firstsPatch = Object.fromEntries(Object.entries(firsts).filter(([k, v]) => v !== data[k]));
        const holdsLonger = (data.tier || "free") !== "free" &&
          isEntitledStatus(subscriptionStateFrom({ exists: true, data: () => data }), now) &&
          expiryOf(data) >= expiryOf(moved);
        if (isNewerThanEvent(data) || holdsLonger) {
          if (Object.keys(firstsPatch).length > 0) tx.set(db.doc(`subscriptions/${uid}`), firstsPatch, { merge: true });
          continue;
        }
        // Droit sans date de fin : l'ancienne date de la destination est effacée.
        const expiryPatch = moved.expiresAt ? {} : { expiresAt: admin.firestore.FieldValue.delete() };
        tx.set(db.doc(`subscriptions/${uid}`), { ...moved, ...expiryPatch, ...stamp, transferredFrom: fromIds, ...firstsPatch }, { merge: true });
      }
    });
  } catch (err) {
    console.error(`revenueCatWebhook: TRANSFER failed for event ${eventId ?? "(no id)"}:`, err);
    res.status(500).send("Processing failed");
    return;
  }
  if (duplicate) {
    console.log(`revenueCatWebhook: duplicate TRANSFER ${eventId}, skipping`);
    res.status(200).send("OK - duplicate");
    return;
  }
  console.log(`revenueCatWebhook: TRANSFER from [${fromIds.length}] to [${targets.length}] ids processed`);
  res.status(200).send("OK");
}

/**
 * revenueCatWebhook — Reçoit les événements RevenuCat et met à jour Firestore.
 * URL à configurer dans RevenuCat Dashboard → Integrations → Webhooks.
 *
 * Hardening Lot 0 (T0.2) :
 *  - Comparaison constant-time du Bearer pour éviter timing attacks.
 *  - Idempotence par event.id : rejet duplicate si déjà traité (cache 30j
 *    via TTL Firestore sur revenuecat_webhook_events.expireAt).
 *  - Validation timestamp event : refus si > 5min futur ou > 7j passé
 *    (anti-replay grossier).
 *  - Skip si Firebase Auth user n'existe plus (évite user fantôme post-
 *    suppression de compte) — voir T0.5 RGPD orphelins.
 */
const revenueCatWebhook = onRequest(
  { region: "europe-west1", secrets: ["REVENUECAT_WEBHOOK_SECRET"] },
  async (req, res) => {
    // Vérifier la méthode
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }

    // Vérifier le secret — OBLIGATOIRE, rejeter si non configuré
    const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
    if (!secret) {
      console.error("revenueCatWebhook: REVENUECAT_WEBHOOK_SECRET not configured");
      res.status(500).send("Webhook not configured");
      return;
    }
    const authHeader = req.headers.authorization || "";
    const expected = `Bearer ${secret}`;
    // Constant-time compare : évite que la durée de la comparaison string
    // révèle combien de caractères du secret sont corrects (timing attack).
    if (
      authHeader.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected))
    ) {
      console.warn("revenueCatWebhook: invalid auth header");
      res.status(401).send("Unauthorized");
      return;
    }

    const event = req.body?.event;
    if (!event) {
      res.status(400).send("Missing event");
      return;
    }

    // T0.2 — anti-replay grossier sur le timestamp. RC envoie event_timestamp_ms.
    // Si l'event est étiqueté très loin dans le futur ou le passé, suspect.
    const eventTs = typeof event.event_timestamp_ms === "number"
      ? event.event_timestamp_ms
      : null;
    if (eventTs !== null) {
      const now = Date.now();
      const FIVE_MIN = 5 * 60 * 1000;
      const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
      if (eventTs > now + FIVE_MIN || eventTs < now - SEVEN_DAYS) {
        console.error(
          `revenueCatWebhook: timestamp out of bounds (${eventTs} vs now=${now}), event ignored`
        );
        // 200 OK pour éviter que RC retry — on accepte le rejet silencieux.
        res.status(200).send("OK - timestamp rejected");
        return;
      }
    }

    // T0.2 — idempotence par event.id (UUID unique par event RC). Le marqueur
    // est lu et créé DANS la transaction qui écrit l'abonnement (plus bas) :
    // si le traitement échoue, rien n'est marqué et le retry de RevenueCat
    // retraite l'événement au lieu de le prendre pour un doublon.
    const eventId = typeof event.id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(event.id)
      ? event.id
      : null;
    if (event.id !== undefined && !eventId) {
      console.error("revenueCatWebhook: invalid event id, skipping");
      res.status(200).send("OK - invalid event id");
      return;
    }
    const db = admin.firestore();
    const dedupRef = eventId ? db.doc(`revenuecat_webhook_events/${eventId}`) : null;

    // TRANSFER n'a pas d'app_user_id : traité à part, avant le flux par utilisateur.
    if (event.type === "TRANSFER") {
      await handleRevenueCatTransfer(db, event, eventId, eventTs, res);
      return;
    }

    const resolved = resolveAppUserId(event);
    if (!resolved.uid) {
      // Achat impossible à rattacher : tracé avec de quoi le retrouver dans
      // RevenueCat et le rattacher à la main (achat anonyme constaté en 1.0.35).
      const grantsAccess = ["INITIAL_PURCHASE", "RENEWAL", "NON_RENEWING_PURCHASE", "PRODUCT_CHANGE", "UNCANCELLATION"].includes(event.type);
      const detail = `${resolved.reason} ${event.type} event=${eventId ?? "?"} product=${event.product_id ?? "?"} store=${event.store ?? "?"} env=${event.environment ?? "?"} app_user_id=${event.app_user_id ?? "?"}`;
      if (grantsAccess) console.error(`revenueCatWebhook: UNATTRIBUTED PURCHASE (${detail}), skipping`);
      else console.warn(`revenueCatWebhook: unattributed event (${detail}), skipping`);
      res.status(200).send(resolved.reason === "ambiguous" ? "OK - ambiguous user" : "OK - skipped anonymous");
      return;
    }
    const appUserId = resolved.uid;
    // app_user_id = uid Firebase : refuser tout ce qui pourrait former un
    // autre chemin Firestore (ex. "a/b") dans subscriptions/{appUserId}.
    if (typeof appUserId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(appUserId)) {
      console.warn(`revenueCatWebhook: invalid app_user_id (event=${eventId ?? "?"}, type=${event.type}), skipping`);
      res.status(200).send("OK - invalid user id");
      return;
    }

    // T0.2 + T0.5 — skip si le user Firebase Auth n'existe plus (compte
    // supprimé). Évite de recréer un user fantôme dans subscriptions/
    // via un webhook RC en retard. RC retry pendant ~3 jours → check
    // côté Auth tant qu'on est dans cette fenêtre.
    try {
      await admin.auth().getUser(appUserId);
    } catch (err) {
      if (err?.code === "auth/user-not-found") {
        console.log(
          `revenueCatWebhook: user ${appUserId} no longer exists in Auth, skipping`
        );
        res.status(200).send("OK - user deleted");
        return;
      }
      // Autre erreur (réseau Auth, etc.) : 500 pour que RevenueCat réessaie
      // (rien n'est encore marqué comme traité).
      console.error(`revenueCatWebhook: getUser check failed:`, err?.message ?? err);
      res.status(500).send("Auth lookup failed");
      return;
    }

    const eventType = event.type;
    const entitlements = event.entitlement_ids || [];

    // Déterminer le tier
    let tier = "free";
    if (entitlements.includes("family")) tier = "family";
    else if (entitlements.includes("premium")) tier = "premium";

    // Déterminer le status
    let status = "active";
    // BILLING_ISSUE : la période de grâce du store (si activée) est portée par
    // grace_period_expiration_at_ms ; l'accès reste ouvert jusque-là.
    const expiryMs =
      eventType === "BILLING_ISSUE" && typeof event.grace_period_expiration_at_ms === "number"
        ? event.grace_period_expiration_at_ms
        : event.expiration_at_ms;
    const expiresAt = Number.isFinite(expiryMs) && expiryMs > 0 ? new Date(expiryMs).toISOString() : null;

    switch (eventType) {
      case "INITIAL_PURCHASE":
      case "RENEWAL":
      case "PRODUCT_CHANGE":
      case "UNCANCELLATION":
      case "NON_RENEWING_PURCHASE":
      case "SUBSCRIPTION_EXTENDED":
      case "TEMPORARY_ENTITLEMENT_GRANT":
        status = "active";
        break;
      case "CANCELLATION":
        // CUSTOMER_SUPPORT = remboursement : l'accès est retiré tout de suite.
        // Les autres raisons (désabonnement, erreur de paiement…) gardent
        // l'accès jusqu'à expiresAt.
        if (event.cancel_reason === "CUSTOMER_SUPPORT") {
          status = "expired";
          tier = "free";
        } else {
          status = "cancelled";
        }
        break;
      case "BILLING_ISSUE":
        status = "billing_issue";
        break;
      case "EXPIRATION":
        status = "expired";
        tier = "free";
        break;
      case "SUBSCRIBER_ALIAS":
        // Juste un alias, pas de changement de status
        res.status(200).send("OK - alias");
        return;
      default:
        // TEST, SUBSCRIPTION_PAUSED, INVOICE_ISSUANCE… : ne pas
        // écraser l'abonnement avec un status "active" et un tier déduit
        // d'entitlement_ids éventuellement vides.
        console.log(`revenueCatWebhook: unhandled event type ${eventType}, skipping`);
        res.status(200).send("OK - ignored");
        return;
    }

    // Mettre à jour Firestore
    // Déterminer le billing period depuis le product ID
    const productId = event.product_id || "";
    let billingPeriod = "unknown";
    if (productId.includes("lifetime")) billingPeriod = "lifetime";
    else if (productId.includes("annual")) billingPeriod = "annual";
    else if (productId.includes("monthly")) billingPeriod = "monthly";

    // Mesure O3 (rapport gratuit → essai, docs/strategie/MESURE_O3.md) : dates
    // du premier essai et du premier paiement. Seule une date plus ancienne
    // remplace la valeur gardée (événements livrés dans le désordre).
    const firstsFor = (existingData) => conversionFirsts(event, eventTs, existingData);
    const pricing = pricingFields(event);

    // Date de fin absente de l'événement. Elle n'est effacée que pour un droit
    // sans fin par nature (achat non renouvelable, produit à vie, droit
    // promotionnel) : gardée par le merge, cleanupExpiredSubscriptions la lirait
    // comme expirée et couperait l'accès. Pour les autres (CANCELLATION,
    // BILLING_ISSUE, EXPIRATION…), la date connue est gardée telle quelle.
    // TEMPORARY_ENTITLEMENT_GRANT (panne du store) n'efface jamais : un droit
    // temporaire ne doit pas devenir permanent si l'achat n'est pas confirmé.
    const endlessByNature =
      status === "active" &&
      eventType !== "TEMPORARY_ENTITLEMENT_GRANT" &&
      (eventType === "NON_RENEWING_PURCHASE" ||
        billingPeriod === "lifetime" ||
        event.period_type === "PROMOTIONAL" ||
        event.store === "PROMOTIONAL");
    const expiryPatch = expiresAt
      ? { expiresAt }
      : endlessByNature ? { expiresAt: admin.firestore.FieldValue.delete() } : {};

    const subscriptionData = {
      tier,
      status,
      billingPeriod,
      ...expiryPatch,
      ...(productId && { productId }),
      ...pricing,
      ...(eventTs !== null && { lastEventTimestampMs: eventTs }),
      updatedAt: admin.firestore.Timestamp.now(),
      lastEvent: eventType,
    };

    // Transaction : marqueur anti-doublon + abonnement écrits ensemble (ou pas
    // du tout). Évite aussi les race conditions entre deux webhooks simultanés.
    let duplicate = false;
    try {
      await db.runTransaction(async (tx) => {
        const subRef = db.doc(`subscriptions/${appUserId}`);
        const dedupSnap = dedupRef ? await tx.get(dedupRef) : null;
        if (dedupSnap?.exists) {
          duplicate = true;
          return;
        }
        const existing = await tx.get(subRef);
        const existingData = existing.exists ? existing.data() : {};
        if (dedupRef) {
          tx.create(dedupRef, {
            eventId,
            eventType: eventType ?? "unknown",
            receivedAt: admin.firestore.FieldValue.serverTimestamp(),
            // TTL field — Firestore TTL policy auto-purge après expireAt.
            // Provisionner avec functions/scripts/enable-rc-webhook-ttl.js.
            expireAt: admin.firestore.Timestamp.fromMillis(
              Date.now() + 30 * 24 * 60 * 60 * 1000
            ),
          });
        }

        // Ne pas écraser l'état avec un event plus ancien que le dernier traité
        // (RevenueCat ne garantit pas l'ordre de livraison ni des retries).
        // On compare les horodatages des events, pas l'heure de traitement.
        const firsts = firstsFor(existingData);
        if (eventTs !== null &&
            typeof existingData.lastEventTimestampMs === "number" &&
            existingData.lastEventTimestampMs > eventTs) {
          console.log(`revenueCatWebhook: skipping out-of-order event for ${appUserId}`);
          // L'état n'est pas écrasé, mais un premier essai arrivé en retard compte.
          if (Object.keys(firsts).length > 0) tx.set(subRef, firsts, { merge: true });
          return;
        }

        // Achat « À vie » : un abonnement souscrit à côté (annuel ou mensuel
        // gardé par le store) ne doit ni le remplacer ni, en expirant, faire
        // repasser le compte en gratuit. Son état est gardé à part, pour
        // reprendre la main si l'achat à vie est remboursé.
        if (billingPeriod !== "lifetime" && holdsLifetime(existingData, Date.now())) {
          const prev = existingData.otherSubscription;
          if (eventTs !== null && typeof prev?.lastEventTimestampMs === "number" &&
              prev.lastEventTimestampMs > eventTs) {
            console.log(`revenueCatWebhook: out-of-order ${eventType} for the subscription kept beside a lifetime purchase of ${appUserId}, skipping`);
            if (Object.keys(firsts).length > 0) tx.set(subRef, firsts, { merge: true });
            return;
          }
          console.log(`revenueCatWebhook: ${eventType} (${productId || "no product"}) kept beside the lifetime purchase of ${appUserId}`);
          tx.set(subRef, {
            otherSubscription: {
              tier,
              status,
              billingPeriod,
              productId: productId || null,
              // Un abonnement fini n'a plus de date à faire valoir.
              expiresAt: expiresAt ?? (tier === "free" ? null : prev?.expiresAt ?? null),
              lastEvent: eventType,
              lastEventTimestampMs: eventTs,
            },
            updatedAt: admin.firestore.Timestamp.now(),
            ...firsts,
          }, { merge: true });
          return;
        }
        if (billingPeriod === "lifetime" && tier === "free") {
          // Retrait d'un achat à vie que le document ne porte pas (il porte un
          // abonnement en cours) : l'abonnement n'est pas touché.
          if (existingData.billingPeriod && existingData.billingPeriod !== "lifetime" &&
              (existingData.tier || "free") !== "free") {
            console.warn(`revenueCatWebhook: ${eventType} of a lifetime purchase while ${appUserId} holds a ${existingData.billingPeriod} subscription, subscription kept`);
            if (Object.keys(firsts).length > 0) tx.set(subRef, firsts, { merge: true });
            return;
          }
          // Achat à vie remboursé ou retiré : l'abonnement gardé à part reprend
          // s'il court encore.
          const other = existingData.otherSubscription;
          const otherEnd = other?.expiresAt ? Date.parse(other.expiresAt) : NaN;
          if (other && other.tier && other.tier !== "free" &&
              ["active", "cancelled", "billing_issue"].includes(other.status) &&
              Number.isFinite(otherEnd) && otherEnd > Date.now()) {
            console.log(`revenueCatWebhook: lifetime purchase of ${appUserId} withdrawn, ${other.billingPeriod} subscription restored`);
            // Seuls les champs de l'abonnement : le prix et le type de période
            // de l'achat à vie ne doivent pas le suivre.
            const del = admin.firestore.FieldValue.delete();
            tx.set(subRef, {
              tier: other.tier,
              status: other.status,
              billingPeriod: other.billingPeriod || "unknown",
              expiresAt: other.expiresAt,
              productId: other.productId || del,
              periodType: del,
              priceAmount: del,
              priceCurrency: del,
              priceProductId: del,
              ...(eventTs !== null && { lastEventTimestampMs: eventTs }),
              updatedAt: admin.firestore.Timestamp.now(),
              lastEvent: eventType,
              otherSubscription: del,
              ...firsts,
            }, { merge: true });
            return;
          }
          if (holdsLifetime(existingData, Date.now())) {
            console.warn(`revenueCatWebhook: lifetime purchase of ${appUserId} withdrawn, no running subscription to restore (${other ? `${other.status}, ends ${other.expiresAt ?? "unknown"}` : "none kept"}), account becomes free`);
          }
        }

        // Achat à vie par un abonné : son abonnement en cours est gardé à part.
        const keepOther =
          billingPeriod === "lifetime" && tier !== "free" &&
          existingData.billingPeriod && existingData.billingPeriod !== "lifetime" &&
          (existingData.tier || "free") !== "free"
            ? {
                otherSubscription: {
                  tier: existingData.tier,
                  status: existingData.status || "active",
                  billingPeriod: existingData.billingPeriod,
                  productId: existingData.productId || null,
                  expiresAt: typeof existingData.expiresAt === "string" ? existingData.expiresAt : null,
                  lastEvent: existingData.lastEvent || null,
                  lastEventTimestampMs: typeof existingData.lastEventTimestampMs === "number" ? existingData.lastEventTimestampMs : null,
                },
              }
            : {};
        // Un achat à vie remboursé sans abonnement à reprendre : plus rien à garder.
        const dropOther = billingPeriod === "lifetime" && tier === "free" && existingData.otherSubscription
          ? { otherSubscription: admin.firestore.FieldValue.delete() }
          : {};

        tx.set(subRef, { ...subscriptionData, ...keepOther, ...dropOther, ...firsts }, { merge: true });
      });
    } catch (err) {
      console.error(`revenueCatWebhook: processing failed for event ${eventId ?? "(no id)"}:`, err);
      res.status(500).send("Processing failed");
      return;
    }
    if (duplicate) {
      console.log(`revenueCatWebhook: duplicate event ${eventId}, skipping`);
      res.status(200).send("OK - duplicate");
      return;
    }

    // Log webhook pour debug et audit — non bloquant : l'abonnement est déjà
    // écrit et l'événement marqué ; un échec ici ne doit pas renvoyer 5xx.
    try {
      await db.collection("webhook_logs").add({
        source: "revenuecat",
        appUserId,
        eventType,
        tier,
        status,
        productId,
        processedAt: admin.firestore.Timestamp.now(),
        expireAt: logExpireAt(),
      });
    } catch (err) {
      console.error("revenueCatWebhook: webhook_logs write failed:", err?.message ?? err);
    }

    console.log(`revenueCatWebhook: uid=${appUserId}, type=${eventType}, tier=${tier}, status=${status}`);
    res.status(200).send("OK");
  }
);

module.exports = {
  cleanupExpiredSubscriptions,
  revenueCatWebhook,
  conversionFirsts,
  oldestConversionFirsts,
  pricingFields,
};
