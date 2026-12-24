/* Issuer console, Document verify (+OCR, QR scan), public verification page, presentation page, admin */
(function () {
  const { $, esc, short, shortDid, fmtT, S } = VC, V = VC.views;
  const RES = {
    MATCH: ["ok", "Document matches the issuer's blockchain record", "The file's SHA-256 equals the fingerprint sealed by an authorized issuer, and the credential is not revoked."],
    MISMATCH: ["bad", "Document does not match the recorded file", "The credential exists, but this file's fingerprint differs. The file was modified, re-saved, or is a different document."],
    REVOKED: ["bad", "Credential revoked", "The issuer revoked this credential. Even a matching file must not be accepted."],
    EXPIRED: ["warn", "Credential expired", "The record is genuine but past its validity date."],
    UNKNOWN: ["bad", "Credential not found", "No credential with this ID exists on the ledger."],
    NOT_RECORDED: ["warn", "No ledger record for this file", "No issued credential has this file's fingerprint. It is unknown to this ledger or has been altered."],
    UNAVAILABLE: ["bad", "Verification unavailable", "The ledger failed its integrity check, so results cannot be trusted right now."],
  };
  VC.renderResult = (r, host) => {
    const [k, t, d] = RES[r.result] || ["warn", r.result, ""], rec = r.record;
    host.innerHTML = `<div class="res ${k}"><div class="${k}">${k === "ok" ? VC.check() : VC.cross()}</div><div style="min-width:0"><div style="font-size:18px;font-weight:800">${t}</div><div class="muted small" style="margin-top:3px">${d}</div></div></div>
      <div class="card" style="margin-top:12px;background:rgba(8,14,36,.5)"><div class="kv"><span>Uploaded file SHA-256</span><span class="hash">${r.computedHash}</span></div>
      <div class="kv"><span>Ledger fingerprint</span><span class="hash ${r.hashMatches ? "ok" : ""}">${r.recordedHash || "—"}</span></div>
      ${rec && rec.issuerName ? `<div class="kv"><span>Issuer</span><span>${esc(rec.issuerName)} ${rec.issuerActive ? '<span class="badge ok">authorized</span>' : '<span class="badge bad">deactivated</span>'}</span></div><div class="kv"><span>Credential type</span><span>${esc(rec.credTypeLabel)}</span></div><div class="kv"><span>Issued</span><span>${fmtT(rec.issuedAt)} • block #${rec.block}</span></div><div class="kv"><span>Transaction</span><span class="hash">${short(rec.txId, 14, 8)}</span></div>${rec.revoked ? `<div class="kv"><span>Revoked</span><span class="bad">${fmtT(rec.revokedAt)} (${esc(rec.reasonCode)})</span></div>` : ""}` : ""}
      <p class="sticky-tip">A matching hash proves the file is the one the issuer recorded. It does not prove that every statement inside it is true; the issuer is responsible for its own identity checks.</p></div>`;
    const el = host.querySelector(".res");
    if (k === "ok") { VC.fx.at(el, "confetti"); VC.fx.at(el, "ring"); } else VC.fx.shake(el);
  };
  const scramble = (el, final, ms = 700) => new Promise((res) => { const t0 = performance.now(); (function f(t) { const k = (t - t0) / ms; if (k >= 1) { el.textContent = final; return res(); } el.textContent = final.split("").map((c, i) => (i < final.length * k ? c : "0123456789abcdef"[Math.random() * 16 | 0])).join(""); requestAnimationFrame(f); })(t0); });
  VC.dropzone = (host, label, onFile, accept = "") => {
    host.innerHTML = `<div class="drop" tabindex="0">${VC.icon("up")}<div><b>${label}</b></div><div class="muted small">Drag &amp; drop or click • max 10 MB</div><input type="file" hidden ${accept ? `accept="${accept}"` : ""}></div>`;
    const d = host.firstChild, inp = d.querySelector("input");
    d.onclick = () => inp.click(); d.onkeydown = (e) => e.key === "Enter" && inp.click(); inp.onchange = () => inp.files[0] && onFile(inp.files[0]);
    d.ondragover = (e) => { e.preventDefault(); d.classList.add("over"); }; d.ondragleave = () => d.classList.remove("over");
    d.ondrop = (e) => { e.preventDefault(); d.classList.remove("over"); e.dataTransfer.files[0] && onFile(e.dataTransfer.files[0]); VC.fx.at(d, "ring"); };
  };

  /* ---------- OCR + parsing (document ingestion) ---------- */
  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  VC.ocr = async (file, onProgress) => {
    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) { const fd = new FormData(); fd.append("file", file); return (await VC.api("/ocr/pdf-text", { body: fd })).text; }
    if (!window.Tesseract) await loadScript("/static/vendor/tess/tesseract.min.js");
    const w = await Tesseract.createWorker("eng", 1, { workerPath: "/static/vendor/tess/worker.min.js", corePath: "/static/vendor/tess", langPath: "/static/vendor/tess", gzip: true, logger: (m) => onProgress && onProgress(m) });
    const { data } = await w.recognize(file); await w.terminate(); return data.text;
  };
  VC.parseFields = (t) => {
    const out = {}, iso = (s) => { const m = s.match(/(\d{2})[\/.-](\d{2})[\/.-](\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : s; };
    const g = (re) => (t.match(re) || [])[1]?.trim();
    const name = g(/(?:full\s*)?name\s*[:\-]?\s*([A-Za-z][A-Za-z .'-]{2,40})/i); if (name) out.holderName = name.replace(/\s{2,}.*/, "");
    const dob = g(/(?:date of birth|birth|dob)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[\/.-]\d{2}[\/.-]\d{4})/i); if (dob) out.dob = iso(dob);
    const nid = g(/(?:national\s*id|id)\s*(?:no\.?|number)?\s*[:#\-]?\s*([A-Z0-9][A-Z0-9 -]{5,18})/i); if (nid) out.nationalId = nid.trim();
    const pp = g(/passport\s*(?:no\.?|number)?\s*[:#\-]?\s*([A-Z0-9]{6,10})/i); if (pp) out.passportNumber = pp;
    const ln = g(/licen[sc]e\s*(?:no\.?|number)?\s*[:#\-]?\s*([A-Z0-9][A-Z0-9 -]{4,18})/i); if (ln) out.licenseNumber = ln.trim();
    return out;
  };
  VC.ocrPanel = (host, opts = {}) => {
    host.innerHTML = `<div id="ocz"></div><div id="oco"></div>`;
    VC.dropzone($("#ocz", host), "Scan a document image or PDF (OCR)", async (file) => {
      const o = $("#oco", host); o.innerHTML = `<div class="steps mt8"><div class="step run"><i></i><span id="ost">Reading text from ${esc(file.name)}…</span></div></div>`;
      try {
        const text = await VC.ocr(file, (m) => { if (m.status) $("#ost", host).textContent = `${m.status}${m.progress ? " " + Math.round(m.progress * 100) + "%" : ""}`; });
        const f = VC.parseFields(text), keys = Object.keys(f);
        o.innerHTML = `<div class="sec">Extracted text</div><pre class="json">${esc(text.trim() || "(no text found)")}</pre><div class="sec">Parsed fields ${keys.length ? "" : '<span class="muted">(none recognised)</span>'}</div>${keys.map((k) => `<div class="kv"><span>${k}</span><span class="cy">${esc(f[k])}</span></div>`).join("")}${keys.length && opts.use ? `<button class="btn pri mt8" id="use">${VC.icon("check")} Use these fields</button>` : ""}`;
        $("#use", o)?.addEventListener("click", () => opts.use(f, text));
      } catch (e) { o.innerHTML = `<div class="bad small mt8">${esc(e.message)}</div>`; }
    }, "image/*,.pdf");
  };

  /* ---------- Document Verify ---------- */
  V.verify = async function (view) {
    view.innerHTML = `<div class="grid g21"><div class="card"><h3>${VC.icon("doc")} Verify a document <span class="sub">no account needed</span></h3>
      <label class="f" style="margin-top:0">Credential ID or verification link (optional)</label><div class="row"><input id="vid" placeholder="Paste the ID from the QR link, or leave empty to look the file up by its fingerprint"><button class="btn right" id="qrs">${VC.icon("scan")} Scan QR</button></div>
      <div id="cam"></div><div class="mt16" id="dz"></div><div id="hs" class="mt8"></div><div id="rs"></div></div>
      <div class="card"><h3>${VC.icon("scan")} OCR &amp; document parsing</h3><p class="muted small">Extract text from a scanned ID or PDF before it becomes a credential. Image OCR runs fully in your browser.</p><div id="ocr"></div></div></div>`;
    const run = async (file) => {
      const raw = $("#vid").value.trim(), id = (raw.match(/[0-9a-f]{64}/i) || [])[0]?.toLowerCase();
      const hs = $("#hs"); hs.innerHTML = `<div class="kv"><span>SHA-256 (computed in your browser)</span><span class="hash" id="hv"></span></div>`;
      const local = await VC.sha256File(file); await scramble($("#hv"), local);
      const fd = new FormData(); fd.append("file", file);
      try { const r = await VC.api(id ? `/verify/${id}/file` : "/verify-file", { body: fd }); VC.renderResult(r, $("#rs")); } catch (e) { $("#rs").innerHTML = `<div class="res bad">${esc(e.message)}</div>`; }
    };
    VC.dropzone($("#dz"), "Drop the document to verify", run);
    VC.ocrPanel($("#ocr"), VC.role() === "issuer" ? { use: (f) => { sessionStorage.setItem("vc.ocr", JSON.stringify(f)); VC.go("issuer"); } } : {});
    $("#qrs").onclick = async () => {
      if (!("BarcodeDetector" in window)) return VC.toast("QR scanning needs a Chromium-based browser. Paste the link instead.", "bad");
      const box = $("#cam"); if (box.firstChild) { box.innerHTML = ""; return; }
      try {
        const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }), v = document.createElement("video"); v.className = "cam"; v.style.transform = "none"; v.srcObject = st; v.muted = true; await v.play(); box.innerHTML = ""; box.appendChild(v);
        const bd = new BarcodeDetector({ formats: ["qr_code"] }); VC.cleanup.push(() => st.getTracks().forEach((t) => t.stop()));
        (async function scan() { if (!v.isConnected) return st.getTracks().forEach((t) => t.stop()); const c = await bd.detect(v).catch(() => []); if (c[0]) { st.getTracks().forEach((t) => t.stop()); box.innerHTML = ""; $("#vid").value = c[0].rawValue; VC.fx.at($("#vid"), "ring"); VC.toast("QR code read", "ok"); const m = c[0].rawValue.match(/\/verify\/([0-9a-f]{64})/); if (m) { history.pushState({}, "", "/verify/" + m[1]); dispatchEvent(new Event("popstate")); } } else setTimeout(scan, 250); })();
      } catch { VC.toast("Camera permission was denied.", "bad"); }
    };
  };

  /* ---------- public verification page (QR target) ---------- */
  V.publicVerify = async function (view, id) {
    const v = await VC.api(`/verify/${id}`); const ok = v.status === "valid", k = ok ? "ok" : v.status === "expired" ? "warn" : "bad";
    const msg = { valid: "Registered and active", revoked: "Credential revoked", expired: "Credential expired", unknown: "Credential not found", unavailable: "Verification unavailable" }[v.status];
    view.innerHTML = `<div style="max-width:860px;margin:0 auto" class="grid"><div class="card"><div class="res ${k}" style="margin:0"><div class="${k}">${ok ? VC.check() : VC.cross()}</div><div><div style="font-size:22px;font-weight:800">${msg}</div><div class="muted small">${ok ? "The ledger holds this credential. Upload the file you were given to confirm it is unmodified." : v.status === "unknown" ? "No credential with this ID exists. The QR code may have been copied onto another document." : "Do not rely on this document."}</div></div></div>
      ${v.issuerName ? `<div class="kv mt16"><span>Issuer</span><span>${esc(v.issuerName)} ${v.issuerActive ? '<span class="badge ok">authorized</span>' : '<span class="badge bad">deactivated</span>'}</span></div><div class="kv"><span>Credential</span><span>${esc(v.credTypeLabel)}</span></div><div class="kv"><span>Issued</span><span>${fmtT(v.issuedAt)} • block #${v.block}</span></div><div class="kv"><span>Holder DID</span><span class="hash">${short(v.holderDid, 16, 8)}</span></div><div class="kv"><span>Recorded SHA-256</span><span class="hash">${v.documentHash}</span></div>${v.revoked ? `<div class="kv"><span>Revoked</span><span class="bad">${fmtT(v.revokedAt)}</span></div>` : ""}` : ""}</div>
      ${v.issuerName && v.status !== "unavailable" ? `<div class="card"><h3>${VC.icon("doc")} Confirm the file</h3><div id="dz"></div><div id="rs"></div></div>` : ""}</div>`;
    if ($("#dz")) VC.dropzone($("#dz"), "Drop the PDF you received", async (f) => { const fd = new FormData(); fd.append("file", f); try { VC.renderResult(await VC.api(`/verify/${id}/file`, { body: fd }), $("#rs")); } catch (e) { VC.toast(esc(e.message), "bad"); } });
    if (ok) setTimeout(() => VC.fx.at($(".res"), "ring"), 300);
  };

  V.presentation = async function (view, tok) {
    let p; try { p = await VC.api("/presentations/" + tok); } catch (e) { view.innerHTML = `<div class="card"><div class="empty"><b>Presentation unavailable</b>${esc(e.message)}</div></div>`; return; }
    view.innerHTML = `<div style="max-width:860px;margin:0 auto" class="grid"><div class="card"><div class="res ${p.valid ? "ok" : "bad"}" style="margin:0"><div class="${p.valid ? "ok" : "bad"}">${p.valid ? VC.check() : VC.cross()}</div><div><div style="font-size:22px;font-weight:800">${p.valid ? "Verified selective disclosure" : "Presentation failed verification"}</div><div class="muted small">Shared with ${esc(p.audience || "—")} • ${fmtT(p.createdAt)} • ${esc(p.credential.issuerName || "")}</div></div></div></div>
      <div class="card"><h3>${VC.icon("shield")} Verification checks</h3><div class="steps" id="ck"></div></div>
      <div class="card"><h3>${VC.icon("lock")} What the holder chose to reveal</h3>${Object.keys(p.revealed).length ? Object.entries(p.revealed).map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><span class="ok">${esc(String(v))}</span></div>`).join("") : '<div class="muted">Nothing verified.</div>'}<p class="sticky-tip">${esc(p.hiddenClaims)}</p></div></div>`;
    const ck = $("#ck"); p.checks.forEach((c, i) => setTimeout(() => { ck.insertAdjacentHTML("beforeend", `<div class="step ${c.ok ? "done" : "fail"}"><i>${c.ok ? "✓" : "✕"}</i><span><b>${esc(c.name)}</b>${c.detail ? ` <span class="muted small">• ${esc(c.detail)}</span>` : ""}</span></div>`); if (c.ok) VC.fx.sparks(ck.getBoundingClientRect().left + 14, ck.getBoundingClientRect().bottom - 10, 8); }, 250 * i));
  };

  /* ---------- Issuer console ---------- */
  V.issuer = async function (view) {
    try { S.user = await VC.api("/me"); } catch { }
    const inst = S.user.institution;
    if (!inst || inst.status !== "approved") {
      view.innerHTML = `<div class="card" style="max-width:720px;margin:0 auto"><h3>${VC.icon("stamp")} ${esc(inst?.name || "Institution")}</h3><div class="res ${inst?.status === "rejected" ? "bad" : "warn"}"><div>${VC.icon("lock").replace("<svg", '<svg width="48" height="48" style="stroke:currentColor;fill:none;stroke-width:1.5"')}</div><div><b style="font-size:17px">${inst?.status === "rejected" ? "Authorization declined" : "Waiting for platform approval"}</b><div class="muted small">Only institutions authorized by the ledger owner can issue credentials. Your DID is already registered; the administrator signs an <span class="mono">SET_ISSUER</span> transaction to activate it.</div></div></div><p class="sticky-tip">Blockchain cannot establish an institution's legitimacy by itself, so approval includes an off-ledger check of your registration reference: <span class="mono">${esc(inst?.registrationRef || "—")}</span>.</p></div>`; return;
    }
    const types = S.meta.types, list = await VC.api("/issuer/credentials");
    view.innerHTML = `<div class="grid g12"><div class="card"><h3>${VC.icon("stamp")} Issue a credential <span class="sub">${esc(inst.name)}</span></h3>
      <div class="seg" id="md"><button class="on" data-m="generate">Generate certificate</button><button data-m="upload">Upload my PDF</button></div>
      <label class="f">Holder email or DID</label><input id="ho" placeholder="student@example.com">
      <div class="row"><div><label class="f">Credential type</label><select id="ty">${Object.entries(types).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}</select></div><div><label class="f">Title</label><input id="ti" placeholder="e.g. Bachelor of Technology"></div></div>
      <div id="fl"></div><div id="up" hidden><label class="f">PDF to issue (hashed as exact bytes)</label><input id="pdf" type="file" accept="application/pdf"></div>
      <label class="f">Expiry date (optional)</label><input id="ex" type="date">
      <div class="row mt16"><button class="btn" id="ocrb">${VC.icon("scan")} Fill from scanned document</button><button class="btn pri" id="go">${VC.icon("stamp")} Hash, sign &amp; seal</button></div><div id="er" class="bad small mt8"></div><div id="prog"></div></div>
      <div class="grid" style="align-content:start"><div class="card"><h3>${VC.icon("doc")} Issued by your institution <span class="sub">${list.length}</span></h3>
      ${list.length ? `<div style="overflow:auto"><table><thead><tr><th>Credential</th><th>Status</th><th>Issued</th><th></th></tr></thead><tbody>${list.map((c) => `<tr><td><b>${esc(c.title)}</b><div class="hash">${short(c.id, 8, 6)}</div></td><td>${VC.statusBadge(c.status)}</td><td class="small">${fmtT(c.issuedAt)}<br><span class="muted">block #${c.height}</span></td><td><div class="row gap8"><button class="btn sm" data-q="${c.id}">QR</button>${c.status === "valid" ? `<button class="btn sm danger" data-r="${c.id}">Revoke</button>` : ""}</div></td></tr>`).join("")}</tbody></table></div><div class="row mt16"><button class="btn" id="csv">${VC.icon("dl")} Export CSV</button></div>` : `<div class="empty"><b>No credentials yet</b>Fill in the form to seal your first one.</div>`}</div></div></div>`;
    let mode = "generate";
    const fields = () => { const t = types[$("#ty").value]; $("#fl").innerHTML = t.fields.map((f) => `<label class="f">${f.label}${f.required ? " *" : ""}</label><input data-k="${f.key}" ${f.key === "dob" || /Date|date|until|Until/.test(f.key) ? 'type="date"' : ""}>`).join(""); };
    $("#ty").onchange = fields; fields();
    $("#md").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; mode = b.dataset.m; $("#md").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); $("#up").hidden = mode !== "upload"; };
    const applyF = (f) => { Object.entries(f).forEach(([k, v]) => { const i = view.querySelector(`[data-k="${k}"]`); if (i) i.value = v; }); VC.toast("Fields filled from the scanned document. Review them before issuing.", "ok"); };
    const pre = sessionStorage.getItem("vc.ocr"); if (pre) { sessionStorage.removeItem("vc.ocr"); applyF(JSON.parse(pre)); }
    $("#ocrb").onclick = () => { const m = VC.modal(`<h3>${VC.icon("scan")} Scan source document</h3><div id="oc"></div>`); VC.ocrPanel($("#oc", m), { use: (f) => { m.close(); applyF(f); } }); };
    $("#csv")?.addEventListener("click", () => VC.download("/export/credentials.csv", "issued-credentials.csv"));
    view.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => VC.modal(`<div class="center"><img class="cred-qr" style="margin:auto" src="/api/credentials/${b.dataset.q}/qr.png"><p class="hash mt8">${location.origin}/verify/${b.dataset.q}</p></div>`)));
    view.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
      const m = VC.modal(`<h3>${VC.icon("x")} Revoke credential</h3><p class="muted small">Revocation is written to the ledger. The original issuance stays visible in history.</p><label class="f">Reason code (no personal data)</label><select id="rc"><option>ISSUED_IN_ERROR</option><option>HOLDER_REQUEST</option><option>FRAUD_SUSPECTED</option><option>CREDENTIAL_SUPERSEDED</option></select><div class="row mt16"><button class="btn" id="n">Cancel</button><button class="btn danger" id="y">Sign &amp; revoke</button></div>`);
      m.querySelector("#n").onclick = () => m.close();
      m.querySelector("#y").onclick = async () => { try { const tx = await VC.wallet.tx("REVOKE", { credentialId: b.dataset.r, reasonCode: m.querySelector("#rc").value }); await VC.api(`/credentials/${b.dataset.r}/revoke`, { body: { tx } }); m.close(); VC.fx.ring(innerWidth / 2, innerHeight / 2, "#fb5d6d"); VC.toast("Credential revoked on the ledger", "ok"); V.issuer(view); } catch (e) { VC.toast(esc(e.message), "bad"); } };
    }));
    $("#go").onclick = async (ev) => {
      const er = $("#er"), prog = $("#prog"); er.textContent = ""; const btn = ev.currentTarget; btn.disabled = true;
      const steps = ["Validate document & compute SHA-256", "Sign transaction with your wallet key", "Validators seal the block", "Generate QR & receipt"], mark = (i, st) => { prog.innerHTML = `<div class="steps mt16">${steps.map((s, j) => `<div class="step ${j < i ? "done" : j === i ? st : ""}"><i>${j < i ? "✓" : j === i && st === "fail" ? "✕" : ""}</i>${s}</div>`).join("")}</div>`; };
      let i = 0; mark(0, "run");
      try {
        const claims = {}; view.querySelectorAll("[data-k]").forEach((x) => x.value && (claims[x.dataset.k] = x.value));
        const fd = new FormData(); fd.append("holder", $("#ho").value); fd.append("cred_type", $("#ty").value); fd.append("title", $("#ti").value || types[$("#ty").value].label); fd.append("claims", JSON.stringify(claims)); fd.append("mode", mode); fd.append("expires", $("#ex").value);
        if (mode === "upload") { if (!$("#pdf").files[0]) throw new Error("Choose the PDF to issue."); fd.append("file", $("#pdf").files[0]); }
        const p = await VC.api("/credentials/prepare", { body: fd }); i = 1; mark(1, "run");
        await VC.wallet.ensure(); const tx = VC.wallet.signTx(p.tx); await new Promise((r) => setTimeout(r, 350)); i = 2; mark(2, "run");
        const r = await VC.api(`/credentials/${p.credentialId}/commit`, { body: { tx } }); await new Promise((r2) => setTimeout(r2, 500)); i = 3; mark(3, "run"); await new Promise((r2) => setTimeout(r2, 350)); mark(4, "done");
        VC.fx.confetti(innerWidth / 2, innerHeight / 2, 160); VC.fx.ring(innerWidth / 2, innerHeight / 2);
        const m = VC.modal(`<div class="center"><div class="ok">${VC.check()}</div><h3 style="justify-content:center;margin-top:8px">Credential sealed in block #${r.block.height}</h3></div><div class="row" style="align-items:flex-start"><img class="cred-qr" style="flex:none" src="/api/credentials/${p.credentialId}/qr.png"><div style="min-width:0"><div class="kv"><span>Holder</span><span>${esc(p.holder.name)}</span></div><div class="kv"><span>SHA-256</span><span class="hash">${short(p.documentHash, 10, 8)}</span></div><div class="kv"><span>Claims root</span><span class="hash">${short(p.claimsRoot, 10, 8)}</span></div><div class="kv"><span>Credential ID</span><span class="hash">${short(p.credentialId, 10, 8)}</span></div></div></div><div class="row mt16"><button class="btn" id="dl">${VC.icon("dl")} Certificate PDF</button><button class="btn pri" id="ok">Done</button></div>`);
        m.querySelector("#dl").onclick = () => VC.download(`/credentials/${p.credentialId}/file`, "credential.pdf"); m.querySelector("#ok").onclick = () => { m.close(); V.issuer(view); };
      } catch (e) { mark(i, "fail"); er.textContent = e.message; VC.fx.shake($("#er").closest(".card")); btn.disabled = false; }
    };
  };

  /* ---------- Admin ---------- */
  V.admin = async function (view) {
    const [inst, act] = await Promise.all([VC.api("/admin/institutions"), VC.api("/admin/activity")]), s = S.stats;
    view.innerHTML = `<div class="grid g21"><div class="card"><h3>${VC.icon("stamp")} Institution authorization <span class="sub">${inst.filter((i) => i.status === "pending").length} pending</span></h3>
      ${inst.length ? `<div style="overflow:auto"><table><thead><tr><th>Institution</th><th>Registration</th><th>Status</th><th></th></tr></thead><tbody>${inst.map((i) => `<tr><td><b>${esc(i.name)}</b><div class="muted small">${esc(i.email)}</div><div class="hash">${shortDid(i.did)}</div></td><td class="small">${esc(i.registrationRef || "—")}</td><td><span class="badge ${i.onChainActive ? "ok" : i.status === "pending" ? "warn" : "bad"}">${i.onChainActive ? "active on ledger" : i.status}</span></td><td><div class="row gap8">${i.onChainActive ? `<button class="btn sm danger" data-d="${i.id}:0">Deactivate</button>` : `<button class="btn sm pri" data-d="${i.id}:1">Approve</button>${i.status === "pending" ? `<button class="btn sm danger" data-d="${i.id}:0">Reject</button>` : ""}`}</div></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty"><b>No institution has registered</b>Issuer accounts appear here for review.</div>`}
      <p class="sticky-tip">Approving signs a SET_ISSUER transaction with the registry owner key, writing the institution's DID to the on-chain issuer list.</p></div>
      <div class="card"><h3>${VC.icon("book")} Platform</h3><div class="kv"><span>Chain height</span><span>#${s.height}</span></div><div class="kv"><span>Active issuers</span><span>${s.issuers}</span></div><div class="kv"><span>Credentials</span><span>${s.credentials} (${s.revoked} revoked)</span></div><div class="kv"><span>Avg verification</span><span>${s.avgVerifyMs} ms</span></div>
      <div class="row mt16 wrap"><button class="btn" id="e1">${VC.icon("dl")} Ledger CSV</button><button class="btn" id="e2">${VC.icon("dl")} Audit PDF</button></div></div></div>
      <div class="card mt16"><h3>${VC.icon("book")} Application activity</h3><div style="overflow:auto;max-height:340px"><table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Reference</th></tr></thead><tbody>${act.map((a) => `<tr><td class="small">${fmtT(a.ts)}</td><td>${esc(a.actor)}</td><td><span class="badge cy">${a.action}</span></td><td class="hash">${esc(short(a.ref, 12, 6))}</td></tr>`).join("")}</tbody></table></div></div>`;
    view.querySelectorAll("[data-d]").forEach((b) => (b.onclick = async () => { const [id, ap] = b.dataset.d.split(":"); try { await VC.api(`/admin/institutions/${id}/decision`, { body: { approve: ap === "1" } }); VC.fx.at(b, ap === "1" ? "confetti" : "ring"); VC.toast(ap === "1" ? "Issuer authorized on the ledger" : "Issuer deactivated", "ok"); setTimeout(() => V.admin(view), 600); } catch (e) { VC.toast(esc(e.message), "bad"); } }));
    $("#e1").onclick = () => VC.download("/export/ledger.csv", "verichain-ledger.csv"); $("#e2").onclick = () => VC.download("/export/audit-report.pdf", "verichain-audit-report.pdf");
  };
})();
