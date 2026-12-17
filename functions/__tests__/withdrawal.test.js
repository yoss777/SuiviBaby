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
  website: "",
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
    expect(Object.keys(w.validateWithdrawal(null, NOW).errors)).toHaveLength(5);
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
  it("drops a request whose hidden field is filled: nothing stored, no e-mail", async () => {
    const docs = memoryStore({});
    const res = await call({ ...VALID, website: "https://spam.example" });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe("rejected");
    expect(res.body.message).toMatch(/support@suivibaby\.com/);
    expect(requests(docs)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe("handleWithdrawalRequest — rate limits", () => {
  it("limits one IP address per hour", async () => {
    memoryStore({});
    for (let i = 0; i < w.MAX_PER_IP_PER_HOUR; i += 1) {
      const res = await call({ ...VALID, email: `p${i}@example.fr` }, {}, NOW + i);
      expect(res.statusCode).toBe(200);
    }
    const blocked = await call({ ...VALID, email: "other@example.fr" }, {}, NOW + 10);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body.error).toBe("rate_limited");
    // Another address is not affected.
    const other = await call({ ...VALID, email: "other@example.fr" }, { ip: "198.51.100.1" }, NOW + 11);
    expect(other.statusCode).toBe(200);
  });

  it("limits one e-mail address per day, whatever the IP", async () => {
    memoryStore({});
    for (let i = 0; i < w.MAX_PER_EMAIL_PER_DAY; i += 1) {
      const res = await call(VALID, { ip: `198.51.100.${i + 1}` }, NOW + i);
      expect(res.statusCode).toBe(200);
    }
    const blocked = await call({ ...VALID, email: "AWA.diallo@example.fr" }, { ip: "198.51.100.99" }, NOW + 10);
    expect(blocked.statusCode).toBe(429);
  });

  it("stores only hashed keys in rate_limits (no IP or e-mail in clear)", async () => {
    const docs = memoryStore({});
    await call(VALID);
    const keys = [...docs.keys()].filter((p) => p.startsWith("rate_limits/"));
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
    expect(ack.html).toContain("10 décembre 2026");
    expect(ack.html).toContain("GPA.3345-1234-5678-90123");
    expect(ack.text).toContain(res.body.requestId);
    const copy = send.mock.calls.find(([p]) => p.to === "support@suivibaby.com")[0];
    expect(copy.reply_to).toBe("awa.diallo@example.fr");
    expect(copy.subject).toContain(res.body.requestId);
    expect(copy.html).toContain("Play Console");
  });

  it("escapes HTML in the e-mails", async () => {
    memoryStore({});
    await call({ ...VALID, name: "<b>Awa</b> & co" });
    const ack = send.mock.calls.find(([p]) => p.to === "awa.diallo@example.fr")[0];
    expect(ack.html).toContain("&lt;b&gt;Awa&lt;/b&gt; &amp; co");
    expect(ack.html).not.toContain("<b>Awa</b>");
  });

  it("explains the Apple path and full refund for a lifetime purchase on the App Store", () => {
    const { html } = w.buildAcknowledgement(
      { requestId: "RET-20261217-ABCDEF", name: "A B", email: "a@b.fr", store: "app_store", plan: "lifetime", purchaseDate: "2026-12-10", orderId: null },
      new Date(NOW)
    );
    expect(html).toContain("reportaproblem.apple.com");
    expect(html).toContain("remboursement intégral");
    expect(html).toContain("non renseigné");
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
    expect(data.emailError).toMatch(/domain not verified/);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("acknowledgement e-mail failed"), expect.anything());
    spy.mockRestore();
  });

  it("keeps the request when Resend throws or is not configured", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValue(new Error("network down"));
    let docs = memoryStore({});
    let res = await call(VALID);
    expect(res.body).toMatchObject({ ok: true, emailSent: false });
    expect(requests(docs)[0][1]).toMatchObject({ emailStatus: "failed", supportCopyStatus: "failed" });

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
