// In-memory stand-in for Firestore REST, the Wallet API, Google OAuth and Firebase Auth,
// so the Worker can be exercised end to end without touching the real project.
import crypto from "node:crypto";

export const S = {
  str: v => ({ stringValue: String(v) }),
  int: n => ({ integerValue: String(n) }),
  ts: ms => ({ timestampValue: new Date(ms).toISOString() })
};
export const un = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k,
  v.stringValue !== undefined ? v.stringValue
  : v.integerValue !== undefined ? +v.integerValue
  : v.booleanValue !== undefined ? v.booleanValue
  : v.timestampValue !== undefined ? Date.parse(v.timestampValue)
  : null]));

export class Fake {
  constructor() {
    this.docs = new Map();          // path -> {fields, updateTime}
    this.passes = new Set();        // saved wallet object ids
    this.calls = [];                // {method, url}
    this.seq = 0;
    this.failNextCommit = null;
    this.latency = 0;
  }
  put(path, fields) { this.docs.set(path, { fields, updateTime: this.nextTime() }); return this; }
  get(path) { return this.docs.get(path); }
  nextTime() { this.seq++; return new Date(Date.UTC(2026, 0, 1, 0, 0, this.seq)).toISOString(); }

  async fetch(url, opts = {}) {
    const u = String(url), method = (opts.method || "GET").toUpperCase();
    this.calls.push({ method, url: u });
    if (this.latency) await new Promise(r => setTimeout(r, this.latency));

    if (u.startsWith("https://oauth2.googleapis.com/token"))
      return json({ access_token: "fake-access-token", expires_in: 3600 });

    if (u.startsWith("https://identitytoolkit.googleapis.com/v1/accounts:lookup")) {
      const b = JSON.parse(opts.body || "{}");
      if (b.idToken === "admin") return json({ users: [{ email: "owner@konafa.test" }] });
      if (b.idToken === "staff") return json({ users: [{ email: "someone@else.test" }] });
      return json({ error: { message: "INVALID_ID_TOKEN" } }, 400);
    }

    if (u.startsWith("https://walletobjects.googleapis.com/")) {
      const id = decodeURIComponent(u.split("/loyaltyObject/")[1] || "").split("?")[0];
      if (!this.passes.has(id)) return json({ error: { code: 404 } }, 404);
      return json({ id });
    }

    if (u.startsWith("https://firestore.googleapis.com/v1/projects/")) {
      const after = u.split("/documents")[1].replace(/^\//, "");
      const qs = after.includes("?") ? after.slice(after.indexOf("?")) : "";
      let path = after.replace(/\?.*$/, "");
      const suffix = path.match(/:(commit|runQuery)$/)?.[0] || "";
      path = path.replace(/:(commit|runQuery)$/, "");

      if (suffix === ":commit") {
        const { writes } = JSON.parse(opts.body);
        if (this.failNextCommit) { const f = this.failNextCommit; this.failNextCommit = null; return json({ error: { code: 409, status: "ABORTED" } }, 409); }
        for (const w of writes) {
          const p = (w.update ? w.update.name : w.delete).split("/documents/")[1];
          const existing = this.docs.get(p);
          const pre = w.currentDocument || {};
          if (pre.exists === true && !existing) return json({ error: { code: 400, status: "FAILED_PRECONDITION", message: "no entity to update" } }, 400);
          if (pre.exists === false && existing) return json({ error: { code: 400, status: "FAILED_PRECONDITION", message: "entity already exists" } }, 400);
          if (pre.updateTime && (!existing || existing.updateTime !== pre.updateTime))
            return json({ error: { code: 400, status: "FAILED_PRECONDITION", message: "the stored version does not match the required base version" } }, 400);
        }
        const results = [];
        for (const w of writes) {
          const p = (w.update ? w.update.name : w.delete).split("/documents/")[1];
          if (w.delete) { this.docs.delete(p); results.push({}); continue; }
          const prev = this.docs.get(p);
          const fields = { ...(w.updateMask ? (prev ? prev.fields : {}) : {}), ...w.update.fields };
          if (w.updateMask) for (const k of Object.keys(prev?.fields || {})) if (!(k in w.update.fields)) fields[k] = prev.fields[k];
          this.docs.set(p, { fields, updateTime: this.nextTime() });
          results.push({ updateTime: this.docs.get(p).updateTime });
        }
        return json({ writeResults: results, commitTime: this.nextTime() });
      }

      if (suffix === ":runQuery") {
        const { structuredQuery } = JSON.parse(opts.body);
        // زي Firestore بالظبط: الأب في المسار، وأي parent جوه structuredQuery = 400
        if ("parent" in structuredQuery) return json({ error: { code: 400, message: "Invalid JSON payload received. Unknown name \"parent\" at 'structured_query'" } }, 400);
        const parent = path;
        const col = structuredQuery.from[0].collectionId;
        const prefix = (parent ? parent + "/" : "") + col + "/";
        let rows = [...this.docs.entries()].filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
          .map(([p, d]) => ({ name: "projects/p/databases/(default)/documents/" + p, ...d }));
        rows.sort((a, b) => (un(b.fields).ts || 0) - (un(a.fields).ts || 0));
        if (structuredQuery.limit) rows = rows.slice(0, structuredQuery.limit);
        return json(rows.map(r => ({ document: { name: r.name, fields: r.fields, updateTime: r.updateTime } })));
      }

      // plain document read (public API key or service account)
      const d = this.docs.get(path);
      if (!d) return json({ error: { code: 404, status: "NOT_FOUND" } }, 404);
      return json({ name: "projects/p/databases/(default)/documents/" + path, fields: d.fields, updateTime: d.updateTime });
    }
    throw new Error("unexpected fetch " + method + " " + u);
  }
}

function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
}

export function makeEnv(extra = {}) {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    PROJECT: "konafa-w-qahwa",
    API_KEY: "test-api-key",
    ISSUER_ID: "3388000000012345678",
    SITE_URL: "https://shop.test",
    LOGO_URL: "https://shop.test/logo.png",
    ADMIN_EMAIL: "owner@konafa.test",
    SA_JSON: JSON.stringify({ client_email: "sa@konafa.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }),
    ...extra
  };
}

export function seedShop(f, { need = 6, stampToken = "", cooldownHours = 4 } = {}) {
  f.put("config/main", { name: S.str("كنافة وقهوة"), need: S.int(need), reward: S.str("خصم 20٪"), cooldownHours: S.int(cooldownHours) });
  if (stampToken) f.put("secrets/stand", { token: S.str(stampToken) });
  return f;
}

export function seedCustomer(f, phone, { stamps = 0, rewards = 0, lastStampAt = 0, name = "عميل" } = {}) {
  f.put("customers/" + phone, { name: S.str(name), phone: S.str(phone), stamps: S.int(stamps), rewards: S.int(rewards), ...(lastStampAt ? { lastStampAt: S.ts(lastStampAt) } : {}) });
  return f;
}
