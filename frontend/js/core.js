/* VeriChain ID - core helpers: FX (ripples, sparks, toasts), API client, wallet, charts */
window.VC = window.VC || {};
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const short = (h, a = 8, b = 6) => (!h ? "—" : h.length > a + b + 3 ? h.slice(0, a) + "…" + h.slice(-b) : h);
  const shortDid = (d) => (!d ? "—" : "did:veri:" + d.slice(9, 15) + "…" + d.slice(-4));
  const fmtT = (t) => (t ? new Date(t * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");
  const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t | 0); return s < 60 ? s + "s ago" : s < 3600 ? (s / 60 | 0) + "m ago" : s < 86400 ? (s / 3600 | 0) + "h ago" : (s / 86400 | 0) + "d ago"; };
  Object.assign(VC, { $, $$, esc, short, shortDid, fmtT, ago });

  /* ---------- shared 10-second colour-shifting wave ---------- */
  VC.waveHue = (off = 0) => 185 + 115 * (0.5 - 0.5 * Math.cos(((performance.now() / 10000) + off) * Math.PI * 2));
  VC.waveCss = (off = 0, l = 62, a = 1) => `hsla(${VC.waveHue(off)},92%,${l}%,${a})`;
  (function tick() { document.documentElement.style.setProperty("--wave", VC.waveCss()); requestAnimationFrame(tick); })();

  /* ---------- background: flowing ribbons + binary rain ---------- */
  VC.initBg = function () {
    const c = $("#bg"), g = c.getContext("2d"); let W, H, dpr = Math.min(devicePixelRatio || 1, 2);
    const digits = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), s: 0.00018 + Math.random() * 0.0004, c: Math.random() < .5 ? "0" : "1", a: .05 + Math.random() * .14 }));
    const rs = () => { W = c.width = innerWidth * dpr; H = c.height = innerHeight * dpr; };
    rs(); addEventListener("resize", rs);
    function frame(t) {
      g.clearRect(0, 0, W, H); t /= 1000;
      g.font = `${12 * dpr}px JBMono, monospace`;
      for (const d of digits) { d.y += d.s; if (d.y > 1) { d.y = 0; d.x = Math.random(); } g.fillStyle = VC.waveCss(d.x * .3, 70, d.a); g.fillText(d.c, d.x * W, d.y * H); }
      g.globalCompositeOperation = "lighter";
      for (let k = 0; k < 5; k++) {
        const hue = VC.waveHue(k * .07);
        for (let side = 0; side < 2; side++) {
          g.beginPath();
          const base = H * (.52 + k * .035), amp = H * (.07 + k * .012);
          for (let x = 0; x <= W; x += 14 * dpr) {
            const u = x / W, fall = side ? Math.pow(u, 2.4) : Math.pow(1 - u, 2.4);
            const y = base + Math.sin(u * 5 + t * (.5 + k * .12) + k * 1.3) * amp * (.3 + fall) + Math.sin(u * 11 - t * .7 + k) * amp * .18 * fall;
            x ? g.lineTo(x, y) : g.moveTo(x, y);
          }
          g.strokeStyle = `hsla(${hue},95%,62%,${.10 + k * .015})`; g.lineWidth = (1.4 + (k % 3)) * dpr; g.shadowColor = `hsl(${hue},95%,60%)`; g.shadowBlur = 14 * dpr; g.stroke();
        }
      }
      g.globalCompositeOperation = "source-over"; g.shadowBlur = 0;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  };

  /* ---------- micro-interactions ---------- */
  const fx = $("#fx"), fg = fx.getContext("2d"); let parts = [], running = false;
  const fit = () => { fx.width = innerWidth; fx.height = innerHeight; }; fit(); addEventListener("resize", fit);
  function loop() {
    fg.clearRect(0, 0, fx.width, fx.height);
    parts = parts.filter((p) => p.life > 0);
    for (const p of parts) {
      p.life -= 1; p.x += p.vx; p.y += p.vy; p.vy += p.g || 0; p.vx *= p.drag || 1; p.vy *= p.drag || 1;
      const a = Math.max(0, p.life / p.max); fg.globalAlpha = a;
      if (p.kind === "spark") { fg.strokeStyle = p.c; fg.lineWidth = 2; fg.shadowColor = p.c; fg.shadowBlur = 10; fg.beginPath(); fg.moveTo(p.x, p.y); fg.lineTo(p.x - p.vx * 2.4, p.y - p.vy * 2.4); fg.stroke(); }
      else if (p.kind === "conf") { fg.save(); fg.translate(p.x, p.y); fg.rotate(p.rot += p.vr); fg.fillStyle = p.c; fg.fillRect(-4, -2, 8, 4); fg.restore(); }
      else if (p.kind === "ring") { const r = p.r0 + (1 - a) * p.r1; fg.strokeStyle = p.c; fg.lineWidth = 3 * a + .5; fg.shadowColor = p.c; fg.shadowBlur = 16; fg.beginPath(); fg.arc(p.x, p.y, r, 0, 7); fg.stroke(); }
      else if (p.kind === "glyph") { fg.fillStyle = p.c; fg.font = "700 14px JBMono"; fg.shadowColor = p.c; fg.shadowBlur = 8; fg.fillText(p.t, p.x, p.y); }
    }
    fg.globalAlpha = 1; fg.shadowBlur = 0;
    parts.length ? requestAnimationFrame(loop) : (running = false);
  }
  const go = () => { if (!running) { running = true; requestAnimationFrame(loop); } };
  const centre = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  VC.fx = {
    sparks(x, y, n = 36) { for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, s = 2 + Math.random() * 6; parts.push({ kind: "spark", x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: .12, drag: .965, life: 40 + Math.random() * 25, max: 65, c: VC.waveCss(Math.random() * .4, 65) }); } go(); },
    ring(x, y, color) { for (let i = 0; i < 3; i++) parts.push({ kind: "ring", x, y, vx: 0, vy: 0, r0: 6 + i * 6, r1: 90 + i * 40, life: 34 + i * 8, max: 34 + i * 8, c: color || VC.waveCss(i * .1) }); go(); },
    confetti(x, y, n = 90) { for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (Math.random() - .5) * 2.2, s = 4 + Math.random() * 9; parts.push({ kind: "conf", x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: .28, drag: .985, rot: Math.random() * 6, vr: (Math.random() - .5) * .4, life: 90 + Math.random() * 50, max: 140, c: VC.waveCss(Math.random() * .6, 60) }); } go(); },
    glyphs(x, y, text = "0x") { for (let i = 0; i < 14; i++) parts.push({ kind: "glyph", x: x + (Math.random() - .5) * 120, y, vx: (Math.random() - .5), vy: -1 - Math.random() * 2, life: 60, max: 60, t: Math.random() < .5 ? "0" : "1", c: "#2fd8e6" }); go(); },
    at(el, type = "sparks") { const [x, y] = centre(el); this[type](x, y); },
    shake(el) { el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); },
  };
  document.addEventListener("pointerdown", (e) => {
    const t = e.target.closest(".btn,.tab,.item,.tog,.seg button,.user,.drop,.chain-li"); if (!t) return;
    const r = t.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.1, s = document.createElement("span");
    s.className = "rip"; s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    if (getComputedStyle(t).position === "static") t.style.position = "relative"; t.style.overflow = "hidden";
    t.appendChild(s); setTimeout(() => s.remove(), 700);
    if (t.classList.contains("pri")) VC.fx.sparks(e.clientX, e.clientY, 10);
  });
  VC.toast = (msg, kind = "") => { const t = document.createElement("div"); t.className = "toast " + kind; t.innerHTML = msg; $("#toasts").appendChild(t); setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = 0; setTimeout(() => t.remove(), 400); }, 4600); };
  VC.countUp = (el, to, dur = 900, dec = 0) => { const t0 = performance.now(), from = 0; (function f(t) { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = (from + (to - from) * e).toFixed(dec); if (k < 1) requestAnimationFrame(f); })(t0); };
  VC.modal = (html, wide) => { const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="card ${wide ? "wide" : ""}" role="dialog">${html}</div>`; m.addEventListener("pointerdown", (e) => { if (e.target === m) m.remove(); }); document.body.appendChild(m); m.close = () => m.remove(); return m; };
  VC.check = (cls = "") => `<svg class="big ${cls}" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" stroke-width="3" opacity=".35"/><path class="chk" d="M19 33l9 9 18-21" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  VC.cross = () => `<svg class="big" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" stroke-width="3" opacity=".35"/><path class="chk" d="M22 22l20 20M42 22L22 42" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>`;
  const ICON = { home: "M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0", doc: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6", fp: "M12 11v3a7 7 0 0 1-1 3M8 14a4 4 0 0 1 8 0v1M5 12a7 7 0 0 1 14 0M7.5 19c.7-1.4 1-2.8 1-4.5a3.5 3.5 0 0 1 7 0", book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11", zk: "M12 3l2.4 5.2 5.6.7-4.1 3.9 1 5.6L12 15.6 7.1 18.4l1-5.6L4 8.9l5.6-.7z", wallet: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-3v3M16 13h3", stamp: "M12 3a3 3 0 0 1 3 3c0 2-1 3-1 5h-4c0-2-1-3-1-5a3 3 0 0 1 3-3zM5 15h14v3H5zM4 21h16", shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z", up: "M12 16V4M7 9l5-5 5 5M5 20h14", lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3", scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16", dl: "M12 4v12M7 11l5 5 5-5M5 20h14", link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1", cube: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5", plus: "M12 5v14M5 12h14", x: "M6 6l12 12M18 6L6 18", check: "M5 12l5 5 9-11", cam: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", key: "M15 8a4 4 0 1 1-3.9 5H3v-3h4V8h2.1A4 4 0 0 1 15 8z", gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6 8.5 4 8l-1 3 2 1v2l-2 1 1 3 2-.5L7.5 19l-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z" };
  VC.icon = (n) => `<svg viewBox="0 0 24 24"><path d="${ICON[n] || ICON.cube}"/></svg>`;

  /* ---------- API ---------- */
  VC.S = { token: sessionStorage.getItem("vc.token"), user: null, seed: null, meta: null, stats: null };
  VC.api = async function (path, opt = {}) {
    const h = { ...(opt.headers || {}) }; if (VC.S.token) h.Authorization = "Bearer " + VC.S.token;
    let body = opt.body; if (body && !(body instanceof FormData)) { body = JSON.stringify(body); h["Content-Type"] = "application/json"; }
    const r = await fetch("/api" + path, { method: opt.method || (body ? "POST" : "GET"), headers: h, body });
    if (opt.raw) { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText); return r; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(typeof j.detail === "string" ? j.detail : "Request failed"); e.status = r.status; throw e; }
    return j;
  };
  VC.download = async (path, name) => { const r = await VC.api(path, { raw: true }); const b = await r.blob(); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); };
  VC.sha256File = async (file) => { const buf = await file.arrayBuffer(); const d = await crypto.subtle.digest("SHA-256", buf); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""); };

  /* ---------- self-sovereign wallet: keys are generated, encrypted and used ONLY in the browser ---------- */
  const enc = new TextEncoder(), dec = new TextDecoder(), b64 = (u) => btoa(String.fromCharCode(...u)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function kdf(pw, salt) { const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveKey"]); return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" }, k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]); }
  const WK = (email) => "vc.wallet." + email.toLowerCase();
  VC.wallet = {
    has: (email) => !!localStorage.getItem(WK(email)),
    async create(email, pw) {
      const seed = VCrypto.newSeed(), { pubHex } = VCrypto.keysFromSeed(seed), did = "did:veri:" + pubHex;
      await VC.wallet._store(email, pw, seed, pubHex, did); VC.S.seed = seed; return { seed, pub: pubHex, did };
    },
    async _store(email, pw, seed, pub, did) {
      const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await kdf(pw, salt), seed));
      localStorage.setItem(WK(email), JSON.stringify({ v: 1, did, pub, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
    },
    async unlock(email, pw, raw) {
      const w = JSON.parse(raw || localStorage.getItem(WK(email)) || "null"); if (!w) throw new Error("No wallet key on this device.");
      try { const seed = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(w.iv) }, await kdf(pw, unb64(w.salt)), unb64(w.ct))); VC.S.seed = seed; return w; }
      catch { throw new Error("Wallet password is incorrect."); }
    },
    async importBackup(email, pw, text) { const w = await VC.wallet.unlock(email, pw, text); localStorage.setItem(WK(email), text); return w; },
    backup(email) { const raw = localStorage.getItem(WK(email)); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([raw], { type: "application/json" })); a.download = "verichain-wallet-backup.json"; a.click(); },
    async ensure() {
      if (VC.S.seed) return true; const u = VC.S.user;
      return new Promise((res, rej) => {
        const m = VC.modal(`<h3>${VC.icon("key")} Unlock your wallet</h3><p class="muted small">Your private key lives only in this browser, encrypted with your password. Enter it to sign this action.</p>
          <label class="f">Password</label><input type="password" id="wp" autofocus><div id="we" class="bad small mt8"></div>
          <div class="row mt16"><button class="btn" id="wc">Cancel</button><button class="btn pri" id="wo">Unlock</button></div>`);
        const go = async () => { try { await VC.wallet.unlock(u.email, m.querySelector("#wp").value); m.close(); res(true); } catch (e) { m.querySelector("#we").textContent = e.message; VC.fx.shake(m.firstChild); } };
        m.querySelector("#wo").onclick = go; m.querySelector("#wp").onkeydown = (e) => e.key === "Enter" && go(); m.querySelector("#wc").onclick = () => { m.close(); rej(new Error("Wallet locked")); };
      });
    },
    sign: (msg) => VCrypto.sign(VC.S.seed, msg),
    async tx(type, payload) { await VC.wallet.ensure(); const did = VC.S.user.did, t = { type, payload, signer: did, ts: Math.floor(Date.now() / 1000) }; t.sig = VCrypto.sign(VC.S.seed, VCrypto.canonical({ type: t.type, payload: t.payload, signer: t.signer, ts: t.ts })); return t; },
    signTx(t) { t.sig = VCrypto.sign(VC.S.seed, VCrypto.canonical({ type: t.type, payload: t.payload, signer: t.signer, ts: t.ts })); return t; },
  };

  /* ---------- charts ---------- */
  VC.charts = {
    ring(el, pct, size = 128, w = 11) {
      const keep = el.querySelector(".c")?.outerHTML || "", r = (size - w) / 2, C = 2 * Math.PI * r, id = "g" + Math.random().toString(36).slice(2, 7);
      el.innerHTML = `<svg width="${size}" height="${size}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset=".55" stop-color="#6d7cff"/><stop offset="1" stop-color="#c25cf0"/></linearGradient></defs>
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(130,160,255,.16)" stroke-width="${w}"/>
        <circle class="arc" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="url(#${id})" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" style="transition:stroke-dashoffset 1.4s cubic-bezier(.2,.8,.2,1);filter:drop-shadow(0 0 8px rgba(109,124,255,.7))"/></svg>` + keep;
      requestAnimationFrame(() => requestAnimationFrame(() => (el.querySelector(".arc").style.strokeDashoffset = C * (1 - pct / 100))));
    },
    line(el, data, key = "tx", color = "#2fd8e6") {
      const W = 520, H = 150, p = 24, max = Math.max(1, ...data.map((d) => d[key])), x = (i) => p + (i * (W - 2 * p)) / Math.max(1, data.length - 1), y = (v) => H - p - (v / max) * (H - 2 * p - 8);
      const pts = data.map((d, i) => [x(i), y(d[key])]), path = pts.map((q, i) => (i ? "L" : "M") + q[0] + " " + q[1]).join(" ");
      el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block"><defs><linearGradient id="la" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".45"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
        ${[0, .5, 1].map((f) => `<line x1="${p}" x2="${W - p}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="rgba(130,160,255,.12)"/><text x="4" y="${y(max * f) + 4}" fill="#7184b0" font-size="10">${Math.round(max * f)}</text>`).join("")}
        <path d="${path} L${pts.at(-1)[0]} ${H - p} L${pts[0][0]} ${H - p}Z" fill="url(#la)"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" style="stroke-dasharray:1400;stroke-dashoffset:1400;animation:draw2 1.5s forwards;filter:drop-shadow(0 0 6px ${color})"/>
        ${pts.map((q, i) => `<circle cx="${q[0]}" cy="${q[1]}" r="3.5" fill="#0a1230" stroke="${color}" stroke-width="2"><title>${data[i].day}: ${data[i][key]}</title></circle>`).join("")}
        ${data.filter((_, i) => i % 3 === 0).map((d) => `<text x="${x(data.indexOf(d))}" y="${H - 6}" fill="#7184b0" font-size="10" text-anchor="middle">${d.day.slice(5)}</text>`).join("")}</svg>`;
    },
    donut(el, parts, size = 150) {
      const tot = parts.reduce((s, p) => s + p.v, 0) || 1, r = size / 2 - 14, C = 2 * Math.PI * r; let off = 0;
      el.innerHTML = `<svg width="${size}" height="${size}" style="transform:rotate(-90deg)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(130,160,255,.14)" stroke-width="18"/>` + parts.map((p) => { const l = (p.v / tot) * C, s = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${p.c}" stroke-width="18" stroke-dasharray="${Math.max(0, l - 3)} ${C}" stroke-dashoffset="${-off}" style="filter:drop-shadow(0 0 5px ${p.c})"><title>${p.k}: ${p.v}</title></circle>`; off += l; return s; }).join("") + `</svg>`;
    },
  };
  document.head.insertAdjacentHTML("beforeend", "<style>@keyframes draw2{to{stroke-dashoffset:0}}</style>");

  /* live verification-stream waveform (amplitude reacts to real ledger events) */
  VC.Wave = function (canvas) {
    const g = canvas.getContext("2d"); let amp = .25, raf, dead = false;
    const rs = () => { canvas.width = canvas.clientWidth * 2; canvas.height = canvas.clientHeight * 2; }; rs();
    (function f(t) {
      if (dead || !canvas.isConnected) return; const W = canvas.width, H = canvas.height; g.clearRect(0, 0, W, H); amp += (.22 - amp) * .03;
      const n = 120, bw = W / n;
      for (let i = 0; i < n; i++) { const u = i / n, v = (Math.sin(u * 17 + t / 380) * .5 + Math.sin(u * 41 - t / 210) * .3 + Math.sin(u * 7 + t / 700) * .4) * Math.sin(u * Math.PI) * (.35 + amp), h = Math.abs(v) * H * .85 + 3; g.fillStyle = `hsl(${VC.waveHue(u * .3)},90%,66%)`; g.fillRect(i * bw + 1, H / 2 - h / 2, bw - 3, h); }
      requestAnimationFrame(f);
    })(0);
    return { bump: () => (amp = 1.1), stop: () => (dead = true) };
  };
})();
