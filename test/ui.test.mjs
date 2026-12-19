// Renders the real card page in headless Chrome with Firebase stubbed out, and checks what
// the customer actually sees: the stamp button state, the counter, the bar, and what happens
// on a tap. Skipped when no Chrome binary is available.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const CARD = readFileSync(path.join(here, "..", "index.html"), "utf8");

function chromePath() {
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try { return execSync("command -v " + bin, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() } catch (e) { /* next */ }
  }
  return null;
}

// Stubs: two configs (a card mid-way, a full card), a customer, and a stamp endpoint that
// answers like the Worker does.
const STUB = `<script>
(function(){
  var q=new URLSearchParams(location.search), NOW=Date.now(), H=3600e3;
  window.__ts=function(ms){return {toMillis:function(){return ms}}};
  window.__CUST={id:"01000000000",name:"يوسف محمد",phone:"01000000000",stamps:+(q.get("stamps")||2),rewards:0,
    lastStampAt:window.__ts(NOW-(+(q.get("last")||9))*H)};
  var CFG={name:"كنافة وقهوة",sub:"أصل النابلسية",need:6,reward:"خصم 20٪🎁",welcome:"اجمع أختامك واستلم هديتك",
    bg:"#EDD8B8",ink:"#3b241b",cooldownHours:4,stampToken:"stand-abc"};
  window.__FETCHES=[];
  window.firebase={initializeApp:function(){},firestore:function(){
    var db={};
    db.collection=function(c){
      return {
        doc: function(){
          return {
            onSnapshot: function(cb){
              setTimeout(function(){
                cb({exists:true,data:function(){return c==="config"?CFG:Object.assign({},window.__CUST)}});
              },0);
            }
          };
        }
      };
    };
    db.FieldValue={serverTimestamp:function(){return {}}};
    return db;
  }};
  window.fetch=async function(u,o){
    u=String(u);
    if(u.indexOf("/stamp")>=0){
      window.__FETCHES.push(u);
      if(location.search.indexOf("t=stale")>=0){
        window.__STALE=(window.__STALE||0)+1;
        if(window.__STALE===1) return {ok:false,status:403,json:async function(){return {error:"bad-token"}}};
      }
      if(location.search.indexOf("t=slow")>=0){
        window.__FIRST=(window.__FIRST||0)+1;
        if(window.__FIRST===1) return {ok:false,status:404,json:async function(){return {error:"no-customer"}}};
      }
      return {ok:true,status:200,json:async function(){
        window.__CUST.stamps++;
        return {ok:true,stamps:window.__CUST.stamps,need:6,reward:CFG.reward,wallet:"saved"};
      }};
    }
    return {ok:true,status:200,json:async function(){return {}}};
  };
})();
</script>`;

const HARNESS = `<script>
(function(){
  var q=new URLSearchParams(location.search), R=[];
  function chk(n,c,v){R.push((c?"PASS":"FAIL")+" "+n+(v!==undefined?"="+v:""))}
  var b=document.getElementById("stp"),g=document.getElementById("gr"),pn=document.getElementById("pn"),fl=document.getElementById("fill");
  setTimeout(function(){
    chk("noQrOnCard",!document.querySelector(".qr")&&!document.querySelector("canvas"));
    chk("noQrNode",!document.getElementById("qr"));
    chk("grid",g.children.length===6,g.children.length);
    chk("bar",fl.style.width===Math.round(Math.min(window.__CUST.stamps,6)/6*100)+"%",fl.style.width);
    chk("counter",pn.textContent===window.__CUST.stamps+" من 6",pn.textContent);
    chk("enabled",b.disabled===false);
    chk("label",b.textContent.indexOf("اختم زيارتك")>=0,b.textContent);
    chk("noHint",document.getElementById("stm").textContent==="",document.getElementById("stm").textContent);
    b.click();
    chk("waLink",document.getElementById("wa").getAttribute("href")==="https://wa.me/201299966048",document.getElementById("wa").getAttribute("href"));
    chk("noInvite",!document.getElementById("inv"));
    chk("walletLabel",document.getElementById("gw").textContent.indexOf("أضف الكارت")>=0);
    chk("requestOnTap",window.__FETCHES.length===1,window.__FETCHES.length);
    document.title="SELFTEST|"+R.join("|");
  },1700);
})();
</script>`;

function buildPage(withHarness = true) {
  const html = CARD
    .replace(/<script src="https:\/\/www\.gstatic\.com[^"]+"><\/script>/g, "")
    .replace('<script>\n/* >>>', STUB + '<script>\n/* >>>');
  return withHarness ? html.replace("</body>", HARNESS + "</body>") : html;
}

const run = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { encoding: "utf8", timeout: 45000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    if (err && !stdout) reject(err); else resolve(stdout);
  });
});

function serve(html) {
  return new Promise(resolve => {
    const srv = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port }));
  });
}

const CHROME = chromePath();

test("card with no stand token (the printed stand): the button is enabled and the tap stamps", { skip: CHROME ? false : "no chrome binary" }, async () => {
  const { srv, port } = await serve(buildPage());
  try {
    const dom = await run(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--virtual-time-budget=9000", "--dump-dom",
      `http://127.0.0.1:${port}/?c=01000000000`]);
    const title = (dom.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    assert.ok(title.startsWith("SELFTEST|"), "page did not finish rendering: " + title.slice(0, 120));
    const fails = title.split("|").filter(x => x.startsWith("FAIL"));
    assert.deepEqual(fails, [], "failed checks: " + fails.join(", "));
    assert.equal(title.split("|").filter(x => x.startsWith("PASS")).length, 12);
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

test("a card written a second ago: the first tap gets no-customer and the card retries once, then stamps", { skip: CHROME ? false : "no chrome binary" }, async () => {
  const html = buildPage(false).replace("</body>", `<script>
  (function(){
    var b=document.getElementById("stp"),R=[];
    function chk(n,c,v){R.push((c?"PASS":"FAIL")+" "+n+(v!==undefined?"="+v:""))}
    setTimeout(function(){
      b.click();
      setTimeout(function(){
        chk("twoRequests",window.__FETCHES.length===2,window.__FETCHES.length);
        chk("counter",document.getElementById("pn").textContent==="3 من 6",document.getElementById("pn").textContent);
        chk("done",b.textContent.indexOf("تم الختم")>=0,b.textContent);
        document.title="SELFTEST|"+R.join("|");
      },2200);
    },1700);
  })();
  </script></body>`);
  const { srv, port } = await serve(html);
  try {
    const dom = await run(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--virtual-time-budget=9000", "--dump-dom",
      `http://127.0.0.1:${port}/?c=01000000000&t=slow`]);
    const title = (dom.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    assert.ok(title.startsWith("SELFTEST|"), "page did not finish rendering: " + title.slice(0, 120));
    const fails = title.split("|").filter(x => x.startsWith("FAIL"));
    assert.deepEqual(fails, [], "failed checks: " + fails.join(", "));
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

test("a stale stand token: the card drops it and stamps again without one", { skip: CHROME ? false : "no chrome binary" }, async () => {
  const html = buildPage(false).replace("</body>", `<script>
  (function(){
    var b=document.getElementById("stp"),R=[];
    function chk(n,c,v){R.push((c?"PASS":"FAIL")+" "+n+(v!==undefined?"="+v:""))}
    setTimeout(function(){
      chk("enabled",b.disabled===false);
      b.click();
      setTimeout(function(){
        chk("twoRequests",window.__FETCHES.length===2,window.__FETCHES.length);
        chk("counter",document.getElementById("pn").textContent==="3 من 6",document.getElementById("pn").textContent);
        chk("done",b.textContent.indexOf("تم الختم")>=0,b.textContent);
        chk("tokenGone",location.search.indexOf("t=")<0,location.search);
        chk("noOldCodeMessage",document.getElementById("stm").textContent==="",document.getElementById("stm").textContent);
        document.title="SELFTEST|"+R.join("|");
      },900);
    },1700);
  })();
  </script></body>`);
  const { srv, port } = await serve(html);
  try {
    const dom = await run(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--virtual-time-budget=9000", "--dump-dom",
      `http://127.0.0.1:${port}/?c=01000000000&t=stale`]);
    const title = (dom.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    assert.ok(title.startsWith("SELFTEST|"), "page did not finish rendering: " + title.slice(0, 120));
    const fails = title.split("|").filter(x => x.startsWith("FAIL"));
    assert.deepEqual(fails, [], "failed checks: " + fails.join(", "));
    assert.equal(title.split("|").filter(x => x.startsWith("PASS")).length, 6);
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

test("card with a stand token: tap sends the stamp and the button locks to تم الختم", { skip: CHROME ? false : "no chrome binary" }, async () => {
  const html = buildPage(false).replace("</body>", `<script>
  (function(){
    var b=document.getElementById("stp"),R=[];
    function chk(n,c,v){R.push((c?"PASS":"FAIL")+" "+n+(v!==undefined?"="+v:""))}
    setTimeout(function(){
      chk("enabled",b.disabled===false);
      chk("pulse",b.classList.contains("pulse"));
      b.click();
      chk("requestOnTap",window.__FETCHES.length===1,window.__FETCHES.length);
      setTimeout(function(){
        chk("counter","document"&&document.getElementById("pn").textContent==="3 من 6",document.getElementById("pn").textContent);
        chk("bar",document.getElementById("fill").style.width==="50%",document.getElementById("fill").style.width);
        chk("done",b.textContent.indexOf("تم الختم")>=0&&b.classList.contains("done"),b.textContent);
        chk("locked",b.disabled===true);
        chk("tokenGone",location.search.indexOf("t=")<0,location.search);
        document.title="SELFTEST|"+R.join("|");
      },900);
    },1700);
  })();
  </script></body>`);
  const { srv, port } = await serve(html);
  try {
    const dom = await run(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", "--virtual-time-budget=9000", "--dump-dom",
      `http://127.0.0.1:${port}/?c=01000000000&t=stand-abc`]);
    const title = (dom.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    assert.ok(title.startsWith("SELFTEST|"), "page did not finish rendering: " + title.slice(0, 120));
    const fails = title.split("|").filter(x => x.startsWith("FAIL"));
    assert.deepEqual(fails, [], "failed checks: " + fails.join(", "));
    assert.equal(title.split("|").filter(x => x.startsWith("PASS")).length, 8);
  } finally { srv.closeAllConnections?.(); srv.close(); }
});
