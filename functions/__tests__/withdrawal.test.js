/* global describe, it, expect, jest, beforeEach, afterEach */
// Fonction de rétractation (art. L221-21 et D221-5 du Code de la consommation) :
// validation, champ piège, limites de débit, enregistrement et accusé de réception.
const { Buffer } = require("node:buffer");
require("./setup");
const { memoryStore } = require("./memoryFirestore");
const fns = require("../index");
const { Resend } = require("resend");
const { _test: w } = require("../src/legal/withdrawal");

const NOW = Date.UTC(2026, 11, 17, 13, 5, 0); // 17/12/2026 14:05 à Paris

const VALID = {
  name: "Awa Diallo",
  email: "Awa.Diallo@Example.fr",
  store: "google_play",
  plan: "annual",
  purchaseDate: "2026-12-10",
  orderId: "GPA.3345-1234-5678-90123",
  hp_x: "",
};

const makeRes = () => {
  const res = { statusCode: 200, body: undefined, headers: {} };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.set = jest.fn((k, v) => { res.headers[k] = v; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  return res;
};

const makeReq = (body, { method = "POST", ip = "203.0.113.7", headers = {} } = {}) => {
  const raw = Buffer.from(JSON.stringify(body ?? {}));
  return {
    method,
    body,
    rawBody: raw,
    ip,
    headers: { "content-type": "application/json", "content-length": String(raw.length), "fastly-client-ip": ip, ...headers },
  };
};

const call = async (body, opts, now = NOW) => {
  const res = makeRes();
  await w.handleWithdrawalRequest(makeReq(body, opts), res, now);
  return res;
};

const requests = (docs) => [...docs.entries()].filter(([p]) => p.startsWith("withdrawalRequests/"));

let send;
beforeEach(() => {
  jest.clearAllMocks();
  w.resetInstanceWindowForTests();
  process.env.RESEND_API_KEY = "re_test";
  send = jest.fn(async () => ({ data: { id: "eid" }, error: null }));
  Resend.mockImplementation(() => ({ emails: { send } }));
});
afterEach(() => delete process.env.RESEND_API_KEY);

// ---------------------------------------------------------------------------
describe("withdrawalRequest export", () => {
  it("is exported by index.js as an HTTPS function", () => {
    expect(typeof fns.withdrawalRequest).toBe("function");
  });
});

// ---------------------------------------------------------------------------
describe("validateWithdrawal", () => {
  it("accepts a complete request and normalises it", () => {
    const { value, errors } = w.validateWithdrawal({ ...VALID, name: "  Awa   Diallo " }, NOW);
    expect(errors).toBeUndefined();
    expect(value).toEqual({
      name: "Awa Diallo",
      email: "awa.diallo@example.fr",
      store: "google_play",
      plan: "annual",
      purchaseDate: "2026-12-10",
      orderId: "GPA.3345-1234-5678-90123",
    });
  });

  it("makes the order number optional and accepts an Apple number", () => {
    expect(w.validateWithdrawal({ ...VALID, orderId: "" }, NOW).value.orderId).toBeNull();
    expect(w.validateWithdrawal({ ...VALID, store: "app_store", orderId: "MT5Q2XK9LP" }, NOW).value.orderId).toBe("MT5Q2XK9LP");
    expect(w.validateWithdrawal({ ...VALID, orderId: "GPA.3345-1234-5678-90123..2" }, NOW).errors).toBeUndefined();
  });

  it("returns one French message per invalid field", () => {
    const { errors } = w.validateWithdrawal({
      name: "A",
      email: "pas-un-email",
      store: "amazon",
      plan: "weekly",
      purchaseDate: "2026-02-31",
      orderId: "<script>",
    }, NOW);
    expect(Object.keys(errors).sort()).toEqual(["email", "name", "orderId", "plan", "purchaseDate", "store"]);
    for (const msg of Object.values(errors)) expect(typeof msg).toBe("string");
  });

  it("rejects a purchase date in the future, too old, or badly formatted", () => {
    expect(w.validateWithdrawal({ ...VALID, purchaseDate: "2026-12-25" }, NOW).errors.purchaseDate).toBeDefined();
    expect(w.validateWithdrawal({ ...VALID, purchaseDate: "2019-12-31" }, NOW).errors.purchaseDate).toBeDefined();
    expect(w.validateWithdrawal({ ...VALID, purchaseDate: "10/12/2026" }, NOW).errors.purchaseDate).toBeDefined();
    expect(w.validateWithdrawal({ ...VALID, purchaseDate: "2026-12-18" }, NOW).errors).toBeUndefined();
  });

  it("rejects control characters in the name and non-string values", () => {
    expect(w.validateWithdrawal({ ...VALID, name: "Awa\u0000Diallo" }, NOW).errors.name).toBeDefined();
    expect(w.validateWithdrawal({ ...VALID, email: ["a@b.fr"] }, NOW).errors.email).toBeDefined();
    // Date d'achat et n° de commande facultatifs : 4 champs obligatoires.
    expect(Object.keys(w.validateWithdrawal(null, NOW).errors)).toHaveLength(4);
  });

  it("makes the purchase date optional", () => {
    expect(w.validateWithdrawal({ ...VALID, purchaseDate: "" }, NOW).value.purchaseDate).toBeNull();
    const { value } = w.validateWithdrawal({ ...VALID, purchaseDate: undefined }, NOW);
    expect(value.purchaseDate).toBeNull();
  });

  it("strips bidirectional and zero-width characters from every field", () => {
    const { value } = w.validateWithdrawal({
      ...VALID,
      name: "Awa\u202e Diallo\u200b\u2066",
      email: "awa\u200d.diallo@example.fr\u200f",
      store: "google\u2069_play",
    }, NOW);
    expect(value.name).toBe("Awa Diallo");
    expect(value.email).toBe("awa.diallo@example.fr");
    expect(value.store).toBe("google_play");
    for (const cp of [0x200b, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069]) {
      expect(w.validateWithdrawal({ ...VALID, name: `Awa${String.fromCodePoint(cp)}Diallo` }, NOW).value.name).toBe("AwaDiallo");
    }
  });
});

// ---------------------------------------------------------------------------
describe("rate-limit keys", () => {
  it("normalises the e-mail: lower case, +tag removed, Gmail dots removed", () => {
    expect(w.normalizeEmailForLimit("Awa.Diallo+promo@Example.fr")).toBe("awa.diallo@example.fr");
    expect(w.normalizeEmailForLimit("a.w.a+x@gmail.com")).toBe("awa@gmail.com");
    expect(w.normalizeEmailForLimit("A.WA@googlemail.com")).toBe("awa@gmail.com");
    expect(w.normalizeEmailForLimit("+only@example.fr")).toBe("+only@example.fr");
  });

  it("groups IPv6 addresses by /64 and keeps IPv4 as is", () => {
    expect(w.ipRateKey("203.0.113.7")).toBe("203.0.113.7");
    expect(w.ipRateKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    const a = w.ipRateKey("2001:db8:abcd:12::1");
    expect(a).toBe("2001:db8:abcd:12::/64");
    expect(w.ipRateKey("2001:0db8:abcd:0012:ffff:1:2:3")).toBe(a);
    expect(w.ipRateKey("[2001:db8:abcd:12::99]")).toBe(a);
    expect(w.ipRateKey("2001:db8:abcd:13::1")).not.toBe(a);
    expect(w.ipRateKey("::1")).toBe("0:0:0:0::/64");
  });

  it("hashes keys with HMAC when the secret is available", () => {
    const plain = w.hashKey("withdrawal_ip", "203.0.113.7");
    process.env.RECAP_UNSUBSCRIBE_SECRET = "s3cret";
    try {
      const keyed = w.hashKey("withdrawal_ip", "203.0.113.7");
      expect(keyed).toMatch(/^withdrawal_ip_[0-9a-f]{32}$/);
      expect(keyed).not.toBe(plain);
    } finally {
      delete process.env.RECAP_UNSUBSCRIBE_SECRET;
    }
  });
});

// ---------------------------------------------------------------------------
describe("handleWithdrawalRequest — request shape", () => {
  it("refuses anything but POST", async () => {
    memoryStore({});
    const res = await call(VALID, { method: "GET" });
    expect(res.statusCode).toBe(405);
    expect(res.headers.Allow).toBe("POST");
  });

  it("refuses a non-JSON body", async () => {
    memoryStore({});
    const res = await call(VALID, { headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(res.statusCode).toBe(415);
  });

  it("refuses a body larger than the limit", async () => {
    const docs = memoryStore({});
    const res = await call({ ...VALID, name: "x".repeat(w.MAX_BODY_BYTES) });
    expect(res.statusCode).toBe(413);
    expect(requests(docs)).toHaveLength(0);
  });

  it("refuses an array body", async () => {
    memoryStore({});
    const res = await call([VALID]);
    expect(res.statusCode).toBe(400);
  });

  it("returns field errors without storing anything", async () => {
    const docs = memoryStore({});
    const res = await call({ ...VALID, email: "nope" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ ok: false, error: "invalid_fields" });
    expect(res.body.fields.email).toMatch(/e-mail/);
    expect(requests(docs)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe("handleWithdrawalRequest — honeypot", () => {
  it("stores a request whose hidden field is filled (suspected), without acknowledgement", async () => {
    const docs = memoryStore({});
    const res = await call({ ...VALID, hp_x: "https://spam.example" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, emailSent: false });
    const stored = requests(docs);
    expect(stored).toHaveLength(1);
    expect(stored[0][1]).toMatchObject({ suspected: true, rateLimited: false, emailStatus: "skipped", supportCopyStatus: "sent" });
    expect(stored[0][1].hp_x).toBeUndefined();
    // Pas d'accusé au client ; une seule alerte support par heure.
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].to).toBe("support@suivibaby.com");
    await call({ ...VALID, hp_x: "x" }, {}, NOW + 1000);
    expect(requests(docs)).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("treats the former field name (website) as a trap too", async () => {
    const docs = memoryStore({});
    const res = await call({ ...VALID, website: "https://spam.example" });
    expect(res.statusCode).toBe(200);
    expect(requests(docs)[0][1].suspected).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("handleWithdrawalRequest — rate limits", () => {
  const acksTo = (addr) => send.mock.calls.filter(([p]) => p.to === addr).length;

  it("limits acknowledgements per IP per hour but still stores the request", async () => {
    const docs = memoryStore({});
    for (let i = 0; i < w.MAX_PER_IP_PER_HOUR; i += 1) {
      const res = await call({ ...VALID, email: `p${i}@example.fr` }, {}, NOW + i);
      expect(res.body.emailSent).toBe(true);
    }
    const blocked = await call({ ...VALID, email: "other@example.fr" }, {}, NOW + 10);
    expect(blocked.statusCode).toBe(200);
    expect(blocked.body).toMatchObject({ ok: true, emailSent: false });
    expect(blocked.body.requestId).toMatch(/^RET-/);
    const stored = requests(docs).find(([p]) => p.endsWith(blocked.body.requestId))[1];
    expect(stored).toMatchObject({ rateLimited: true, suspected: false, emailStatus: "skipped", supportCopyStatus: "sent" });
    expect(acksTo("other@example.fr")).toBe(0);
    // Another address, even in the same IPv6 /64, is handled separately from this IPv4.
    const other = await call({ ...VALID, email: "other@example.fr" }, { ip: "198.51.100.1" }, NOW + 11);
    expect(other.body.emailSent).toBe(true);
  });

  it("groups an IPv6 /64 for the IP limit", async () => {
    memoryStore({});
    for (let i = 0; i < w.MAX_PER_IP_PER_HOUR; i += 1) {
      await call({ ...VALID, email: `v${i}@example.fr` }, { ip: `2001:db8:1:2::${i + 1}` }, NOW + i);
    }
    const blocked = await call({ ...VALID, email: "v9@example.fr" }, { ip: "2001:db8:1:2:aaaa::9" }, NOW + 10);
    expect(blocked.body).toMatchObject({ ok: true, emailSent: false });
  });

  it("limits acknowledgements per normalised e-mail per day, whatever the IP, and keeps the request", async () => {
    const docs = memoryStore({});
    for (let i = 0; i < w.MAX_PER_EMAIL_PER_DAY; i += 1) {
      const res = await call({ ...VALID, email: "awa.diallo@gmail.com" }, { ip: `198.51.100.${i + 1}` }, NOW + i);
      expect(res.body.emailSent).toBe(true);
    }
    const blocked = await call({ ...VALID, email: "AWADIALLO+x@googlemail.com" }, { ip: "198.51.100.99" }, NOW + 10);
    expect(blocked.statusCode).toBe(200);
    expect(blocked.body.emailSent).toBe(false);
    expect(requests(docs)).toHaveLength(w.MAX_PER_EMAIL_PER_DAY + 1);
    expect(acksTo("awadiallo+x@googlemail.com")).toBe(0);
  });

  it("sends at most one support alert per hour for rate-limited requests", async () => {
    memoryStore({});
    for (let i = 0; i < w.MAX_PER_EMAIL_PER_DAY; i += 1) await call(VALID, { ip: `198.51.100.${i + 1}` }, NOW + i);
    send.mockClear();
    await call(VALID, { ip: "198.51.100.50" }, NOW + 10);
    await call(VALID, { ip: "198.51.100.51" }, NOW + 20);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].to).toBe("support@suivibaby.com");
    expect(send.mock.calls[0][0].subject).toContain("sans accusé");
    await call(VALID, { ip: "198.51.100.52" }, NOW + 60 * 60 * 1000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("counts the e-mail limit only after the request is stored", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const docs = memoryStore({});
    const setup = require("./setup");
    const realCollection = setup.mockFirestore.collection.getMockImplementation();
    setup.mockFirestore.collection.mockImplementation((name) => {
      const coll = realCollection(name);
      if (name !== "withdrawalRequests") return coll;
      return { ...coll, doc: (id) => ({ ...coll.doc(id), create: async () => { throw new Error("unavailable"); } }) };
    });
    for (let i = 0; i < w.MAX_PER_EMAIL_PER_DAY + 1; i += 1) {
      expect((await call(VALID, { ip: `198.51.100.${i + 1}` }, NOW + i)).statusCode).toBe(500);
    }
    const emailKey = w.hashKey("withdrawal_email", w.normalizeEmailForLimit(VALID.email));
    expect(docs.has(`rate_limits/${emailKey}`)).toBe(false);
    memoryStore({});
    const res = await call(VALID, { ip: "198.51.100.99" }, NOW + 10);
    expect(res.body.emailSent).toBe(true);
    spy.mockRestore();
  });

  it("stores only hashed keys in rate_limits (no IP or e-mail in clear)", async () => {
    const docs = memoryStore({});
    await call(VALID);
    const keys = [...docs.keys()].filter((p) => /^rate_limits\/withdrawal_(ip|email)_/.test(p));
    expect(keys).toHaveLength(2);
    for (const k of keys) {
      expect(k).not.toContain("203.0.113.7");
      expect(k).not.toContain("example");
      expect(docs.get(k).expireAt).toBeDefined();
    }
  });

  it("caps each instance regardless of the address", () => {
    for (let i = 0; i < w.MAX_PER_INSTANCE_PER_MINUTE; i += 1) expect(w.takeInstanceSlot(NOW)).toBe(true);
    expect(w.takeInstanceSlot(NOW)).toBe(false);
    expect(w.takeInstanceSlot(NOW + 60_000)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("handleWithdrawalRequest — global daily quota", () => {
  it("stores requests beyond the quota without any e-mail and alerts support once", async () => {
    const docs = memoryStore({ "rate_limits/withdrawal_global_20261217": { ackCount: w.MAX_ACKS_PER_DAY } });
    const res = await call(VALID);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, emailSent: false });
    expect(requests(docs)[0][1]).toMatchObject({ emailStatus: "skipped_quota", supportCopyStatus: "sent" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ to: "support@suivibaby.com" });
    expect(send.mock.calls[0][0].subject).toContain("Quota");
    expect(send.mock.calls[0][0].text).not.toContain("example.fr");

    await call({ ...VALID, email: "other@example.fr" }, { ip: "198.51.100.3" }, NOW + 1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(requests(docs)).toHaveLength(2);
    expect(docs.get("rate_limits/withdrawal_global_20261217")).toMatchObject({ ackCount: w.MAX_ACKS_PER_DAY, alerted: true });
  });

  it("counts each acknowledgement against the Paris day", async () => {
    const docs = memoryStore({});
    await call(VALID);
    await call({ ...VALID, email: "b@example.fr" }, { ip: "198.51.100.3" }, NOW + 1);
    expect(docs.get("rate_limits/withdrawal_global_20261217").ackCount).toBe(2);
    expect(docs.get("rate_limits/withdrawal_global_20261217").expireAt).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
describe("handleWithdrawalRequest — storage and e-mails", () => {
  it("stores the request with a server timestamp and sends the acknowledgement and the support copy", async () => {
    const docs = memoryStore({});
    const res = await call(VALID);

    expect(res.statusCode).toBe(200);
    expect(res.headers["Cache-Control"]).toBe("no-store");
    expect(res.body).toMatchObject({ ok: true, emailSent: true, receivedAt: new Date(NOW).toISOString() });
    expect(res.body.requestId).toMatch(/^RET-20261217-[2-9A-HJKMNP-Z]{6}$/);

    const stored = requests(docs);
    expect(stored).toHaveLength(1);
    const [path, data] = stored[0];
    expect(path).toBe(`withdrawalRequests/${res.body.requestId}`);
    expect(data).toMatchObject({
      requestId: res.body.requestId,
      name: "Awa Diallo",
      email: "awa.diallo@example.fr",
      store: "google_play",
      plan: "annual",
      purchaseDate: "2026-12-10",
      orderId: "GPA.3345-1234-5678-90123",
      source: "web",
      status: "received",
      createdAt: "TS", // FieldValue.serverTimestamp() in setup.js
      emailStatus: "sent",
      supportCopyStatus: "sent",
      emailError: null,
    });
    expect(data.receivedAt.toMillis()).toBe(NOW);
    // Conservée 5 ans, puis effacée par la TTL withdrawalRequests.expireAt.
    expect(data.expireAt.toMillis()).toBe(NOW + 5 * 365 * 24 * 60 * 60 * 1000);
    expect(data.website).toBeUndefined();

    expect(send).toHaveBeenCalledTimes(2);
    const ack = send.mock.calls.find(([p]) => p.to === "awa.diallo@example.fr")[0];
    expect(ack.from).toBe("Suivi Baby <noreply@suivibaby.com>");
    expect(ack.subject).toContain(res.body.requestId);
    expect(ack.html).toContain(res.body.requestId);
    expect(ack.html).toContain("17 décembre 2026");
    expect(ack.html).toContain("14:05");
    expect(ack.html).toContain("Abonnement annuel");
    expect(ack.html).toContain("Google Play");
    expect(ack.html).toContain("à compter de la réception de votre rétractation");
    expect(ack.html).toContain("si vous avez demandé que le service commence pendant le délai");
    expect(ack.text).toContain(res.body.requestId);
    // Aucun texte saisi dans l'accusé : ni nom, ni n° de commande, ni date saisie.
    for (const part of [ack.html, ack.text, ack.subject]) {
      expect(part).not.toContain("Awa");
      expect(part).not.toContain("GPA.3345");
      expect(part).not.toContain("10 décembre 2026");
    }
    const copy = send.mock.calls.find(([p]) => p.to === "support@suivibaby.com")[0];
    expect(copy.reply_to).toBe("awa.diallo@example.fr");
    expect(copy.subject).toContain(res.body.requestId);
    expect(copy.html).toContain("Play Console");
    expect(copy.html).toContain("Awa Diallo");
    expect(copy.html).toContain("GPA.3345-1234-5678-90123");
    expect(copy.html).toContain("10 décembre 2026");
  });

  it("escapes HTML in the support copy", async () => {
    memoryStore({});
    await call({ ...VALID, name: "<b>Awa</b> & co" });
    const copy = send.mock.calls.find(([p]) => p.to === "support@suivibaby.com")[0];
    expect(copy.html).toContain("&lt;b&gt;Awa&lt;/b&gt; &amp; co");
    expect(copy.html).not.toContain("<b>Awa</b>");
  });

  it("explains the Apple path and full refund for a lifetime purchase on the App Store", () => {
    const { html } = w.buildAcknowledgement(
      { requestId: "RET-20261217-ABCDEF", name: "A B", email: "a@b.fr", store: "app_store", plan: "lifetime", purchaseDate: "2026-12-10", orderId: null },
      new Date(NOW)
    );
    expect(html).toContain("reportaproblem.apple.com");
    expect(html).toContain("remboursement intégral");
    expect(html).toContain("si Apple n&#39;a pas remboursé, TESFA vous rembourse par virement au plus tard 14 jours après la date de votre rétractation");
  });

  it("shows « non renseignée » for a missing purchase date in the support copy", () => {
    const { text } = w.buildSupportCopy(
      { requestId: "RET-20261217-ABCDEF", name: "A B", email: "a@b.fr", store: "app_store", plan: "monthly", purchaseDate: null, orderId: null },
      new Date(NOW)
    );
    expect(text).toContain("Date d'achat : non renseignée");
    expect(text).toContain("N° de commande : non renseigné");
  });

  it("keeps the request and still confirms when the acknowledgement cannot be sent", async () => {
    send.mockImplementation(async (p) => (p.to === "support@suivibaby.com"
      ? { data: { id: "ok" }, error: null }
      : { data: null, error: { name: "validation_error", message: "domain not verified" } }));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const docs = memoryStore({});
    const res = await call(VALID);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, emailSent: false });
    expect(res.body.requestId).toBeDefined();
    const [, data] = requests(docs)[0];
    expect(data.emailStatus).toBe("failed");
    expect(data.supportCopyStatus).toBe("sent");
    expect(data.emailError).toBe("ack:resend_validation_error");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("acknowledgement e-mail failed"));
    // Journaux sans adresse e-mail.
    for (const args of spy.mock.calls) expect(args.join(" ")).not.toMatch(/@/);
    spy.mockRestore();
  });

  it("keeps the request when Resend throws or is not configured", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValue(new Error("network down"));
    let docs = memoryStore({});
    let res = await call(VALID);
    expect(res.body).toMatchObject({ ok: true, emailSent: false });
    expect(requests(docs)[0][1]).toMatchObject({ emailStatus: "failed", supportCopyStatus: "failed", emailError: "ack:send_exception support:send_exception" });

    delete process.env.RESEND_API_KEY;
    docs = memoryStore({});
    res = await call(VALID);
    expect(res.body).toMatchObject({ ok: true, emailSent: false });
    expect(requests(docs)[0][1]).toMatchObject({ emailStatus: "failed", emailError: "resend_not_configured" });
    spy.mockRestore();
  });

  it("answers 500 without sending e-mails when the request cannot be stored", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const docs = memoryStore({});
    const realCollection = require("./setup").mockFirestore.collection.getMockImplementation();
    require("./setup").mockFirestore.collection.mockImplementation((name) => {
      const coll = realCollection(name);
      if (name !== "withdrawalRequests") return coll;
      return { ...coll, doc: (id) => ({ ...coll.doc(id), create: async () => { throw new Error("unavailable"); } }) };
    });
    const res = await call(VALID);
    expect(res.statusCode).toBe(500);
    expect(res.body.message).toMatch(/support@suivibaby\.com/);
    expect(requests(docs)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("builds request numbers from the Paris date and an unambiguous alphabet", () => {
    // 23:30 UTC on 31/12 is already 01/01 in Paris.
    const id = w.newRequestId(new Date(Date.UTC(2026, 11, 31, 23, 30)));
    expect(id).toMatch(/^RET-20270101-[2-9A-HJKMNP-Z]{6}$/);
  });
});

// ---------------------------------------------------------------------------
describe("retryWithdrawalAcknowledgements", () => {
  const admin = require("firebase-admin");
  const failedDoc = (extra = {}) => ({
    requestId: "RET-20261217-ABCDEF",
    name: "Awa Diallo",
    email: "awa.diallo@example.fr",
    store: "google_play",
    plan: "annual",
    purchaseDate: null,
    orderId: null,
    receivedAt: admin.firestore.Timestamp.fromMillis(NOW),
    emailStatus: "failed",
    supportCopyStatus: "sent",
    emailRetryCount: 0,
    ...extra,
  });
  const PATH = "withdrawalRequests/RET-20261217-ABCDEF";

  it("is exported by index.js as a scheduled function", () => {
    expect(typeof fns.retryWithdrawalAcknowledgements).toBe("function");
  });

  it("resends a failed acknowledgement and marks it sent", async () => {
    const docs = memoryStore({ [PATH]: failedDoc() });
    const counts = await w.retryFailedAcknowledgements(NOW + 15 * 60 * 1000);
    expect(counts).toEqual({ sent: 1, failed: 0, abandoned: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].to).toBe("awa.diallo@example.fr");
    expect(send.mock.calls[0][0].html).toContain("17 décembre 2026");
    expect(docs.get(PATH)).toMatchObject({ emailStatus: "sent", emailRetryCount: 1, emailError: null });
  });

  it("also retries a support copy that did not go out", async () => {
    const docs = memoryStore({ [PATH]: failedDoc({ supportCopyStatus: "failed" }) });
    await w.retryFailedAcknowledgements(NOW);
    expect(send).toHaveBeenCalledTimes(2);
    expect(docs.get(PATH).supportCopyStatus).toBe("sent");
  });

  it("counts a failed attempt and keeps the request in the queue", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    send.mockResolvedValue({ data: null, error: { name: "rate_limit_exceeded", message: "x" } });
    const docs = memoryStore({ [PATH]: failedDoc({ emailRetryCount: 1 }) });
    const counts = await w.retryFailedAcknowledgements(NOW);
    expect(counts).toEqual({ sent: 0, failed: 1, abandoned: 0 });
    expect(docs.get(PATH)).toMatchObject({ emailStatus: "failed", emailRetryCount: 2, emailError: "ack:resend_rate_limit_exceeded" });
    spy.mockRestore();
  });

  it("gives up after the last attempt and alerts support once", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    send.mockImplementation(async (p) => (p.to === "support@suivibaby.com"
      ? { data: { id: "ok" }, error: null }
      : { data: null, error: { name: "validation_error", message: "bad" } }));
    const docs = memoryStore({ [PATH]: failedDoc({ emailRetryCount: w.MAX_ACK_RETRIES - 1 }) });
    const counts = await w.retryFailedAcknowledgements(NOW);
    expect(counts).toEqual({ sent: 0, failed: 0, abandoned: 1 });
    expect(docs.get(PATH)).toMatchObject({ emailStatus: "abandoned", emailRetryCount: w.MAX_ACK_RETRIES, supportAlertStatus: "sent" });
    const alerts = send.mock.calls.filter(([p]) => p.to === "support@suivibaby.com");
    expect(alerts).toHaveLength(1);
    expect(alerts[0][0].subject).toContain("RET-20261217-ABCDEF");
    // Plus rien au passage suivant.
    send.mockClear();
    await w.retryFailedAcknowledgements(NOW + 15 * 60 * 1000);
    expect(send).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("picks up a request left pending for more than 10 minutes, not a fresh one", async () => {
    const docs = memoryStore({
      [PATH]: failedDoc({ emailStatus: "pending" }),
      "withdrawalRequests/RET-20261217-FRESH2": failedDoc({ requestId: "RET-20261217-FRESH2", emailStatus: "pending", receivedAt: admin.firestore.Timestamp.fromMillis(NOW + 9 * 60 * 1000) }),
    });
    await w.retryFailedAcknowledgements(NOW + 10 * 60 * 1000 + 1);
    expect(docs.get(PATH).emailStatus).toBe("sent");
    expect(docs.get("withdrawalRequests/RET-20261217-FRESH2").emailStatus).toBe("pending");
  });

  it("leaves rate-limited, suspected and over-quota requests alone", async () => {
    memoryStore({
      "withdrawalRequests/RET-1": failedDoc({ requestId: "RET-1", emailStatus: "skipped" }),
      "withdrawalRequests/RET-2": failedDoc({ requestId: "RET-2", emailStatus: "skipped_quota" }),
    });
    await w.retryFailedAcknowledgements(NOW);
    expect(send).not.toHaveBeenCalled();
  });
});
