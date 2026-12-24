/* Biometrics, Audit Ledger, Zero-Knowledge Proofs */
(function () {
  const { $, esc, short, shortDid, fmtT, ago, S } = VC, V = VC.views;
  const loadScript = (src) => new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load " + src)); document.head.appendChild(s); });
  const sha = (s) => VCrypto.sha256hex(s);
  const b64 = (u) => btoa(String.fromCharCode(...u)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  /* ================= BIOMETRICS ================= */
  async function bioKey() { await VC.wallet.ensure(); const raw = VCrypto.hex.toBytes(sha("bio-key:" + VCrypto.hex.fromBytes(S.seed))); return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); }
  V.bio = async function (view) {
    const u = S.user, bios = await VC.api("/me/biometrics"), face = bios.filter((b) => b.method === "face").at(-1), dev = bios.filter((b) => b.method === "webauthn").at(-1);
    const local = () => JSON.parse(localStorage.getItem("vc.bio." + u.email) || "null");
    view.innerHTML = `<div class="grid g2"><div class="card"><h3>${VC.icon("cam")} Face verification &amp; liveness <span class="sub">runs on-device</span></h3>
      <div class="camwrap"><video class="cam" id="vid" muted playsinline hidden></video><canvas id="ov"></canvas><div id="ph" class="empty" style="padding:70px 16px"><b>Camera is off</b>Your video never leaves this browser. Only a salted hash commitment of your face template is written to the ledger.</div></div>
      <div id="ls" class="steps mt8"></div><div class="row mt16 wrap"><button class="btn pri" id="en">${VC.icon("scan")} ${face ? "Re-enrol face" : "Enrol face"}</button><button class="btn" id="vf" ${face && local() ? "" : "disabled"}>${VC.icon("check")} Verify face</button><button class="btn" id="st">Stop camera</button></div><div id="bo"></div></div>
      <div class="grid" style="align-content:start"><div class="card"><h3>${VC.icon("shield")} Biometric binding</h3>
        <div class="kv"><span>Face template commitment</span><span class="${face ? "ok" : "muted"}">${face ? "Anchored • block #" + face.height : "Not enrolled"}</span></div>${face ? `<div class="kv"><span>Commitment</span><span class="hash">${short(face.commitment, 10, 8)}</span></div>` : ""}
        <div class="kv"><span>Template on this device</span><span class="${local() ? "ok" : "bad"}">${local() ? "Encrypted & present" : "Missing"}</span></div>
        <div class="kv"><span>Last face match</span><span>${local()?.lastMatch ? local().lastMatch + "%" : "—"}</span></div>
        <p class="sticky-tip">Face templates are not stored on the server or the ledger. Matching happens locally; the on-chain commitment lets anyone check that your enrolled template has not been swapped.</p></div>
      <div class="card"><h3>${VC.icon("fp")} Device biometric (fingerprint / Face ID / Windows Hello)</h3>
        <div class="kv"><span>Status</span><span class="${dev ? "ok" : "muted"}">${dev ? "Anchored • block #" + dev.height : "Not enrolled"}</span></div>
        <div class="row mt8 wrap"><button class="btn pri" id="wa">${VC.icon("fp")} Enrol device biometric</button><button class="btn" id="wv" ${dev ? "" : "disabled"}>Verify</button></div><div id="wo" class="mt8"></div>
        <p class="sticky-tip">Uses your device's secure WebAuthn authenticator with user verification required. The fingerprint itself never leaves the device.</p></div></div></div>`;
    let stream = null, stopLoop = false;
    const stop = () => { stopLoop = true; stream?.getTracks().forEach((t) => t.stop()); stream = null; $("#vid").hidden = true; $("#ph").hidden = false; };
    VC.cleanup.push(stop); $("#st").onclick = stop;
    const steps = (arr, cur) => ($("#ls").innerHTML = arr.map((s, i) => `<div class="step ${i < cur ? "done" : i === cur ? "run" : ""}"><i>${i < cur ? "✓" : ""}</i>${s}</div>`).join(""));
    async function prep() {
      $("#bo").innerHTML = ""; steps(["Loading on-device face models…"], 0);
      await loadScript("/static/vendor/face-api.js");
      await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri("/static/vendor/face-models"), faceapi.nets.faceLandmark68TinyNet.loadFromUri("/static/vendor/face-models"), faceapi.nets.faceRecognitionNet.loadFromUri("/static/vendor/face-models")]);
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } });
      const v = $("#vid"); v.srcObject = stream; v.hidden = false; $("#ph").hidden = true; await v.play(); stopLoop = false; return v;
    }
    const opts = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: .5 });
    const ear = (p) => { const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y); return (d(p[1], p[5]) + d(p[2], p[4])) / (2 * d(p[0], p[3])); };
    async function liveness(v) {
      const challenges = ["Blink twice", Math.random() < .5 ? "Turn your head left, then right" : "Turn your head right, then left", "Look straight at the camera"], all = ["Face detected", ...challenges];
      let phase = 0, blinks = 0, closed = false, seenSide = new Set(), descs = [];
      steps(all, 0);
      const ov = $("#ov"), g = ov.getContext("2d"); ov.width = v.videoWidth; ov.height = v.videoHeight;
      return new Promise(async (res, rej) => {
        const t0 = Date.now();
        while (!stopLoop) {
          if (Date.now() - t0 > 45000) { return rej(new Error("Liveness timed out. Try again in better light.")); }
          const d = await faceapi.detectSingleFace(v, opts()).withFaceLandmarks(true).withFaceDescriptor();
          g.clearRect(0, 0, ov.width, ov.height);
          if (d) {
            const b = d.detection.box; g.strokeStyle = VC.waveCss(0); g.lineWidth = 3; g.shadowColor = g.strokeStyle; g.shadowBlur = 12; g.strokeRect(b.x, b.y, b.width, b.height);
            const p = d.landmarks.positions, e = (ear(p.slice(36, 42)) + ear(p.slice(42, 48))) / 2, ratio = (p[30].x - p[0].x) / (p[16].x - p[0].x);
            if (phase === 0) { phase = 1; steps(all, 1); }
            else if (phase === 1) { if (e < .21) closed = true; else if (closed && e > .26) { closed = false; blinks++; VC.fx.sparks(innerWidth / 2, innerHeight / 2, 8); } if (blinks >= 2) { phase = 2; steps(all, 2); } }
            else if (phase === 2) { if (ratio < .36) seenSide.add("a"); if (ratio > .64) seenSide.add("b"); if (seenSide.size >= 2) { phase = 3; steps(all, 3); } }
            else if (phase === 3) { if (ratio > .42 && ratio < .58) { descs.push(d.descriptor); if (descs.length >= 3) { steps(all, 4); return res(descs); } } }
          }
          await new Promise((r) => setTimeout(r, 60));
        }
        rej(new Error("Stopped"));
      });
    }
    const avg = (ds) => Float32Array.from(ds[0].map((_, i) => ds.reduce((s, d) => s + d[i], 0) / ds.length));
    const q = (d) => JSON.stringify([...d].map((x) => Math.round(x * 100) / 100));
    $("#en").onclick = async (e) => {
      try {
        const v = await prep(), ds = await liveness(v), tpl = avg(ds), salt = crypto.getRandomValues(new Uint8Array(16)), saltHex = VCrypto.hex.fromBytes(salt), commit = sha(q(tpl) + saltHex);
        const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await bioKey(), new TextEncoder().encode(JSON.stringify({ tpl: [...tpl], salt: saltHex }))));
        const tx = await VC.wallet.tx("ANCHOR_BIOMETRIC", { commitment: commit, method: "face" }); const r = await VC.api("/tx", { body: { tx } });
        localStorage.setItem("vc.bio." + u.email, JSON.stringify({ iv: b64(iv), ct: b64(ct), commit, lastMatch: null }));
        stop(); VC.fx.confetti(innerWidth / 2, innerHeight / 3, 100); VC.fx.ring(innerWidth / 2, innerHeight / 3);
        $("#bo").innerHTML = `<div class="res ok"><div class="ok">${VC.check()}</div><div><b>Face enrolled &amp; anchored</b><div class="small muted">Commitment sealed in block #${r.height}</div></div></div>`; setTimeout(() => V.bio(view), 1800);
      } catch (x) { $("#bo").innerHTML = `<div class="res bad"><div class="bad">${VC.cross()}</div><div>${esc(x.message)}</div></div>`; stop(); VC.fx.shake($("#bo")); }
    };
    $("#vf").onclick = async () => {
      try {
        const rec = local(); const v = await prep(), ds = await liveness(v), live = avg(ds);
        const dec = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(rec.iv) }, await bioKey(), unb64(rec.ct)))), tpl = Float32Array.from(dec.tpl);
        const dist = faceapi.euclideanDistance(tpl, live), pct = Math.max(0, Math.min(100, Math.round((1 - dist) * 1000) / 10)), ok = dist < .5, intact = sha(q(tpl) + dec.salt) === face?.commitment;
        stop(); if (ok) localStorage.setItem("vc.bio." + u.email, JSON.stringify({ ...rec, lastMatch: pct }));
        $("#bo").innerHTML = `<div class="res ${ok ? "ok" : "bad"}"><div class="${ok ? "ok" : "bad"}">${ok ? VC.check() : VC.cross()}</div><div><b>${ok ? "Face matches the enrolled identity" : "Face does not match"}</b><div class="small muted">Similarity ${pct}% • embedding distance ${dist.toFixed(3)} (threshold 0.500)</div><div class="small ${intact ? "ok" : "bad"}">${intact ? "✓ Template matches the commitment on the ledger" : "✖ Template differs from the on-ledger commitment"}</div></div></div>`;
        ok ? VC.fx.confetti(innerWidth / 2, innerHeight / 3, 80) : VC.fx.shake($("#bo"));
      } catch (x) { $("#bo").innerHTML = `<div class="res bad"><div class="bad">${VC.cross()}</div><div>${esc(x.message)}</div></div>`; stop(); }
    };
    const wk = () => localStorage.getItem("vc.webauthn." + u.email);
    $("#wa").onclick = async (e) => {
      const o = $("#wo");
      try {
        if (!window.PublicKeyCredential) throw new Error("WebAuthn is not supported in this browser.");
        await VC.wallet.ensure();
        const cred = await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: "VeriChain ID" }, user: { id: VCrypto.hex.toBytes(sha(u.did)).slice(0, 16), name: u.email, displayName: u.name }, pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" }, timeout: 60000 } });
        const idHex = VCrypto.hex.fromBytes(new Uint8Array(cred.rawId)); localStorage.setItem("vc.webauthn." + u.email, idHex);
        const tx = await VC.wallet.tx("ANCHOR_BIOMETRIC", { commitment: sha(idHex + u.did), method: "webauthn" }); const r = await VC.api("/tx", { body: { tx } });
        VC.fx.at(e.currentTarget, "confetti"); o.innerHTML = `<div class="ok small">✓ Device biometric enrolled and anchored in block #${r.height}</div>`; setTimeout(() => V.bio(view), 1500);
      } catch (x) { o.innerHTML = `<div class="bad small">${esc(x.name === "NotAllowedError" ? "Cancelled or no platform authenticator available." : x.message)}</div>`; }
    };
    $("#wv").onclick = async () => {
      const o = $("#wo"), id = wk(); if (!id) return (o.innerHTML = `<div class="bad small">Enrolled on another device. Enrol this device too.</div>`);
      try { await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: "public-key", id: VCrypto.hex.toBytes(id) }], userVerification: "required", timeout: 60000 } }); const ok = sha(id + u.did) === dev.commitment; o.innerHTML = `<div class="${ok ? "ok" : "bad"} small">${ok ? "✓ Biometric verified by your device and matches the ledger anchor" : "✖ Device credential differs from the ledger anchor"}</div>`; ok && VC.fx.at($("#wv"), "ring"); }
      catch { o.innerHTML = `<div class="bad small">Verification cancelled or failed.</div>`; }
    };
  };

  /* ================= AUDIT LEDGER ================= */
  V.ledger = async function (view) {
    const s = S.stats; let page = 0; const per = 12;
    view.innerHTML = `<div class="grid g21"><div class="card" style="padding:0"><h3 style="padding:16px 18px 0">${VC.icon("cube")} 3D block chain <span class="sub">drag to rotate • scroll to zoom • click a block</span></h3><div style="height:400px;position:relative"><canvas id="c3" style="width:100%;height:100%;display:block;cursor:grab"></canvas></div>
        <div class="legend" style="padding:0 18px 14px">${[["#2fd8e6", "DID registered"], ["#fbbf24", "Issuer authorized"], ["#34d399", "Credential issued"], ["#fb5d6d", "Revoked / tampered"], ["#e04fd8", "Biometric anchor"], ["#8b5cf6", "Genesis"]].map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join("")}</div></div>
      <div class="grid" style="align-content:start"><div class="card"><h3>${VC.icon("shield")} Integrity audit</h3><p class="muted small">Re-computes every block hash, Merkle root, hash link and validator signature, then replays all transactions against the contract rules.</p><div class="row mt8 wrap"><button class="btn pri" id="au">${VC.icon("scan")} Run integrity audit</button><button class="btn" id="c1">${VC.icon("dl")} CSV</button><button class="btn" id="c2">${VC.icon("dl")} PDF report</button></div><div id="ar" class="mt8"></div></div>
      <div class="card"><h3>Transactions per day <span class="sub">14 days</span></h3><div id="ln"></div></div></div></div>
      <div class="grid g2 mt16"><div class="card"><h3>${VC.icon("book")} Blocks <span class="sub" id="tot"></span></h3><div style="overflow:auto"><table><thead><tr><th>#</th><th>Time</th><th>Transaction</th><th>Hash</th></tr></thead><tbody id="bt"></tbody></table></div><div class="row mt8"><button class="btn sm" id="pv">‹ Newer</button><button class="btn sm" id="nx">Older ›</button></div></div>
      <div class="card"><h3>Transaction mix</h3><div class="row" style="align-items:center"><div id="dn" style="flex:none"></div><div class="legend" id="dl" style="flex-direction:column"></div></div></div></div>`;
    VC.charts.line($("#ln"), s.timeline);
    const TC = { REGISTER_DID: "#2fd8e6", SET_ISSUER: "#fbbf24", ISSUE: "#34d399", REVOKE: "#fb5d6d", ANCHOR_BIOMETRIC: "#e04fd8" };
    VC.charts.donut($("#dn"), Object.entries(s.txTypes).map(([k, v]) => ({ k, v, c: TC[k] || "#8b5cf6" })));
    $("#dl").innerHTML = Object.entries(s.txTypes).map(([k, v]) => `<span><i style="background:${TC[k]}"></i>${k.replace(/_/g, " ").toLowerCase()} · ${v}</span>`).join("") || '<span class="muted">No transactions yet</span>';
    const ch = VC.Chain3D($("#c3"), (h) => detail(h)); VC.cleanup.push(ch.stop);
    let badH = [];
    const load3d = async () => { const d = await VC.api("/blocks?limit=45"); ch.set(d.blocks.slice().reverse(), badH); };
    const loadTable = async () => { const d = await VC.api(`/blocks?limit=${per}&offset=${page * per}`); $("#tot").textContent = d.total + " total"; $("#bt").innerHTML = d.blocks.map((b) => `<tr class="click" data-h="${b.height}"><td><b>#${b.height}</b></td><td class="small">${ago(b.ts)}</td><td>${esc(b.txs[0]?.summary || "")}</td><td class="hash">${short(b.hash, 8, 6)}</td></tr>`).join(""); $("#bt").querySelectorAll("tr").forEach((r) => (r.onclick = () => detail(+r.dataset.h))); $("#pv").disabled = page === 0; $("#nx").disabled = (page + 1) * per >= d.total; };
    $("#pv").onclick = () => { page--; loadTable(); }; $("#nx").onclick = () => { page++; loadTable(); };
    await Promise.all([load3d(), loadTable()]);
    VC.listeners.add((st, prev) => { if (!prev || st.height !== prev.height) { load3d(); if (page === 0) loadTable(); } });
    async function detail(h) {
      const b = await VC.api("/blocks/" + h), valid = b.signatures.map((x) => VCrypto.verify(x.validator, b.hash, x.sig));
      VC.modal(`<h3>${VC.icon("cube")} Block #${b.height} <span class="sub">${fmtT(b.ts)}</span></h3><div class="kv"><span>Hash</span><span class="hash">${b.hash}</span></div><div class="kv"><span>Previous</span><span class="hash">${b.prev}</span></div><div class="kv"><span>Merkle root</span><span class="hash">${b.merkle}</span></div>
        <div class="sec">Transactions</div>${b.txs.map((t) => `<div class="item" style="cursor:default"><div><b>${esc(t.summary)}</b><small class="mono">${esc(t.type)} • signer ${esc(shortDid(t.signer))}</small>${t.payload ? `<pre class="json" style="margin-top:8px;max-height:150px">${esc(JSON.stringify(t.payload, null, 1))}</pre>` : ""}</div></div>`).join("")}
        <div class="sec">Validator signatures <span class="${valid.every(Boolean) ? "ok" : "bad"}">(${valid.filter(Boolean).length}/${valid.length} verified in your browser)</span></div>${b.signatures.map((x, i) => `<div class="kv"><span>${x.id}</span><span class="mono ${valid[i] ? "ok" : "bad"}">${valid[i] ? "✓" : "✖"} ${short(x.sig, 10, 6)}</span></div>`).join("")}`, true);
    }
    $("#c1").onclick = () => VC.download("/export/ledger.csv", "verichain-ledger.csv"); $("#c2").onclick = () => VC.download("/export/audit-report.pdf", "verichain-audit-report.pdf");
    $("#au").onclick = async (e) => {
      const o = $("#ar"), btn = e.currentTarget; btn.disabled = true; o.innerHTML = `<div class="steps">${["Hash every block header", "Check hash links & Merkle roots", "Verify validator signatures", "Replay contract rules"].map((x, i) => `<div class="step" id="as${i}"><i></i>${x}</div>`).join("")}</div>`;
      const rep = VC.api("/ledger/audit"); for (let i = 0; i < 4; i++) { $("#as" + i).className = "step run"; await new Promise((r) => setTimeout(r, 380)); $("#as" + i).className = "step done"; $("#as" + i).firstChild.textContent = "✓"; }
      const r = await rep; btn.disabled = false;
      badH = [...new Set((r.errors || []).map((x) => +(x.match(/block (\d+)/) || [])[1]).filter((x) => x >= 0))]; load3d();
      o.insertAdjacentHTML("beforeend", `<div class="alertbar ${r.ok ? "ok" : "bad"}">${r.ok ? `LEDGER VERIFIED • ${r.checks} blocks • ${r.validators} validators • ${r.ms} ms` : "INTEGRITY FAILURE DETECTED"}</div>${(r.errors || []).map((x) => `<div class="small bad">• ${esc(x)}</div>`).join("")}`);
      r.ok ? (VC.fx.at(btn, "confetti"), VC.fx.at(btn, "ring")) : VC.fx.shake(o);
    };
  };

  /* ================= ZERO-KNOWLEDGE PROOFS ================= */
  function merkleSvg(claims, on) {
    const n = claims.length, W = 560, H = 210; let level = claims.map((_, i) => ({ i, x: 30 + (i * (W - 60)) / Math.max(1, n - 1 || 1), y: H - 30, hit: on.has(claims[i].key) })), svg = "", lines = "", nodes = "";
    level = level.map((l) => ({ ...l, x: n === 1 ? W / 2 : l.x })); let depth = 0;
    const draw = (lv, leaf) => lv.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${leaf ? 7 : 6}" fill="${p.hit ? "#2fd8e6" : "#1b2a5a"}" stroke="${p.hit ? "#a5f3fc" : "#4a5f9c"}" stroke-width="1.6" style="${p.hit ? "filter:drop-shadow(0 0 6px #2fd8e6)" : ""}"/>`).join("");
    nodes += draw(level, true);
    while (level.length > 1) {
      const nxt = []; depth++; const cur = level.length % 2 ? [...level, level.at(-1)] : level;
      for (let k = 0; k < cur.length; k += 2) { const a = cur[k], b = cur[k + 1], p = { x: (a.x + b.x) / 2, y: H - 30 - depth * ((H - 60) / Math.max(1, Math.ceil(Math.log2(Math.max(2, n))))), hit: a.hit || b.hit };
        [a, b].forEach((c) => (lines += `<line x1="${c.x}" y1="${c.y}" x2="${p.x}" y2="${p.y}" stroke="${c.hit ? "#2fd8e6" : "#2e3f78"}" stroke-width="${c.hit ? 2 : 1}"/>`)); nxt.push(p); }
      nodes += draw(nxt, false); level = nxt;
    }
    return `<svg viewBox="0 0 ${W} ${H}" width="100%"><text x="${level[0].x + 12}" y="${level[0].y + 4}" fill="#9fd8ff" font-size="10">claims root (on-chain)</text>${lines}${nodes}${claims.map((c, i) => `<text x="${(n === 1 ? W / 2 : 30 + (i * (W - 60)) / Math.max(1, n - 1))}" y="${H - 8}" fill="${on.has(c.key) ? "#2fd8e6" : "#6e82b8"}" font-size="8.5" text-anchor="middle">${esc(c.key.slice(0, 9))}</text>`).join("")}</svg>`;
  }
  V.zkp = async function (view) {
    const creds = await VC.api("/me/credentials");
    if (!creds.length) { view.innerHTML = `<div class="card" style="max-width:720px;margin:auto"><div class="empty"><b>No credential to prove anything about yet</b>Once an institution issues you a credential, you can disclose exactly the facts you choose here, such as “over 18”, without revealing your birth date.</div></div>`; return; }
    let cid = sessionStorage.getItem("vc.zk.sel"); if (!creds.find((c) => c.id === cid)) cid = creds[0].id; sessionStorage.removeItem("vc.zk.sel");
    const pkg = {}, on = new Set(), SENS = new Set(["dob", "nationalId", "passportNumber", "address", "licenseNumber", "grade"]);
    async function pick(id) { cid = id; pkg.v = await VC.api(`/credentials/${id}/disclosure`); on.clear(); pkg.v.claims.forEach((c) => c.key.startsWith("age_over") && on.add(c.key)); if (!on.size) pkg.v.claims.filter((c) => !SENS.has(c.key)).slice(0, 1).forEach((c) => on.add(c.key)); draw(); }
    function draw() {
      const cl = pkg.v.claims, cur = creds.find((c) => c.id === cid);
      view.innerHTML = `<div class="grid g12"><div class="card"><h3>${VC.icon("zk")} Selective disclosure</h3><label class="f" style="margin-top:0">Credential</label><select id="cs">${creds.map((c) => `<option value="${c.id}" ${c.id === cid ? "selected" : ""}>${esc(c.title)}</option>`).join("")}</select>
        <div class="sec">Choose what the verifier may learn</div>${cl.map((c) => `<div class="tog ${on.has(c.key) ? "on" : ""}" data-k="${esc(c.key)}"><div class="sw"></div><b>${esc(c.key)}${c.key.startsWith("age_over") ? ' <span class="badge cy">predicate</span>' : ""}</b><span class="v">${on.has(c.key) ? esc(String(c.value)) : "hidden"}</span></div>`).join("")}
        <label class="f">Audience (who is this for?)</label><input id="au" placeholder="e.g. Acme Bank KYC"><button class="btn pri block mt16" id="gp" ${on.size ? "" : "disabled"}>${VC.icon("zk")} Generate zero-knowledge presentation</button><div id="out"></div></div>
        <div class="grid" style="align-content:start"><div class="card"><h3>Claims Merkle tree <span class="sub">${on.size} of ${cl.length} disclosed</span></h3>${merkleSvg(cl, on)}<p class="sticky-tip">Every claim is hidden behind a salted hash leaf. Only the highlighted leaves and their sibling hashes are revealed; the verifier recomputes the root the issuer sealed on-chain.</p></div>
        <div class="card"><h3>${VC.icon("shield")} What this proves</h3><div class="kv"><span>Issuer-signed &amp; on-chain</span><span class="ok">Yes</span></div><div class="kv"><span>You control the DID (zero-knowledge Schnorr proof)</span><span class="ok">Yes</span></div><div class="kv"><span>Undisclosed claims</span><span>${cl.length - on.size} stay private</span></div>
        <p class="sticky-tip">Predicates like <span class="mono">age_over_18</span> are computed and attested by the issuer at issuance, then disclosed alone, so your date of birth is never shared. The key-control proof is a genuine non-interactive zero-knowledge proof of knowledge; range proofs over arbitrary values (zk-SNARKs) are not used here.</p></div></div></div>`;
      $("#cs").onchange = (e) => pick(e.target.value);
      view.querySelectorAll(".tog").forEach((t) => (t.onclick = () => { on.has(t.dataset.k) ? on.delete(t.dataset.k) : on.add(t.dataset.k); draw(); }));
      $("#gp").onclick = generate;
    }
    async function generate(e) {
      const btn = e.currentTarget, out = $("#out"); btn.disabled = true;
      const names = ["Select claims & Merkle inclusion proofs", "Sign presentation (Ed25519)", "ZK commitment  R = r·G", "Fiat-Shamir challenge  c = H(R‖A‖ctx)", "ZK response  s = r + c·x  (mod L)", "Ledger-side verification"], vals = [];
      const mark = (i, st = "run") => (out.innerHTML = `<div class="steps mt16">${names.map((n, j) => `<div class="step ${j < i ? "done" : j === i ? st : ""}"><i>${j < i ? "✓" : j === i && st === "fail" ? "✕" : ""}</i><span>${n}${vals[j] ? ` <span class="mono cy small">${vals[j]}</span>` : ""}</span></div>`).join("")}</div>`);
      const wait = (ms = 380) => new Promise((r) => setTimeout(r, ms));
      try {
        await VC.wallet.ensure(); mark(0); await wait();
        const body = { v: 1, credentialId: cid, holderDid: S.user.did, disclosed: pkg.v.claims.filter((c) => on.has(c.key)).map((c) => ({ key: c.key, value: c.value, salt: c.salt, proof: c.proof })), audience: $("#au").value || "unspecified", nonce: VCrypto.hex.fromBytes(crypto.getRandomValues(new Uint8Array(8))), ts: Math.floor(Date.now() / 1000) };
        vals[0] = body.disclosed.length + " leaf proof(s)"; mark(1); await wait();
        const canon = VCrypto.canonical(body), sig = VC.wallet.sign(canon); vals[1] = short(sig, 8, 6); mark(2); await wait();
        const ctx = sha(canon), zk = VCrypto.schnorrProve(S.seed, ctx); vals[2] = short(zk.R, 8, 6); mark(3); await wait(); vals[3] = short(ctx, 8, 6); mark(4); await wait(); vals[4] = short(zk.s, 8, 6); mark(5); await wait();
        const r = await VC.api("/presentations", { body: { body, sig, zk } }); mark(6);
        VC.fx.confetti(innerWidth / 2, innerHeight / 2, 140); VC.fx.ring(innerWidth / 2, innerHeight / 2);
        out.insertAdjacentHTML("beforeend", `<div class="res ok"><div class="ok">${VC.check()}</div><div style="min-width:0"><b>Presentation verified &amp; ready to share</b><div class="hash mt8">${r.url}</div></div></div><div class="row mt8"><button class="btn pri" id="cl">${VC.icon("link")} Copy link</button><button class="btn" id="op">Open verifier view</button></div><div class="center mt8"><img class="cred-qr" style="margin:auto" src="/api/qr?data=${encodeURIComponent(r.url)}"></div>`);
        $("#cl").onclick = () => { navigator.clipboard?.writeText(r.url); VC.toast("Link copied", "ok"); }; $("#op").onclick = () => window.open(r.url, "_blank");
      } catch (x) { mark(0, "fail"); out.insertAdjacentHTML("beforeend", `<div class="bad small mt8">${esc(x.message)}</div>`); VC.fx.shake(out); }
      btn.disabled = false;
    }
    await pick(cid);
  };
})();
