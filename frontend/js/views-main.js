/* Overview, Digital ID, Credential Wallet */
(function () {
  const { $, esc, short, shortDid, fmtT, ago, S } = VC, V = VC.views;
  const STATUS = { valid: ["Cryptographically Sealed", "ok"], revoked: ["Revoked by issuer", "bad"], expired: ["Expired", "warn"], unknown: ["Not on ledger", "bad"], unavailable: ["Ledger unavailable", "bad"] };
  const TYPE_ICO = { education: ["#3b82f6", "doc"], employment: ["#10b981", "stamp"], license: ["#f59e0b", "stamp"], national_id: ["#2563eb", "user"], passport: ["#7c5cf0", "doc"], driving_license: ["#ef4444", "user"] };
  VC.credIcon = (t) => { const [c, i] = TYPE_ICO[t] || ["#2fd8e6", "doc"]; return `<div class="ico" style="background:linear-gradient(135deg,${c}55,${c}22);border:1px solid ${c}88">${VC.icon(i).replace("<svg", `<svg width="18" height="18" style="stroke:${c};fill:none;stroke-width:1.8"`)}</div>`; };
  VC.statusBadge = (s) => { const [t, k] = STATUS[s] || [s, "cy"]; return `<span class="badge ${k}">${t}</span>`; };
  VC.identicon = (seed, size = 96) => {
    let h = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7), cells = "";
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) { h = (h * 1103515245 + 12345) >>> 0; if (h & 0x10000) { const s = size / 5; [x, 4 - x].forEach((xx, i) => { if (!i || x !== 2) cells += `<rect x="${xx * s}" y="${y * s}" width="${s - 2}" height="${s - 2}" rx="4" fill="hsl(${(h >> 8) % 60 + 180},90%,62%)"/>`; }); } }
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="filter:drop-shadow(0 0 8px rgba(47,216,230,.5))">${cells}</svg>`;
  };

  V.overview = async function (view) {
    const u = S.user, role = VC.role(), s = S.stats;
    let creds = [], bios = [], issuerCreds = [], latest = null, audit = null;
    const jobs = [VC.api("/ledger/audit").then((a) => (audit = a)).catch(() => {})];
    if (role === "holder") jobs.push(VC.api("/me/credentials").then((c) => (creds = c)), VC.api("/me/biometrics").then((b) => (bios = b)));
    if (role === "issuer") jobs.push(VC.api("/issuer/credentials").then((c) => (issuerCreds = c)).catch(() => {}), VC.api("/me/biometrics").then((b) => (bios = b)));
    await Promise.all(jobs);
    const mine = role === "holder" ? creds : issuerCreds; latest = mine[0];
    let claims = {}; creds.forEach((c) => c.claims.forEach((k) => { if (!(k.key in claims)) claims[k.key] = k.value; }));
    const localBio = u && JSON.parse(localStorage.getItem("vc.bio." + u.email) || "null");
    const bioAnch = bios.filter((b) => b.method === "face").at(-1), devAnch = bios.filter((b) => b.method === "webauthn").at(-1);
    const lastBlock = s.latest[0];

    const left = u?.did ? `
      <div class="card"><h3>Decentralized ID (DID) Profile</h3>
        <div class="row" style="align-items:flex-start;gap:16px"><div class="face" style="flex:none;width:112px;display:grid;place-items:center">${VC.identicon(u.did, 84)}<div class="brk" style="width:100%;height:100%;left:50%;top:50%;transform:translate(-50%,-50%)"><i style="width:14px;height:14px"></i><i style="width:14px;height:14px"></i><i style="width:14px;height:14px"></i><i style="width:14px;height:14px"></i></div></div>
        <div style="min-width:0"><div class="muted small">Biometric Status:</div><div class="mono" style="font-weight:700;margin:3px 0 8px;word-break:break-all">${esc(shortDid(u.did))} • <span class="ok">Registered ✓</span></div>
          <div class="kv"><span class="ic">${VC.icon("fp")}Device biometric</span><span class="${devAnch ? "ok" : "muted"}">${devAnch ? "Anchored 🔒" : "Not enrolled"}</span></div>
          <div class="kv"><span class="ic">${VC.icon("scan")}Face geometry</span><span class="${bioAnch ? "ok" : "muted"}">${bioAnch ? (localBio?.lastMatch ? "Verified " + localBio.lastMatch + "%" : "Anchored") : "Not enrolled"}</span></div>
          <div class="kv"><span class="ic">${VC.icon("link")}DID proof</span><span class="mono ok">${short(u.pub, 6, 4)}</span></div></div></div>
        <div class="sec">Verified Personal Claims:</div>
        ${["holderName:Name:user", "dob:Date of birth:doc", "nationalId:National ID No.:doc", "passportNumber:Passport No.:doc"].map((x) => { const [k, l, i] = x.split(":"); return `<div class="kv"><span class="ic">${VC.icon(i)}${l}:</span><span class="${claims[k] ? "" : "muted"}">${claims[k] ? esc(claims[k]) : "Not issued yet"}</span></div>`; }).join("")}
        <div class="kv"><span class="ic">${VC.icon("check")}Verified badges</span><span class="ok">${creds.filter((c) => c.status === "valid").length} valid credential(s)</span></div>
      </div>` : `<div class="card"><h3>Decentralized ID (DID) Profile</h3><div class="empty"><b>Own your identity</b>Create a wallet to generate a DID in your browser. Your keys never leave your device.<br><button class="btn pri mt16" onclick="VC.authModal('up')">${VC.icon("key")} Create wallet</button></div></div>`;

    const wallet = `<div class="card"><h3>Cryptographic Credentials Wallet</h3>
      ${role === "holder" ? (creds.length ? creds.slice(0, 4).map((c) => `<div class="item" onclick="VC.go('wallet')">${VC.credIcon(c.credType)}<div><b>${esc(c.title)}</b><small>Status: ${(STATUS[c.status] || [c.status])[0]} • Block #${c.height}</small></div><span class="chev">›</span></div>`).join("") : `<div class="empty"><b>No credentials yet</b>Share your email (${esc(u.email)}) with an institution so they can issue one to your DID.</div>`)
        : role === "issuer" ? (mine.length ? mine.slice(0, 4).map((c) => `<div class="item" onclick="VC.go('issuer')">${VC.credIcon(c.credType)}<div><b>${esc(c.title)}</b><small>Issued by you • ${(STATUS[c.status] || [c.status])[0]}</small></div><span class="chev">›</span></div>`).join("") : `<div class="empty"><b>Nothing issued yet</b>Open the Issuer Console to seal your first credential.</div>`)
          : `<div class="empty"><b>Sign in to see your wallet</b>Holders keep credentials here; verifiers never need an account.</div>`}
    </div>`;

    const center = `<div class="card engine"><div class="banner">LIVE CRYPTOGRAPHIC VERIFICATION &amp; SMART CONTRACT ENGINE</div>
      <div class="stage"><canvas id="globe"></canvas><div class="brk"><i></i><i></i><i></i><i></i></div></div>
      <div class="livebox ${audit?.ok === false ? "bad" : ""}" id="live"></div>
      <div style="padding:0 18px"><div class="sec" style="margin-top:4px">Live Smart Contract Ledger:</div><div id="chainlist"></div>
      <div class="sec">Continuous Cryptographic Verification Stream</div><canvas id="wave"></canvas></div></div>`;

    const sec = audit?.ok ? 100 : Math.max(0, Math.round(100 * (1 - (audit?.errors?.length || 1) / Math.max(1, audit?.checks || 1))));
    const right = `<div><div class="card"><h3>Document Verification Engine &amp; Authenticator</h3>
      ${latest ? `<div class="row" style="align-items:flex-start;gap:14px"><div class="docthumb"><div style="height:7px;width:70%;background:#3d5cc0;border-radius:3px"></div><div style="margin-top:10px;display:grid;place-items:center">${VC.icon("fp").replace("<svg", '<svg width="46" height="46" style="stroke:#7fa4ff;fill:none;stroke-width:1.2"')}</div><div style="margin-top:8px;height:5px;background:#2a3c78;border-radius:3px"></div><div style="margin-top:5px;height:5px;width:60%;background:#2a3c78;border-radius:3px"></div></div>
        <div style="min-width:0"><div class="muted small">Target Document:</div><b>${esc(latest.title)}</b>
        <div class="kv" style="padding:4px 0"><span class="ic ok">${VC.icon("check")}Issuer authorization</span></div><div class="kv" style="padding:4px 0"><span class="ic ok">${VC.icon("check")}On-chain hash record</span></div><div class="kv" style="padding:4px 0"><span class="ic ok">${VC.icon("check")}Merkle claims root</span></div>
        <div class="kv" style="padding:4px 0"><span class="ic">${VC.icon("link")}SHA-256</span><span class="mono cy">${short(latest.docHash, 6, 5)}</span></div></div></div>
        <div class="alertbar ${latest.status === "valid" ? "ok" : "bad"}">${latest.status === "valid" ? "DOCUMENT AUTHENTIC • NO TAMPERING DETECTED ✓" : "CREDENTIAL " + latest.status.toUpperCase()}</div>
        <div class="sec" style="margin-top:6px">Validation Metrics:</div>
        <div class="metric"><span>Ledger hash record:</span><span class="ok">${latest.status === "unknown" ? "0%" : "100%"}</span></div><div class="metric"><span>Signature cryptography:</span><span>Ed25519 verified</span></div><div class="metric"><span>Timestamp proof:</span><span>Anchored on Block #${latest.height}</span></div>`
        : `<div class="empty"><b>No document to authenticate</b>Once a credential is issued here, its hash, issuer signature and block anchor are checked live.</div>
        <div class="metric"><span>Recorded credentials:</span><span>${s.credentials}</span></div><div class="metric"><span>Signature scheme:</span><span>Ed25519</span></div>`}
      </div>
      <div class="card" style="margin-top:16px"><h3>Security &amp; Trust Metrics</h3>
        <div class="row" style="align-items:center"><div class="ring" id="ring" style="flex:none"><div class="c">${sec}%<small>Secure<br>Cryptographic<br>Proof</small></div></div>
        <div style="flex:1.2"><b>Consensus Status:</b><div class="muted small">${s.validators}/${s.validators} validator signatures on every block (quorum ${s.quorum})</div><div style="margin-top:8px"><b>Zero-Knowledge (ZK) Privacy:</b></div><div class="muted small">Enabled • Only hashes &amp; Merkle roots are on-chain; personal data stays off-chain</div></div></div>
        <hr style="border:0;border-top:1px solid var(--line);margin:14px 0">
        <button class="btn pri block" id="cta">${VC.icon("lock")} ${role === "issuer" ? "ISSUE VERIFIABLE CREDENTIAL" : role === "holder" ? "CREATE ZK PROOF / AUDIT PROOF" : "DOWNLOAD LEDGER AUDIT PROOF"}</button></div></div>`;

    view.innerHTML = `<div class="grid g3">${role === "admin" ? `<div>${wallet}</div>` : `<div class="grid" style="align-content:start">${left}${wallet}</div>`}${center}${right}</div>
      <div class="grid g3 mt16" style="grid-template-columns:repeat(4,1fr)">${[["Blocks", s.height + 1], ["Registered DIDs", s.dids], ["Credentials sealed", s.credentials], ["Verifications run", s.verificationTotal]].map(([l, v]) => `<div class="card center"><div style="font-size:30px;font-weight:800" data-n="${v}">0</div><div class="muted small">${l}</div></div>`).join("")}</div>`;
    view.querySelectorAll("[data-n]").forEach((e) => VC.countUp(e, +e.dataset.n));
    VC.charts.ring($("#ring"), sec);
    $("#cta").onclick = (e) => { VC.fx.at(e.currentTarget, "confetti"); if (role === "issuer") VC.go("issuer"); else if (role === "holder") VC.go("zkp"); else VC.download("/export/audit-report.pdf", "verichain-audit-report.pdf").then(() => VC.toast("Audit proof downloaded", "ok")); };
    const globe = VC.Globe($("#globe"), s.validators), wave = VC.Wave($("#wave")); VC.cleanup.push(globe.stop, wave.stop);
    const draw = (st) => {
      const b = st.latest[0];
      $("#live").innerHTML = `<span class="dot ${st.healthy ? "" : "bad"}"></span><div><b>Live Verification Status</b><div class="muted small">${st.healthy ? `Ledger integrity verified • ${st.height + 1} blocks • ${st.validators}/${st.validators} validators signed block #${b.height} • ${latest ? "Credential “" + esc(latest.title) + "”: " + latest.status : "no credentials yet"}` : "Integrity check failed: ledger halted"}</div></div>`;
      $("#chainlist").innerHTML = st.latest.slice(0, 4).map((x, i) => `<div class="chain-li ${x._new ? "new" : ""}" onclick="VC.go('ledger')"><i></i><div><b>Block #${x.height}</b> • ${esc(x.txs[0]?.summary || "")} • Merkle <span class="mono cy">${short(x.merkle, 6, 4)}</span> • ${x.sigs} sigs</div></div>`).join("");
    };
    draw(s);
    VC.listeners.add((st, prev) => { if (!prev || st.height !== prev.height) { st.latest[0]._new = true; globe.pulse(); wave.bump(); draw(st); VC.toast(`New block #${st.height} sealed`, "ok"); } });
  };

  V.did = async function (view) {
    const u = S.user, doc = await VC.api("/did/" + u.did), pub = u.pub;
    const bios = await VC.api("/me/biometrics");
    view.innerHTML = `<div class="grid g12"><div class="card"><h3>${VC.icon("user")} Self-sovereign identity</h3>
      <div class="center" style="padding:10px 0 4px">${VC.identicon(u.did, 128)}</div>
      <div class="kv"><span>Holder</span><span>${esc(u.name)}</span></div><div class="kv"><span>Role</span><span>${u.role}</span></div>
      <div class="kv"><span>Registered</span><span>Block #${doc.ledger.registeredAtBlock} • ${fmtT(doc.ledger.registeredAt)}</span></div>
      <div class="kv"><span>Biometric anchors</span><span>${bios.length}</span></div>
      <div class="kv"><span>Wallet key on this device</span><span class="${VC.wallet.has(u.email) ? "ok" : "bad"}">${VC.wallet.has(u.email) ? "Present (encrypted)" : "Missing"}</span></div>
      <div class="row mt16 wrap"><button class="btn" id="bk">${VC.icon("dl")} Back up wallet</button><button class="btn" id="im">${VC.icon("up")} Import wallet</button><button class="btn" id="cp">${VC.icon("link")} Copy DID</button></div>
      <p class="sticky-tip">Private keys are generated and used only inside your browser (Ed25519). The server stores your public key and the signed registration on the ledger.</p></div>
      <div class="grid" style="align-content:start"><div class="card"><h3>W3C DID document <span class="sub">resolved from the ledger</span></h3><div class="hash" style="margin-bottom:10px">${esc(u.did)}</div><pre class="json">${esc(JSON.stringify(doc, null, 2))}</pre></div>
      <div class="card"><h3>${VC.icon("key")} Prove you control this DID</h3><p class="muted small">Signs a fresh challenge with your private key and checks it against the public key on the ledger.</p><div class="row mt8"><button class="btn pri" id="pf">Run key-control proof</button></div><div id="pfo" class="mt8"></div></div></div></div>`;
    $("#cp").onclick = () => { navigator.clipboard?.writeText(u.did); VC.toast("DID copied", "ok"); };
    $("#bk").onclick = () => (VC.wallet.has(u.email) ? VC.wallet.backup(u.email) : VC.toast("No wallet key on this device.", "bad"));
    $("#im").onclick = () => { const f = document.createElement("input"); f.type = "file"; f.accept = ".json"; f.onchange = async () => { const pw = prompt("Wallet password for this backup:"); if (!pw) return; try { const w = await VC.wallet.importBackup(u.email, pw, await f.files[0].text()); if (w.did !== u.did) { localStorage.removeItem("vc.wallet." + u.email); throw new Error("That backup belongs to a different DID."); } VC.toast("Wallet imported", "ok"); V.did(view); } catch (e) { VC.toast(esc(e.message), "bad"); } }; f.click(); };
    $("#pf").onclick = async (e) => {
      try { await VC.wallet.ensure(); const ch = "challenge:" + crypto.getRandomValues(new Uint32Array(2)).join("-"), sig = VC.wallet.sign(ch), ok = VCrypto.verify(pub, ch, sig), zk = VCrypto.schnorrProve(S.seed, ch);
        $("#pfo").innerHTML = `<div class="res ${ok ? "ok" : "bad"}" style="margin-top:8px"><div class="${ok ? "ok" : "bad"}">${ok ? VC.check() : VC.cross()}</div><div style="min-width:0"><b>${ok ? "Key control proven" : "Signature invalid"}</b><div class="small muted">Challenge <span class="mono">${esc(ch)}</span></div><div class="small muted">Schnorr commitment R <span class="mono cy">${short(zk.R, 10, 6)}</span> • response s <span class="mono cy">${short(zk.s, 10, 6)}</span></div></div></div>`;
        VC.fx.at(e.currentTarget, "ring"); } catch (x) { VC.toast(esc(x.message), "bad"); }
    };
  };

  V.wallet = async function (view) {
    const creds = await VC.api("/me/credentials"); let sel = creds[0]?.id;
    const draw = () => {
      const c = creds.find((x) => x.id === sel);
      view.innerHTML = `<div class="grid g12"><div class="card"><h3>${VC.icon("wallet")} My credentials <span class="sub">${creds.length}</span></h3>
        ${creds.length ? creds.map((x) => `<div class="item ${x.id === sel ? "sel" : ""}" data-id="${x.id}" style="${x.id === sel ? "border-color:var(--cy)" : ""}">${VC.credIcon(x.credType)}<div><b>${esc(x.title)}</b><small>${esc(x.issuerName)} • ${fmtT(x.issuedAt)}</small></div><span class="right">${VC.statusBadge(x.status)}</span></div>`).join("")
          : `<div class="empty"><b>Your wallet is empty</b>Give your email <span class="mono">${esc(S.user.email)}</span> or DID to an approved institution. Credentials appear here after they seal them on the ledger.</div>`}
        ${creds.length ? `<div class="row mt16"><button class="btn" id="ex">${VC.icon("dl")} Export list (CSV)</button></div>` : ""}</div>
        <div class="card">${c ? `<h3>${esc(c.title)} <span class="sub">${VC.statusBadge(c.status)}</span></h3>
          <div class="row" style="align-items:flex-start;gap:20px"><div><img class="cred-qr" alt="Verification QR" src="/api/credentials/${c.id}/qr.png"><div class="small muted center mt8">Scan to verify</div></div>
          <div style="min-width:0"><div class="kv"><span>Issuer</span><span>${esc(c.issuerName)}</span></div><div class="kv"><span>Type</span><span>${esc(c.credTypeLabel)}</span></div><div class="kv"><span>Block</span><span>#${c.height}</span></div>
          <div class="kv"><span>Issued</span><span>${fmtT(c.issuedAt)}</span></div><div class="kv"><span>SHA-256</span><span class="hash">${short(c.docHash, 12, 8)}</span></div><div class="kv"><span>Credential ID</span><span class="hash">${short(c.id, 10, 6)}</span></div></div></div>
          <div class="sec">Claims (visible only to you)</div><table><tbody>${c.claims.map((k) => `<tr><td class="muted">${esc(k.key)}</td><td>${esc(String(k.value))}</td></tr>`).join("")}</tbody></table>
          <div class="row mt16 wrap"><button class="btn pri" id="dl">${VC.icon("dl")} Certificate PDF</button><button class="btn" id="vc">${VC.icon("doc")} W3C VC (JSON)</button><button class="btn" id="lk">${VC.icon("link")} Copy verify link</button><button class="btn" id="zk">${VC.icon("zk")} Share with ZK proof</button></div>` : `<div class="empty"><b>Select a credential</b>Details, QR code and sharing options appear here.</div>`}</div></div>`;
      view.querySelectorAll(".item[data-id]").forEach((e) => (e.onclick = () => { sel = e.dataset.id; draw(); }));
      if (!c) return;
      $("#dl").onclick = (e) => VC.download(`/credentials/${c.id}/file`, c.fileName || "credential.pdf").then(() => VC.fx.at(e.target.closest(".btn"), "sparks"));
      $("#vc").onclick = () => VC.download(`/credentials/${c.id}/vc`, "credential.vc.json");
      $("#lk").onclick = () => { navigator.clipboard?.writeText(c.verifyUrl); VC.toast("Verification link copied", "ok"); };
      $("#zk").onclick = () => { sessionStorage.setItem("vc.zk.sel", c.id); VC.go("zkp"); };
      $("#ex")?.addEventListener("click", () => VC.download("/export/credentials.csv", "credentials.csv"));
    };
    draw();
    $("#ex") && ($("#ex").onclick = () => VC.download("/export/credentials.csv", "credentials.csv"));
  };
})();
