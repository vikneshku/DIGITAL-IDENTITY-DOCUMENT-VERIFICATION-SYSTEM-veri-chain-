/* Three.js scenes: live verification globe + 3D block-chain explorer */
(function () {
  const ll = (lat, lon, r) => { const p = (90 - lat) * Math.PI / 180, t = (lon + 180) * Math.PI / 180; return new THREE.Vector3(-r * Math.sin(p) * Math.cos(t), r * Math.cos(p), r * Math.sin(p) * Math.sin(t)); };
  const col = (off, l = .6) => new THREE.Color().setHSL(VC.waveHue(off) / 360, .92, l);
  function boot(canvas) {
    let r; try { r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); } catch (e) { return null; }
    r.setPixelRatio(Math.min(devicePixelRatio, 2)); return r;
  }
  function fitter(r, cam, canvas) {
    const f = () => { const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    f(); const ro = new ResizeObserver(f); ro.observe(canvas); return ro;
  }

  VC.Globe = function (canvas, validators = 5) {
    const r = boot(canvas); if (!r) { canvas.parentElement.insertAdjacentHTML("beforeend", '<div class="muted small center" style="padding:40px">WebGL is not available in this browser.</div>'); return { pulse() {}, stop() {} }; }
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, .1, 100); cam.position.set(0, .1, 5.3);
    const ro = fitter(r, cam, canvas), root = new THREE.Group(); scene.add(root);
    const R = 1.5;
    // dotted land from Natural Earth (world-atlas) rasterised at build time
    const lp = window.LAND_POINTS || [], pos = new Float32Array(lp.length * 3);
    lp.forEach(([la, lo], i) => ll(la, lo, R).toArray(pos, i * 3));
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const landMat = new THREE.PointsMaterial({ size: .05, sizeAttenuation: true, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const land = new THREE.Points(g, landMat); land.renderOrder = 2; root.add(land);
    const core = new THREE.Mesh(new THREE.SphereGeometry(R * .985, 48, 32), new THREE.MeshBasicMaterial({ color: 0x07163a, transparent: true, opacity: .9 })); core.renderOrder = -2; core.material.depthWrite = false; core.material.opacity = 1; root.add(core);
    const grid = new THREE.Mesh(new THREE.SphereGeometry(R * 1.002, 30, 18), new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: .035 })); grid.renderOrder = -1; root.add(grid);
    const atm = new THREE.Mesh(new THREE.SphereGeometry(R * 1.16, 48, 32), new THREE.ShaderMaterial({
      transparent: true, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, uniforms: { c: { value: new THREE.Color(0x2fd8e6) } },
      vertexShader: "varying vec3 n;void main(){n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: "uniform vec3 c;varying vec3 n;void main(){float i=pow(.72-dot(n,vec3(0,0,1.)),3.);gl_FragColor=vec4(c,1.)*i*1.6;}" })); atm.renderOrder = -5; scene.add(atm);
    // validator nodes: wireframe cubes with solid cores, orbiting the globe
    const nodes = [];
    for (let i = 0; i < validators; i++) {
      const a = (i / validators) * Math.PI * 2, grp = new THREE.Group();
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(.34, .34, .34)), new THREE.LineBasicMaterial({ transparent: true, opacity: .95 }));
      const solid = new THREE.Mesh(new THREE.BoxGeometry(.24, .24, .24), new THREE.MeshBasicMaterial({ transparent: true, opacity: .35 }));
      grp.add(edges, solid); grp.userData = { a, edges, solid, rad: 2.55 + (i % 2) * .25, yo: Math.sin(i * 2.1) * .9, pulse: 0 };
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ transparent: true, opacity: .45 }));
      grp.userData.line = line; scene.add(line); root.add(grp); nodes.push(grp);
    }
    // flowing cryptographic data ribbons
    const N = 520, rp = new Float32Array(N * 3), rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.BufferAttribute(rp, 3));
    const rib = new THREE.Points(rg, new THREE.PointsMaterial({ size: .035, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(rib);
    const pulses = [], rings = [];
    const sph = new THREE.SphereGeometry(.05, 8, 8);
    let stop = false, t0 = performance.now(), drag = 0, down = false, lx = 0;
    canvas.addEventListener("pointerdown", (e) => { down = true; lx = e.clientX; }); addEventListener("pointerup", () => (down = false));
    addEventListener("pointermove", (e) => { if (down) { drag += (e.clientX - lx) * .008; lx = e.clientX; } });
    (function frame() {
      if (stop || !canvas.isConnected) { r.dispose(); ro.disconnect(); return; }
      const t = (performance.now() - t0) / 1000, c0 = col(0), c1 = col(.25), c2 = col(.5);
      root.rotation.y = t * .12 + drag; land.material.color.copy(c0); grid.material.color.copy(c1); atm.material.uniforms.c.value.copy(c0);
      nodes.forEach((n, i) => {
        const u = n.userData, a = u.a + t * .18, p = new THREE.Vector3(Math.cos(a) * u.rad, u.yo + Math.sin(t * .8 + i) * .12, Math.sin(a) * u.rad * .75);
        n.position.copy(p); n.rotation.x = t * .6 + i; n.rotation.y = t * .8; const k = 1 + u.pulse * .6; n.scale.setScalar(k); u.pulse *= .94;
        const c = i % 2 ? c1 : c2; u.edges.material.color.copy(c); u.solid.material.color.copy(c);
        const wp = n.getWorldPosition(new THREE.Vector3()); u.line.geometry.setFromPoints([wp, new THREE.Vector3(0, 0, 0)]); u.line.material.color.copy(c);
      });
      const pa = rg.attributes.position.array;
      for (let i = 0; i < N; i++) { const u = (i / N + t * .05) % 1, k = i % 3, x = (u - .5) * 8.4, y = Math.sin(u * 9 + k * 2.1 + t) * (.5 + k * .28) - .1 + k * .1, z = Math.cos(u * 7 + k + t * .7) * .9 + 1.4; pa[i * 3] = x; pa[i * 3 + 1] = y; pa[i * 3 + 2] = z; }
      rg.attributes.position.needsUpdate = true; rib.material.color.copy(c2);
      for (const p of pulses) { p.k += .018; const a = p.from.getWorldPosition(new THREE.Vector3()); p.m.position.lerpVectors(a, new THREE.Vector3(), Math.min(1, p.k)); p.m.material.color.copy(c0); if (p.k >= 1 && !p.done) { p.done = true; rings.push({ m: new THREE.Mesh(new THREE.RingGeometry(R * 1.01, R * 1.03, 64), new THREE.MeshBasicMaterial({ transparent: true, opacity: .9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })), s: 1 }); rings.at(-1).m.lookAt(cam.position); scene.add(rings.at(-1).m); scene.remove(p.m); } }
      for (const q of rings) { q.s += .035; q.m.scale.setScalar(q.s); q.m.material.opacity = Math.max(0, 1 - (q.s - 1) * 1.8); q.m.material.color.copy(c0); if (q.m.material.opacity <= 0 && !q.gone) { q.gone = true; scene.remove(q.m); } }
      r.render(scene, cam); requestAnimationFrame(frame);
    })();
    return {
      pulse() { const from = nodes[Math.floor(Math.random() * nodes.length)]; from.userData.pulse = 1; const m = new THREE.Mesh(sph, new THREE.MeshBasicMaterial({ color: 0xffffff })); scene.add(m); pulses.push({ m, from, k: 0 }); },
      stop() { stop = true; },
    };
  };

  VC.Chain3D = function (canvas, onPick) {
    const r = boot(canvas); if (!r) return { set() {}, stop() {} };
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(42, 1, .1, 200), ro = fitter(r, cam, canvas), root = new THREE.Group(); scene.add(root);
    const cubes = [], link = new THREE.Group(); root.add(link);
    const TYPE_COL = { REGISTER_DID: 0x2fd8e6, SET_ISSUER: 0xfbbf24, ISSUE: 0x34d399, REVOKE: 0xfb5d6d, ANCHOR_BIOMETRIC: 0xe04fd8, GENESIS: 0x8b5cf6 };
    let stop = false, ry = -.35, rx = .28, down = false, lx = 0, ly = 0, moved = 0, bad = new Set(), hover = null, zoom = 11;
    const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
    canvas.addEventListener("pointerdown", (e) => { down = true; lx = e.clientX; ly = e.clientY; moved = 0; });
    addEventListener("pointerup", (e) => { if (down && moved < 5) { const b = pick(e); if (b) onPick(b.userData.h); } down = false; });
    addEventListener("pointermove", (e) => { if (down) { moved += Math.abs(e.clientX - lx) + Math.abs(e.clientY - ly); ry += (e.clientX - lx) * .008; rx = Math.max(-.2, Math.min(.9, rx + (e.clientY - ly) * .005)); lx = e.clientX; ly = e.clientY; } else { const b = pick(e); hover = b; canvas.style.cursor = b ? "pointer" : "grab"; } });
    canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom = Math.max(5, Math.min(22, zoom + e.deltaY * .01)); }, { passive: false });
    function pick(e) { const b = canvas.getBoundingClientRect(); mouse.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1); ray.setFromCamera(mouse, cam); const h = ray.intersectObjects(cubes.map((c) => c.userData.solid)); return h.length ? h[0].object.parent : null; }
    (function frame() {
      if (stop || !canvas.isConnected) { r.dispose(); ro.disconnect(); return; }
      const t = performance.now() / 1000; root.rotation.y += (ry - root.rotation.y) * .08; root.rotation.x += (rx - root.rotation.x) * .08;
      cam.position.z += (zoom - cam.position.z) * .08;
      cubes.forEach((c, i) => { const u = c.userData, base = bad.has(u.h) ? 0xfb5d6d : u.color, hv = hover === c ? 1.25 : 1; c.rotation.y = t * .4 + i; c.scale.setScalar(c.scale.x + (hv * (1 + .05 * Math.sin(t * 2 + i)) - c.scale.x) * .15); u.edges.material.color.setHex(base); u.solid.material.color.setHex(base); });
      link.children.forEach((l, i) => { l.material.color.copy(col(i * .04)); });
      r.render(scene, cam); requestAnimationFrame(frame);
    })();
    return {
      set(blocks, badHeights = []) { // blocks ascending
        bad = new Set(badHeights); cubes.forEach((c) => root.remove(c)); cubes.length = 0; link.clear();
        const n = blocks.length, per = 9; let prev = null; zoom = Math.max(5.5, Math.min(13, 3.2 + Math.min(n, per) * 1.05));
        blocks.forEach((b, i) => {
          const type = b.txs[0]?.type || "GENESIS", color = TYPE_COL[type] || 0x2fd8e6, g = new THREE.Group();
          const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(.9, .9, .9)), new THREE.LineBasicMaterial({ color }));
          const solid = new THREE.Mesh(new THREE.BoxGeometry(.66, .66, .66), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .32 }));
          g.add(edges, solid); const k = i % per, row = Math.floor(i / per), dir = row % 2 ? -1 : 1;
          g.position.set((dir === 1 ? k : per - 1 - k) * 1.6 - (per - 1) * .8, -row * 1.7 + Math.min(n, per * 4) / per * .6, Math.sin(i * .6) * .5);
          g.userData = { h: b.height, edges, solid, color }; root.add(g); cubes.push(g);
          if (prev) { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([prev.position, g.position]), new THREE.LineBasicMaterial({ transparent: true, opacity: .7 })); link.add(l); } prev = g;
        });
      },
      stop() { stop = true; },
    };
  };
})();
