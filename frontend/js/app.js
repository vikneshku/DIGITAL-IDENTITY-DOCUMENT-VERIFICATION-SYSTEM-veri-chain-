/* App shell: router, header, auth flows, polling */
(function () {
  const { $, esc, short, shortDid } = VC, S = VC.S;
  VC.views = {}; VC.listeners = new Set(); VC.cleanup = [];
  const TABS = {
    overview: ["Overview", "home"], did: ["Digital ID (DID)", "user"], wallet: ["Credential Wallet", "wallet"], issuer: ["Issuer Console", "stamp"],
    verify: ["Document Verify", "doc"], bio: ["Biometrics", "fp"], ledger: ["Audit Ledger", "book"], zkp: ["Zero-Knowledge Proofs", "zk"], admin: ["Administration", "gear"],
  };
  const ROLE_TABS = {
    guest: ["overview", "verify", "ledger"], holder: ["overview", "did", "wallet", "verify", "bio", "ledger", "zkp"],
    issuer: ["overview", "did", "issuer", "verify", "bio", "ledger"], admin: ["overview", "admin", "verify", "ledger"],
  };
  VC.role = () => S.user?.role || "guest";

  VC.go = (r) => { if (location.pathname !== "/") history.pushState({}, "", "/#" + r); location.hash = r; route(); };
  addEventListener("hashchange", route);
  addEventListener("popstate", route);

  function renderTabs(cur) {
    const list = ROLE_TABS[VC.role()];
    $("#tabs").innerHTML = list.map((k) => `<button class="tab ${k === cur ? "on" : ""}" role="tab" data-r="${k}">${VC.icon(TABS[k][1])}${TABS[k][0]}</button>`).join("");
    $("#tabs").onclick = (e) => { const b = e.target.closest(".tab"); if (b) VC.go(b.dataset.r); };
  }

  async function route() {
    VC.cleanup.forEach((f) => { try { f(); } catch { } }); VC.cleanup = []; VC.listeners.clear();
    const path = location.pathname;
    const view = $("#view");
    window.scrollTo({ top: 0 });
    if (path.startsWith("/verify/")) { renderTabs(""); return VC.views.publicVerify(view, path.split("/")[2]); }
    if (path.startsWith("/present/")) { renderTabs(""); return VC.views.presentation(view, path.split("/")[2]); }
    let r = location.hash.slice(1) || "overview";
    if (!ROLE_TABS[VC.role()].includes(r)) r = "overview";
    renderTabs(r);
    view.innerHTML = "";
    try { await VC.views[r](view); } catch (e) { view.innerHTML = `<div class="card"><div class="empty"><b>Something went wrong</b>${esc(e.message)}</div></div>`; console.error(e); }
  }

  function renderUser() {
    const u = S.user, c = $("#userchip");
    if (!u) { c.innerHTML = `<div class="avatar">?</div><div><b>Guest</b><small>Sign in or create a wallet</small></div>`; c.onclick = () => VC.authModal(); return; }
    c.innerHTML = `<div class="avatar">${esc(u.name[0].toUpperCase())}</div><div><b>${esc(u.name)}</b><small class="mono">${u.did ? esc(shortDid(u.did)) : u.role}</small></div><span class="muted">▾</span>`;
    c.onclick = () => {
      const m = VC.modal(`<h3>${VC.icon("user")} ${esc(u.name)}</h3><div class="kv"><span>Email</span><span>${esc(u.email)}</span></div><div class="kv"><span>Role</span><span>${u.role}</span></div>
        ${u.did ? `<div class="kv"><span>DID</span><span class="hash">${esc(u.did)}</span></div>` : ""}
        <div class="row mt16 wrap">${u.did ? `<button class="btn" id="bk">${VC.icon("dl")} Back up wallet</button>` : ""}<button class="btn danger" id="so">Sign out</button></div>
        ${u.did ? `<p class="sticky-tip">Your private key is stored only in this browser. Back it up: if you lose it, nobody (including us) can recover it.</p>` : ""}`);
      m.querySelector("#so")?.addEventListener("click", () => { VC.logout(); m.close(); });
      m.querySelector("#bk")?.addEventListener("click", () => VC.wallet.has(u.email) ? VC.wallet.backup(u.email) : VC.toast("No wallet key on this device.", "bad"));
    };
  }
  c_kb();
  function c_kb() { document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.id === "userchip") e.target.click(); }); }

  VC.logout = () => { S.token = null; S.user = null; S.seed = null; sessionStorage.removeItem("vc.token"); renderUser(); VC.go("overview"); };
  VC.setSession = (token, user) => { S.token = token; S.user = user; sessionStorage.setItem("vc.token", token); renderUser(); };

  /* ---------- auth modal ---------- */
  VC.authModal = function (mode = "in") {
    const m = VC.modal(`<div class="row" style="margin-bottom:12px"><h3 style="margin:0">${VC.icon("shield")} VeriChain wallet</h3><div class="seg right" id="am"><button data-m="in">Sign in</button><button data-m="up">Create wallet</button></div></div><div id="af"></div>`);
    const body = m.querySelector("#af");
    const draw = (md) => {
      m.querySelectorAll("#am button").forEach((b) => b.classList.toggle("on", b.dataset.m === md));
      if (md === "in") {
        body.innerHTML = `<label class="f">Email</label><input id="e" type="email" autocomplete="username"><label class="f">Password</label><input id="p" type="password" autocomplete="current-password">
          <div id="er" class="bad small mt8"></div><button class="btn pri block mt16" id="go">${VC.icon("lock")} Sign in</button>
          <p class="sticky-tip">The same password unlocks the wallet key stored on this device. No key on this device? You can import your backup after signing in.</p>`;
        body.querySelector("#go").onclick = async () => {
          const e = body.querySelector("#e").value, p = body.querySelector("#p").value, er = body.querySelector("#er"); er.textContent = "";
          try {
            const r = await VC.api("/auth/login", { body: { email: e, password: p } }); VC.setSession(r.token, r.user);
            if (r.user.did) {
              if (VC.wallet.has(r.user.email)) { try { await VC.wallet.unlock(r.user.email, p); } catch { VC.toast("Wallet password differs from the account password. You will be asked to unlock when signing.", "bad"); } }
              else VC.toast("This device has no wallet key. Import your backup from the profile menu to sign transactions.", "bad");
            }
            m.close(); VC.toast(`Welcome back, ${esc(r.user.name)}`, "ok"); VC.fx.confetti(innerWidth / 2, innerHeight / 3, 40); VC.go("overview");
          } catch (x) { er.textContent = x.message; VC.fx.shake(m.firstChild); }
        };
        body.querySelector("#p").onkeydown = (ev) => ev.key === "Enter" && body.querySelector("#go").click();
      } else {
        body.innerHTML = `<div class="seg" id="rl" style="width:100%"><button class="on" data-r="holder" style="flex:1">Individual (holder)</button><button data-r="issuer" style="flex:1">Institution (issuer)</button></div>
          <label class="f">Full name</label><input id="n"><label class="f">Email</label><input id="e" type="email"><label class="f">Password (min 8 characters)</label><input id="p" type="password" autocomplete="new-password">
          <div id="org" hidden><label class="f">Institution name</label><input id="on"><label class="f">Registration reference</label><input id="rr" placeholder="e.g. accreditation or registry number"></div>
          <div id="er" class="bad small mt8"></div><button class="btn pri block mt16" id="go">${VC.icon("key")} Generate keys &amp; register DID</button>
          <p class="sticky-tip">Your key pair is generated in this browser. Only the public key and a signed DID registration are sent to the ledger.</p>`;
        let role = "holder";
        body.querySelector("#rl").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; role = b.dataset.r; body.querySelectorAll("#rl button").forEach((x) => x.classList.toggle("on", x === b)); body.querySelector("#org").hidden = role !== "issuer"; };
        body.querySelector("#go").onclick = async (ev) => {
          const er = body.querySelector("#er"), v = (id) => body.querySelector(id).value.trim(); er.textContent = "";
          const btn = ev.currentTarget; btn.disabled = true;
          try {
            if (v("#p").length < 8) throw new Error("Password must be at least 8 characters.");
            const w = await VC.wallet.create(v("#e").toLowerCase(), body.querySelector("#p").value);
            const tx = { type: "REGISTER_DID", payload: { did: w.did, pub: w.pub }, signer: w.did, ts: Math.floor(Date.now() / 1000) }; VC.wallet.signTx(tx);
            const r = await VC.api("/auth/register", { body: { email: v("#e"), password: body.querySelector("#p").value, name: v("#n"), role, did: w.did, tx, orgName: v("#on"), registrationRef: v("#rr") } });
            VC.setSession(r.token, r.user); m.close(); VC.fx.confetti(innerWidth / 2, innerHeight / 3, 120); VC.fx.ring(innerWidth / 2, innerHeight / 3);
            VC.modal(`<div class="center"><div class="ok">${VC.check()}</div><h3 style="justify-content:center;margin-top:10px">Your DID is live on the ledger</h3><p class="hash mt8">${esc(w.did)}</p><p class="muted small mt8">Sealed in block #${r.block}. Download a backup of your encrypted wallet now. It is the only copy of your private key.</p>
              <div class="row mt16"><button class="btn pri" id="bkp">${VC.icon("dl")} Download wallet backup</button><button class="btn" id="dn">Continue</button></div></div>`).querySelectorAll("button").forEach((b) => (b.onclick = () => { if (b.id === "bkp") VC.wallet.backup(r.user.email); else { b.closest(".modal").remove(); VC.go("overview"); } }));
          } catch (x) { er.textContent = x.message; VC.fx.shake(m.firstChild); btn.disabled = false; }
        };
      }
    };
    m.querySelector("#am").onclick = (e) => { const b = e.target.closest("button"); if (b) draw(b.dataset.m); };
    draw(mode);
  };

  /* ---------- polling ---------- */
  async function poll() {
    try {
      const prev = S.stats; S.stats = await VC.api("/stats");
      const s = S.stats;
      $("#net").innerHTML = `Network: Permissioned PoA Ledger • <span class="${s.healthy ? "" : "bad"}">${s.healthy ? "Blocks Syncing" : "Integrity failure"}</span><br><b class="${s.healthy ? "" : "bad"}">${s.healthy ? "✔" : "✖"} Verified Nodes: ${s.validators}/${s.validators}</b> • Height #${s.height}`;
      VC.listeners.forEach((f) => f(s, prev));
    } catch { $("#net").innerHTML = `<span class="bad">Ledger unreachable</span>`; }
  }

  VC.boot = async function () {
    VC.initBg();
    S.meta = await VC.api("/meta").catch(() => null);
    if (S.token) { try { S.user = await VC.api("/me"); } catch { S.token = null; sessionStorage.removeItem("vc.token"); } }
    renderUser(); await poll(); route(); setInterval(poll, 3500);
  };
})();
