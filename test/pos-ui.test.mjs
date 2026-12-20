import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

function chromePath() {
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try { return execSync("command -v " + bin, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); }
    catch { /* try the next browser name */ }
  }
  return null;
}

const CHROME = chromePath();
const run = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { encoding: "utf8", timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    if (err && !stdout) reject(err); else resolve(stdout);
  });
});

test("POS cash change and discount flow stays local and day report reconciles", { skip: CHROME ? false : "no chrome binary" }, async () => {
  const harness = `<script>
  (async function(){
    var checks=[];
    function chk(name, condition, value){checks.push((condition?"PASS":"FAIL")+" "+name+(value!==undefined?"="+value:""));}
    function click(el){if(!el) throw new Error("missing control");el.click();}
    function type(el, value){if(!el) throw new Error("missing input");el.value=value;el.dispatchEvent(new Event("input",{bubbles:true}));}
    try {
      chk("brand", document.querySelector(".brand").textContent.indexOf("كنافة وقهوة")>=0 && !document.querySelector(".brand").textContent.includes("كاشير الأيفنت"));
      chk("menu24", window.KQCore.defaultMenu().length===24);
      var cats=Array.from(document.querySelectorAll(".cat"));
      click(cats.find(function(b){return b.textContent==="نابلسية";}));
      click(document.querySelector("[data-item]"));
      var piece=Array.from(document.querySelectorAll("#sheet [data-v]")).find(function(b){return b.textContent.includes("قطعة");});
      click(piece);
      click(document.getElementById("cartOpen"));
      var total=document.getElementById("cartTotal");
      chk("payment-total-preserved", total && total.textContent==="65 ج", total && total.textContent);
      var discountType=document.getElementById("discountType");
      discountType.value="percent";
      discountType.dispatchEvent(new Event("change",{bubbles:true}));
      type(document.getElementById("discountValue"),"10");
      chk("discount-total", document.getElementById("cartTotal").textContent==="58.50 ج", document.getElementById("cartTotal").textContent);
      chk("cart-discount-line", document.getElementById("cartSummary").textContent.includes("الخصم") && document.getElementById("cartSummary").textContent.includes("6.50 ج"));
      var cash=document.querySelector('[data-pay="cash"]');
      click(cash);
      chk("cash-field-only", !document.getElementById("cashPanel").hidden && !!document.getElementById("cashReceived"));
      type(document.getElementById("cashReceived"),"50");
      chk("underpayment-shown", document.getElementById("cashChangeResult").textContent.includes("ناقص 8.50 ج"), document.getElementById("cashChangeResult").textContent);
      click(document.querySelector('[data-pay="cash"]'));
      chk("underpayment-not-recorded", JSON.parse(localStorage.getItem("kq_pos_v1")).orders.length===0);
      type(document.getElementById("cashReceived"),"100");
      chk("change", document.getElementById("cashChangeResult").textContent.includes("41.50 ج"), document.getElementById("cashChangeResult").textContent);
      click(document.querySelector('[data-pay="cash"]'));
      var saved=JSON.parse(localStorage.getItem("kq_pos_v1"));
      chk("cash-snapshot", saved.orders.length===1 && saved.orders[0].subtotal===6500 && saved.orders[0].discount.amount===650 && saved.orders[0].total===5850, JSON.stringify(saved.orders[0]));
      chk("draft-cleared", saved.draft.length===0 && saved.draftDiscount.value==="");

      click(Array.from(document.querySelectorAll(".cat")).find(function(b){return b.textContent==="قهوة";}));
      click(Array.from(document.querySelectorAll("[data-item]")).find(function(b){return b.textContent.includes("قهوة عربي");}));
      click(document.getElementById("cartOpen"));
      chk("instapay-no-change-field", document.getElementById("cashPanel").hidden && !document.getElementById("cashReceived"));
      click(document.querySelector('[data-pay="insta"]'));
      saved=JSON.parse(localStorage.getItem("kq_pos_v1"));
      chk("insta-recorded", saved.orders.length===2 && saved.orders[1].pay==="insta" && saved.orders[1].total===3000);

      click(document.querySelector('nav [data-tab="today"]'));
      chk("day-totals", document.getElementById("main").textContent.includes("88.50 ج") && document.getElementById("main").textContent.includes("6.50 ج"));
      click(document.getElementById("closeDay"));
      click(document.getElementById("doClose"));
      var report=document.querySelector("#sheet .pre");
      chk("report-reconciles", report && report.textContent.includes("قبل الخصم: 95 ج") && report.textContent.includes("الخصومات: -6.50 ج") && report.textContent.includes("كاش: 58.50 ج") && report.textContent.includes("إنستاباي: 30 ج") && report.textContent.includes("الإجمالي: 88.50 ج"), report && report.textContent);
      var finalState=JSON.parse(localStorage.getItem("kq_pos_v1"));
      chk("closed-day-snapshot", finalState.days.length===1 && finalState.days[0].discounts===650 && finalState.days[0].total===8850 && finalState.orders.length===0);
    } catch(e) { checks.push("FAIL exception="+String(e && e.stack || e)); }
    document.title="SELFTEST|"+checks.join("|");
  })();
  </script>`;
  const html = readFileSync(path.join(root, "pos", "index.html"), "utf8")
    .replace('if ("serviceWorker" in navigator) {\n  window.addEventListener("load", function () {\n    navigator.serviceWorker.register("sw.js").catch(function () {});\n  });\n}', "")
    .replace("</body>", harness + "</body>");
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    const relative = pathname === "/pos/" ? "pos/index.html" : pathname.slice(1);
    const filename = path.resolve(root, relative);
    if (!filename.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
    try {
      const body = filename === path.join(root, "pos", "index.html") ? Buffer.from(html) : readFileSync(filename);
      const ext = path.extname(filename);
      const type = ext === ".js" ? "text/javascript" : ext === ".webmanifest" ? "application/manifest+json" : ext === ".png" ? "image/png" : "text/html; charset=utf-8";
      res.writeHead(200, { "Content-Type": type });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const dom = await run(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--disable-dev-shm-usage", "--dump-dom", `http://127.0.0.1:${port}/pos/`]);
    const title = dom.split("<title>")[1]?.split("</title>")[0] || "";
    assert.ok(title.startsWith("SELFTEST|"), "page did not finish: " + dom.slice(-2000));
    const failures = title.split("|").filter(x => x.startsWith("FAIL"));
    assert.deepEqual(failures, [], "failed UI checks: " + failures.join(" | "));
    assert.equal(title.split("|").filter(x => x.startsWith("PASS")).length, 16);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});
