const enc = new TextEncoder();
const b64u = buf => { const b = new Uint8Array(buf); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const j64 = o => b64u(enc.encode(JSON.stringify(o)));
let _key;
const getKey = env => _key || (_key = (() => {
  const k = JSON.parse(env.SA_JSON);
  const der = Uint8Array.from(atob(k.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), c => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
})());
const sign = async (env, claims) => {
  const h = j64({ alg: "RS256", typ: "JWT" }), p = j64(claims);
  const s = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await getKey(env), enc.encode(h + "." + p));
  return h + "." + p + "." + b64u(s);
};
const SCOPE_WALLET = "https://www.googleapis.com/auth/wallet_object.issuer";
const SCOPE_DATA = "https://www.googleapis.com/auth/datastore";
const _tok = {};
const token = async (env, scope = SCOPE_WALLET) => {
  const now = Math.floor(Date.now() / 1000), hit = _tok[scope];
  if (hit && hit.exp > now + 60) return hit.t;
  const k = JSON.parse(env.SA_JSON);
  const jwt = await sign(env, { iss: k.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + jwt });
  const j = await r.json();
  if (j.access_token) { _tok[scope] = { t: j.access_token, exp: now + 3000 }; return j.access_token; }
  return null;
};
const fromFs = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k,
  v.stringValue !== undefined ? v.stringValue
  : v.integerValue !== undefined ? +v.integerValue
  : v.doubleValue !== undefined ? v.doubleValue
  : v.booleanValue !== undefined ? v.booleanValue
  : v.timestampValue !== undefined ? Date.parse(v.timestampValue)
  : v.nullValue !== undefined ? null
  : v.mapValue ? fromFs(v.mapValue.fields || {})
  : v.arrayValue ? (v.arrayValue.values || []).map(x => fromFs({ v: x }).v)
  : null]));
const getDoc = async (env, col, id) => {
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${env.PROJECT}/databases/(default)/documents/${col}/${encodeURIComponent(id)}?key=${env.API_KEY}`);
  if (!r.ok) return null;
  return fromFs((await r.json()).fields || {});
};
const conf = async env => ({ name: "كنافة وقهوة", sub: "أصل النابلسية", need: 6, reward: "خصم 20٪🎁", cooldownHours: 4, ink: "#3b241b", ...(await getDoc(env, "config", "main") || {}) });
const adminEmail = async (env, tok) => {
  if (!tok) return null;
  const r = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + env.API_KEY, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: tok }) });
  if (!r.ok) return null;
  const j = await r.json();
  return j.users && j.users[0] && (j.users[0].email || "").toLowerCase();
};
const points = (c, f) => ({ label: "الأختام", balance: { string: `${c.stamps || 0} / ${f.need}` } });
// Shop location (from Youssef, Telegram 53380362). merchantLocations is the field Google uses for geofenced (nearby) notifications; Google sets the radius and the timing.
const MERCHANT_LOCATIONS = [{ latitude: 31.217106, longitude: 29.940573 }];
const CLASS_API = "https://walletobjects.googleapis.com/walletobjects/v1/loyaltyClass/";
const API = "https://walletobjects.googleapis.com/walletobjects/v1/loyaltyObject/";

/* ---------- Firestore over the service account (server-side writes) ---------- */
const fsBase = env => `https://firestore.googleapis.com/v1/projects/${env.PROJECT}/databases/(default)/documents`;
const fsPath = p => String(p).split("/").map(encodeURIComponent).join("/");
const fsReq = async (env, path, opts = {}) => {
  const at = await token(env, SCOPE_DATA);
  if (!at) throw new Error("no-datastore-token");
  const url = fsBase(env) + (path ? "/" + fsPath(path) : "") + (opts.suffix || "");
  return fetch(url, { ...opts, headers: { Authorization: "Bearer " + at, "Content-Type": "application/json", ...(opts.headers || {}) } });
};
const fsGet = async (env, path) => {
  const r = await fsReq(env, path);
  if (r.status === 404) return { exists: false };
  if (!r.ok) return { error: r.status, body: await r.text() };
  const j = await r.json();
  return { exists: true, doc: fromFs(j.fields || {}), updateTime: j.updateTime };
};
const fsCommit = async (env, writes) => {
  const r = await fsReq(env, "", { method: "POST", suffix: ":commit", body: JSON.stringify({ writes }) });
  const body = await r.text();
  return { ok: r.ok, status: r.status, body };
};
const fsQuery = async (env, parent, collectionId, limit) => {
  // الأب بيتحط في المسار (`.../documents/<parent>:runQuery`)، مش جوه structuredQuery — غير كده Firestore بيرفض الطلب
  const r = await fsReq(env, parent, { method: "POST", suffix: ":runQuery", body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId }], orderBy: [{ field: { fieldPath: "ts" }, direction: "DESCENDING" }], limit } }) });
  if (!r.ok) return { error: r.status, body: await r.text() };
  const arr = await r.json();
  return { rows: (arr || []).filter(x => x.document).map(x => ({ id: x.document.name.split("/").pop(), ...fromFs(x.document.fields || {}) })) };
};
// توكن الستاند في مستند خاص (secrets/stand) مش في config العام المقروء للجميع.
// الـworker بيقراه بالـservice account، فالزائر ما يقدرش يشوفه.
const standToken = async env => {
  const s = await fsGet(env, "secrets/stand");
  if (s.error) return { error: s.error, body: s.body };
  return { token: s.exists ? String(s.doc.token || "") : "" };
};
const TS = ms => ({ timestampValue: new Date(ms).toISOString() });
const INT = n => ({ integerValue: String(n) });
const STR = s => ({ stringValue: String(s == null ? "" : s) });

/* ---------- shared helpers ---------- */
const normPhone = p => {
  let s = String(p == null ? "" : p).replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/\D/g, "");
  if (s.startsWith("0020")) s = "0" + s.slice(4); else if (s.startsWith("20") && s.length === 12) s = "0" + s.slice(2);
  return s;
};
const okPhone = s => /^01\d{9}$/.test(s);
const cdHours = f => { const n = +f.cooldownHours; return Number.isFinite(n) && n >= 0 && n <= 720 ? n : 4; };
const walletPatch = async (env, id, c, f) => {
  try {
    const at = await token(env, SCOPE_WALLET);
    if (!at) return "error";
    const oid = env.ISSUER_ID + "." + id;
    const r = await fetch(API + oid, { method: "PATCH", headers: { Authorization: "Bearer " + at, "Content-Type": "application/json" }, body: JSON.stringify({ loyaltyPoints: points(c, f), accountName: c.name }) });
    if (r.status === 404) return "not-saved";
    return r.ok ? "saved" : "error";
  } catch (e) { return "error"; }
};

export default {
  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": env.SITE_URL, "Access-Control-Allow-Headers": "Authorization,Content-Type", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
    const out = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const u = new URL(req.url), path = u.pathname.replace(/\/+$/, "");
      const CLASS = `${env.ISSUER_ID}.konafa_card`;
      const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const isAdmin = async () => { const em = await adminEmail(env, bearer); return !!em && em === String(env.ADMIN_EMAIL || "").toLowerCase(); };

      if (path.endsWith("/link")) {
        const id = normPhone(u.searchParams.get("c"));
        if (!okPhone(id)) return out({ error: "no customer" }, 404);
        const c = await getDoc(env, "customers", id);
        if (!c) return out({ error: "no customer" }, 404);
        const f = await conf(env);
        const cls = { id: CLASS, issuerName: f.name, programName: f.sub || f.name, reviewStatus: "UNDER_REVIEW", hexBackgroundColor: f.ink, merchantLocations: MERCHANT_LOCATIONS,
          programLogo: { sourceUri: { uri: env.LOGO_URL }, contentDescription: { defaultValue: { language: "ar", value: f.name } } } };
        const obj = { id: `${env.ISSUER_ID}.${id}`, classId: CLASS, state: "ACTIVE", accountId: id, accountName: c.name, loyaltyPoints: points(c, f),
          barcode: { type: "QR_CODE", value: "KQ:" + id, alternateText: c.phone }, textModulesData: [{ header: "الجائزة", body: f.reward }] };
        const jwt = await sign(env, { iss: JSON.parse(env.SA_JSON).client_email, aud: "google", typ: "savetowallet", iat: Math.floor(Date.now() / 1000), origins: [env.SITE_URL], payload: { loyaltyClasses: [cls], loyaltyObjects: [obj] } });
        return out({ url: "https://pay.google.com/gp/v/save/" + jwt });
      }

      if (path.endsWith("/setup-class")) {
        // One-time, admin only: add the shop location to the already-saved class so existing passes update.
        if (!await isAdmin()) return out({ error: "forbidden" }, 403);
        const at = await token(env);
        const r = await fetch(CLASS_API + CLASS, { method: "PATCH", headers: { Authorization: "Bearer " + at, "Content-Type": "application/json" }, body: JSON.stringify({ merchantLocations: MERCHANT_LOCATIONS, reviewStatus: "UNDER_REVIEW" }) });
        if (r.status === 404) return out({ ok: true, patched: false, note: "class not created yet; it will include merchantLocations on first save" });
        if (!r.ok) return out({ error: "wallet error", status: r.status }, 502);
        return out({ ok: true, patched: true });
      }

      if (path.endsWith("/sync")) {
        if (!await isAdmin()) return out({ error: "forbidden" }, 403);
        const body = await req.json(), id = normPhone(body.c);
        if (!okPhone(id)) return out({ error: "no customer" }, 404);
        const c = await getDoc(env, "customers", id);
        if (!c) return out({ error: "no customer" }, 404);
        const f = await conf(env), at = await token(env), oid = env.ISSUER_ID + "." + id;
        const H = { Authorization: "Bearer " + at, "Content-Type": "application/json" };
        const r = await fetch(API + oid, { method: "PATCH", headers: H, body: JSON.stringify({ loyaltyPoints: points(c, f), accountName: c.name }) });
        if (r.status === 404) return out({ ok: true, saved: false });
        if (!r.ok) return out({ error: "wallet error" }, 502);
        if (body.msg) await fetch(API + oid + "/addMessage", { method: "POST", headers: H, body: JSON.stringify({ message: { header: f.name, body: String(body.msg).slice(0, 300), messageType: "TEXT_AND_NOTIFY" } }) });
        return out({ ok: true, saved: true });
      }

      /* ----- customer self-stamp: the 4-hour rule lives here, not in the browser ----- */
      if (path.endsWith("/stamp")) {
        if (req.method !== "POST") return out({ error: "method" }, 405);
        let body = {};
        try { body = await req.json(); } catch (e) { return out({ error: "bad-body" }, 400); }
        const id = normPhone(body.c);
        if (!okPhone(id)) return out({ error: "bad-phone" }, 400);
        const f = await conf(env), st = await standToken(env);
        // لو الـservice account مش قادر يقرأ، نقول السبب بدل ما ندّعي إن التوكن غلط
        if (st.error) return out({ error: "firestore", status: st.error, hint: st.error === 403 ? "service account needs roles/datastore.user" : undefined, detail: String(st.body || "").slice(0, 300) }, 502);
        // الستاند المطبوع القديم بيوصّل للينك الكارت من غير توكن، فبنقبل الختم من غير توكن كمان.
        // لو فيه توكن مبعوت فلازم يكون صح (توكن قديم/غلط = مرفوض)، والسجل بيسجّل الختم جه من إيه.
        const sent = String(body.t || ""), via = sent ? "stand" : "no-token";
        if (sent && (!st.token || sent !== st.token)) return out({ error: "bad-token" }, 403);
        const need = Math.max(1, +f.need || 6), cdMs = cdHours(f) * 3600e3;
        let last = null, finalDoc = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          const cur = await fsGet(env, "customers/" + id);
          if (cur.error) return out({ error: "firestore", status: cur.error, hint: cur.error === 403 ? "service account needs roles/datastore.user" : undefined }, 502);
          if (!cur.exists) return out({ error: "no-customer" }, 404);
          const c = cur.doc, stamps = +c.stamps || 0, lastMs = +c.lastStampAt || 0, now = Date.now();
          if (stamps >= need) return out({ ok: false, reason: "full", stamps, need }, 409);
          if (lastMs && now < lastMs + cdMs) return out({ ok: false, reason: "cooldown", stamps, need }, 429);
          const writes = [
            { update: { name: `projects/${env.PROJECT}/databases/(default)/documents/customers/${id}`, fields: { stamps: INT(stamps + 1), lastStampAt: TS(now), last: TS(now) } },
              updateMask: { fieldPaths: ["stamps", "lastStampAt", "last"] }, currentDocument: { updateTime: cur.updateTime } },
            { update: { name: `projects/${env.PROJECT}/databases/(default)/documents/customers/${id}/log/${crypto.randomUUID()}`, fields: {
                ts: TS(now), phone: STR(id), action: STR("stamp"), actor: STR("customer"), delta: INT(1), after: INT(stamps + 1), by: STR(""), reason: STR(""), via: STR(via) } },
              currentDocument: { exists: false } }
          ];
          const r = await fsCommit(env, writes);
          if (r.ok) { last = { stamps: stamps + 1, now }; finalDoc = { ...c, stamps: stamps + 1 }; break; }
          // another stamp landed between the read and the write: re-read and re-check
          if (!/FAILED_PRECONDITION|ABORTED/.test(r.body)) return out({ error: "commit", status: r.status, detail: r.body.slice(0, 200) }, 502);
        }
        if (!last) return out({ ok: false, reason: "busy" }, 429);
        const wallet = await walletPatch(env, id, finalDoc, f);
        return out({ ok: true, stamps: last.stamps, need, reward: f.reward, nextAt: new Date(last.now + cdMs).toISOString(), wallet });
      }

      /* ----- فحص سريع: هل الـservice account قادر يكتب في Firestore؟ (بيدوّر مستند تجريبي ويمسحه) ----- */
      if (path.endsWith("/health/firestore")) {
        if (req.method !== "POST") return out({ error: "method" }, 405);
        let body = {};
        try { body = await req.json(); } catch (e) { return out({ error: "bad-body" }, 400); }
        const st = await standToken(env);
        if (st.error) return out({ error: "firestore", status: st.error, hint: "service account needs roles/datastore.user", detail: String(st.body || "").slice(0, 300) }, 502);
        if (!st.token || String(body.t || "") !== st.token) return out({ error: "bad-token" }, 403);
        const hid = crypto.randomUUID();
        const name = `projects/${env.PROJECT}/databases/(default)/documents/_health/${hid}`;
        const w = await fsCommit(env, [{ update: { name, fields: { ts: TS(Date.now()), note: STR("health") } }, currentDocument: { exists: false } }]);
        if (!w.ok) return out({ ok: false, step: "create", status: w.status, hint: w.status === 403 ? "service account needs roles/datastore.user" : undefined, detail: w.body.slice(0, 200) }, 502);
        const g = await fsGet(env, "_health/" + hid);
        const d = await fsCommit(env, [{ delete: name }]);
        return out({ ok: !!g.exists && d.ok, wrote: true, read: !!g.exists, deleted: d.ok, deleteStatus: d.ok ? undefined : d.status });
      }

      /* ----- audit log: written server-side, read by the cashier app ----- */
      if (path.endsWith("/audit")) {
        if (!await isAdmin()) return out({ error: "forbidden" }, 403);
        if (req.method === "POST") {
          let b = {};
          try { b = await req.json(); } catch (e) { return out({ error: "bad-body" }, 400); }
          const id = normPhone(b.c);
          if (!okPhone(id)) return out({ error: "bad-phone" }, 400);
          const action = String(b.action || ""), delta = Math.trunc(+b.delta || 0), now = Date.now();
          if (!["stamp", "delete", "reward", "note"].includes(action)) return out({ error: "bad-action" }, 400);
          const e = { ts: TS(now), phone: STR(id), action: STR(action), actor: STR("cashier"), delta: INT(delta), after: INT(Math.trunc(+b.after || 0)), by: STR(b.by || ""), reason: STR(String(b.reason || "").slice(0, 200)) };
          const writes = [{ update: { name: `projects/${env.PROJECT}/databases/(default)/documents/customers/${id}/log/${crypto.randomUUID()}`, fields: e }, currentDocument: { exists: false } }];
          if (action === "delete") writes.push({ update: { name: `projects/${env.PROJECT}/databases/(default)/documents/deletions/${crypto.randomUUID()}`, fields: e }, currentDocument: { exists: false } });
          const r = await fsCommit(env, writes);
          return r.ok ? out({ ok: true }) : out({ error: "commit", status: r.status, detail: r.body.slice(0, 200) }, 502);
        }
        const limit = Math.min(200, Math.max(1, +u.searchParams.get("limit") || 50));
        if (u.searchParams.get("recent")) {
          const q = await fsQuery(env, "", "deletions", limit);
          return q.error ? out({ error: "query", status: q.error, detail: String(q.body || "").slice(0, 300) }, 502) : out({ entries: q.rows });
        }
        const id = normPhone(u.searchParams.get("c"));
        if (!okPhone(id)) return out({ error: "bad-phone" }, 400);
        const q = await fsQuery(env, "customers/" + id, "log", limit);
        return q.error ? out({ error: "query", status: q.error, detail: String(q.body || "").slice(0, 300) }, 502) : out({ entries: q.rows });
      }

      return out({ error: "not found" }, 404);
    } catch (e) {
      return out({ error: "server error" }, 500);
    }
  },
};
