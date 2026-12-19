import test from "node:test";
import assert from "node:assert/strict";
import { Fake, makeEnv, seedShop, seedCustomer, S, un } from "./fake.mjs";
import worker from "../worker/index.js";

const PHONE = "01000000000";
const HOUR = 3600e3;
const TOKEN = "stand-abc";

function setup(opts = {}) {
  const f = new Fake();
  seedShop(f, { stampToken: TOKEN, ...opts });
  const env = makeEnv();
  globalThis.fetch = (u, o) => f.fetch(u, o);
  const call = async (path, { method = "POST", body, token } = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const r = await worker.fetch(new Request("https://konafa-wallet.test" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    return { status: r.status, json: await r.json() };
  };
  // a scan at the stand: the card URL carries the token
  const stamp = (c, t = TOKEN) => call("/stamp", { body: t === null ? { c } : { c, t } });
  const log = id => [...f.docs.keys()].filter(k => k.startsWith(`customers/${id}/log/`)).map(k => un(f.get(k).fields));
  return { f, env, call, stamp, log };
}

test("a scan at the stand stamps: +1, log entry, wallet synced", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  f.passes.add("3388000000012345678." + PHONE);
  const r = await stamp(PHONE);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.stamps, 1);
  assert.equal(r.json.need, 6);
  assert.equal(r.json.wallet, "saved");
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 1);
  const l = log(PHONE);
  assert.equal(l.length, 1);
  assert.equal(l[0].action, "stamp");
  assert.equal(l[0].actor, "customer");
  assert.equal(l[0].delta, 1);
  assert.equal(l[0].after, 1);
});

test("the printed stand (plain card link, no token) stamps and is logged as no-token", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  const a = await stamp(PHONE, null);          // plain link, no token
  assert.equal(a.status, 200);
  assert.equal(a.json.stamps, 1);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 1);
  assert.equal(log(PHONE).length, 1);
  assert.equal(log(PHONE)[0].via, "no-token");
});

test("a stand token still works and is logged as stand", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  assert.equal((await stamp(PHONE)).status, 200);
  assert.equal(log(PHONE)[0].via, "stand");
});

test("a wrong token is refused and changes nothing", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  const c = await stamp(PHONE, "stand-xyz");
  assert.equal(c.status, 403);
  assert.equal(c.json.error, "bad-token");
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 0);
  assert.equal(log(PHONE).length, 0);
});

test("no token configured: the plain link still stamps, a sent token is still checked", async () => {
  const { f, stamp } = setup({ stampToken: "" });
  seedCustomer(f, PHONE, { stamps: 0 });
  assert.equal((await stamp(PHONE, "anything")).status, 403);
  assert.equal((await stamp(PHONE, null)).status, 200);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 1);
});

test("a token left in the public config doc no longer unlocks the stamp", async () => {
  const { f, stamp } = setup({ stampToken: "" });
  f.put("config/main", { ...f.get("config/main").fields, stampToken: S.str("old-public-token") });
  seedCustomer(f, PHONE, { stamps: 0 });
  assert.equal((await stamp(PHONE, "old-public-token")).status, 403);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 0);
});

test("the cooldown applies to the plain link too: after 4h it stamps, right after it does not", async () => {
  const { f, stamp } = setup();
  seedCustomer(f, PHONE, { stamps: 2, lastStampAt: Date.now() - 9 * HOUR });
  assert.equal((await stamp(PHONE, null)).status, 200);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 3);
  assert.equal((await stamp(PHONE, null)).status, 429);
  assert.equal((await stamp(PHONE)).json.stamps, 3);
});

test("second scan inside 4h is rejected and records nothing", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 1, lastStampAt: Date.now() - 10 * 60e3 });
  const r = await stamp(PHONE);
  assert.equal(r.status, 429);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.reason, "cooldown");
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 1);
  assert.equal(log(PHONE).length, 0);
});

test("cooldown boundary: 3h59m rejected, 4h01m accepted", async () => {
  const a = setup(); seedCustomer(a.f, PHONE, { stamps: 2, lastStampAt: Date.now() - (4 * HOUR - 60e3) });
  assert.equal((await a.stamp(PHONE)).json.reason, "cooldown");
  const b = setup(); seedCustomer(b.f, PHONE, { stamps: 2, lastStampAt: Date.now() - (4 * HOUR + 60e3) });
  const ok = await b.stamp(PHONE);
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.stamps, 3);
});

test("two scans at the same instant: exactly one stamp lands", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  const [a, b] = await Promise.all([stamp(PHONE), stamp(PHONE)]);
  assert.equal([a, b].filter(x => x.json.ok).length, 1, "one request wins");
  assert.equal([a, b].filter(x => x.json.reason === "cooldown").length, 1);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 1);
  assert.equal(log(PHONE).length, 1);
});

test("commit retried once when a concurrent write slips in", async () => {
  const { f, stamp, log } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  f.failNextCommit = true;
  const r = await stamp(PHONE);
  assert.equal(r.json.ok, true);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 1);
  assert.equal(log(PHONE).length, 1);
});

test("full card does not take a 7th stamp", async () => {
  const { f, stamp } = setup();
  seedCustomer(f, PHONE, { stamps: 6 });
  const r = await stamp(PHONE);
  assert.equal(r.status, 409);
  assert.equal(r.json.reason, "full");
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 6);
});

test("unknown customer is a 404 and creates nothing", async () => {
  const { f, stamp } = setup();
  const r = await stamp("01111111111");
  assert.equal(r.status, 404);
  assert.equal(f.docs.has("customers/01111111111"), false);
});

test("phone formats collapse to one card", async () => {
  const { f, stamp } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  for (const v of ["+201000000000", "00201000000000", "0100 000 0000", "٠١٠٠٠٠٠٠٠٠٠"]) {
    f.put("customers/" + PHONE, { ...f.get("customers/" + PHONE).fields, lastStampAt: S.ts(0) });
    assert.equal((await stamp(v)).status, 200, "accepted " + v);
  }
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 4);
});

test("junk phone is refused before any write", async () => {
  const { stamp } = setup();
  assert.equal((await stamp("abc")).status, 400);
  assert.equal((await stamp("123")).status, 400);
});

test("/sync still requires the owner's Firebase token", async () => {
  const { f, call } = setup();
  seedCustomer(f, PHONE, { stamps: 2 });
  f.passes.add("3388000000012345678." + PHONE);
  assert.equal((await call("/sync", { body: { c: PHONE } })).status, 403);
  assert.equal((await call("/sync", { body: { c: PHONE }, token: "staff" })).status, 403);
  const ok = await call("/sync", { body: { c: PHONE }, token: "admin" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.saved, true);
});

test("audit: cashier stamp is logged, deletion lands in both logs", async () => {
  const { f, call, log } = setup();
  seedCustomer(f, PHONE, { stamps: 4 });
  assert.equal((await call("/audit", { body: { c: PHONE, action: "stamp", delta: 1, after: 5 } })).status, 403);
  const a = await call("/audit", { body: { c: PHONE, action: "stamp", delta: 1, after: 5, by: "owner@konafa.test" }, token: "admin" });
  assert.equal(a.json.ok, true);
  const d = await call("/audit", { body: { c: PHONE, action: "delete", delta: -1, after: 4, reason: "سكان من غير شراء", by: "owner@konafa.test" }, token: "admin" });
  assert.equal(d.json.ok, true);
  const l = log(PHONE);
  assert.equal(l.length, 2);
  assert.equal(l.find(x => x.action === "delete").reason, "سكان من غير شراء");
  const del = [...f.docs.keys()].filter(k => k.startsWith("deletions/"));
  assert.equal(del.length, 1);
  assert.equal(un(f.get(del[0]).fields).phone, PHONE);
});

test("audit reads: newest first, and only for the owner", async () => {
  const { f, call } = setup();
  seedCustomer(f, PHONE, { stamps: 1 });
  f.put("customers/" + PHONE + "/log/a", { ts: S.ts(Date.now() - 5000), action: S.str("stamp"), delta: S.int(1), actor: S.str("customer") });
  f.put("customers/" + PHONE + "/log/b", { ts: S.ts(Date.now() - 1000), action: S.str("delete"), delta: S.int(-1), actor: S.str("cashier"), reason: S.str("test") });
  assert.equal((await call("/audit?c=" + PHONE, { method: "GET" })).status, 403);
  const r = await call("/audit?c=" + PHONE, { method: "GET", token: "admin" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.entries.map(e => e.action), ["delete", "stamp"]);
  const g = await call("/audit?recent=1", { method: "GET", token: "admin" });
  assert.equal(g.status, 200);
  assert.ok(Array.isArray(g.json.entries));
});

test("/link still works for a real card and refuses an unknown one", async () => {
  const { f, call } = setup();
  seedCustomer(f, PHONE, { stamps: 3 });
  const r = await call("/link?c=" + PHONE, { method: "GET" });
  assert.equal(r.status, 200);
  assert.ok(r.json.url.startsWith("https://pay.google.com/gp/v/save/"));
  assert.equal((await call("/link?c=01111111111", { method: "GET" })).status, 404);
});

test("service account without datastore access returns a clear error, not a fake stamp", async () => {
  const { f, stamp } = setup();
  seedCustomer(f, PHONE, { stamps: 0 });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => String(u).includes("firestore.googleapis.com") && !String(u).includes("?key=")
    ? new Response(JSON.stringify({ error: { code: 403, status: "PERMISSION_DENIED" } }), { status: 403 })
    : realFetch(u, o);
  const r = await stamp(PHONE);
  assert.equal(r.status, 502);
  assert.equal(r.json.error, "firestore");
  assert.match(r.json.hint, /datastore/);
  assert.equal(un(f.get("customers/" + PHONE).fields).stamps, 0);
});

test("health check proves the service account can write, and cleans up after itself", async () => {
  const { f, call } = setup();
  const r = await call("/health/firestore", { body: { t: TOKEN } });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.wrote, true);
  assert.equal(r.json.deleted, true);
  assert.equal([...f.docs.keys()].filter(k => k.startsWith("_health/")).length, 0);
  assert.equal((await call("/health/firestore", { body: { t: "wrong" } })).status, 403);
});
