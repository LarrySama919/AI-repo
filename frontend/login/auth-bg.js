// Auth background: a rainy pane of frosted glass in front of a soft garden.
// Layers, back to front:
//   1. Scene: drifting colour pools (mint, sage, peach, cream) and large leaf
//      silhouettes that sway, drawn small and scaled up so they stay soft.
//   2. Frost: a heavily blurred, lightened copy of the scene, kept in a mask.
//      Sliding drops and the cursor wipe the frost away; it slowly fogs back.
//   3. Beads: fine condensation that builds up over time and is cleared by
//      drops running through it.
//   4. Drops: grow while they cling, then slide down in stops and starts,
//      merge when they touch, leave small beads behind, and act as tiny lenses
//      that show the scene upside down.
//   5. A slow light sheen and a soft vignette.
// window.authBg.pulse("ok" | "error"): ok sends a run of fresh drops down the
// glass with a mint tint; error shakes every drop loose with a clay tint.
// The wave PNGs sit above this canvas and do not move.
(() => {
  const canvas = document.querySelector(".auth-bg-canvas");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;
  const SCENE_SCALE = 4; // scene buffer is 1/4 of the page size
  const BLUR_SCALE = 10; // frost buffer is 1/10
  const MASK_SCALE = 2; // frost mask is 1/2

  const MINT = [143, 214, 160];
  const CLAY = [236, 132, 108];

  const makeCanvas = () => document.createElement("canvas");
  const scene = makeCanvas(), sctx = scene.getContext("2d");
  const blur = makeCanvas(), bctx = blur.getContext("2d");
  const mask = makeCanvas(), mctx = mask.getContext("2d");
  const frost = makeCanvas(), fctx = frost.getContext("2d");
  const beads = makeCanvas(), dctx = beads.getContext("2d");
  const canFilter = "filter" in bctx;

  let w = 0, h = 0, dpr = 1;
  let raf = 0, running = false, last = 0, clock = 0, refog = 0;
  let pools = [], leaves = [], drops = [];
  let grain = null;
  const tint = { color: MINT, amount: 0 };
  const rings = [];
  const pointer = { x: null, y: null };

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const rgba = ([r, g, b], a) => `rgba(${r}, ${g}, ${b}, ${a})`;

  // ---------- Scene ----------
  const LEAF = new Path2D("M0 12 C-9 4 -9 -6 0 -12 C9 -6 9 4 0 12 Z");
  const RIB = new Path2D("M0 12 L0 -10 M0 4 L-5 -1 M0 4 L5 -1 M0 -2 L-4 -6 M0 -2 L4 -6");

  function makeScene() {
    const big = Math.max(w, h);
    pools = [
      { c: [143, 214, 160], a: 0.55, r: 0.42, fx: 0.15, fy: 0.25 },
      { c: [242, 186, 160], a: 0.5, r: 0.36, fx: 0.85, fy: 0.2 },
      { c: [246, 238, 220], a: 0.4, r: 0.3, fx: 0.62, fy: 0.55 },
      { c: [96, 160, 138], a: 0.6, r: 0.45, fx: 0.3, fy: 0.85 },
      { c: [190, 220, 180], a: 0.45, r: 0.34, fx: 0.9, fy: 0.78 },
      { c: [240, 200, 140], a: 0.35, r: 0.25, fx: 0.45, fy: 0.12 },
    ].map((p) => ({
      ...p, r: p.r * big,
      ax: rand(0.06, 0.14), ay: rand(0.05, 0.12),
      sx: rand(0.03, 0.07), sy: rand(0.03, 0.07), ph: rand(0, TAU),
    }));
    // leaves reaching in from the edges, like a plant behind a window
    const spots = [
      [0.02, 0.95, -0.5], [0.12, 1.05, -0.15], [-0.03, 0.55, -1.1],
      [0.98, 0.05, 2.5], [1.04, 0.35, 2.0], [0.9, 1.05, 0.4],
      [0.55, 1.08, 0.1], [0.35, -0.05, 3.0],
    ];
    leaves = spots.map(([fx, fy, rot]) => ({
      fx, fy, rot: rot + rand(-0.2, 0.2),
      size: rand(0.22, 0.38) * big,
      dark: Math.random() < 0.65,
      sway: rand(0.03, 0.07), sp: rand(0.25, 0.5), ph: rand(0, TAU),
    }));
  }

  function drawScene() {
    const sw = scene.width, sh = scene.height, k = 1 / SCENE_SCALE;
    const g = sctx.createLinearGradient(0, 0, sw * 0.3, sh);
    g.addColorStop(0, "#35594b");
    g.addColorStop(1, "#203c33");
    sctx.globalCompositeOperation = "source-over";
    sctx.fillStyle = g;
    sctx.fillRect(0, 0, sw, sh);

    sctx.globalCompositeOperation = "lighter";
    for (const p of pools) {
      const x = (p.fx + Math.sin(clock * p.sx + p.ph) * p.ax) * w * k;
      const y = (p.fy + Math.cos(clock * p.sy + p.ph) * p.ay) * h * k;
      const r = p.r * k;
      const rg = sctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, rgba(p.c, p.a * 0.9));
      rg.addColorStop(1, rgba(p.c, 0));
      sctx.fillStyle = rg;
      sctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    sctx.globalCompositeOperation = "source-over";

    for (const l of leaves) {
      const s = (l.size * k) / 24;
      sctx.save();
      sctx.translate(l.fx * w * k, l.fy * h * k);
      sctx.rotate(l.rot + Math.sin(clock * l.sp + l.ph) * l.sway);
      sctx.scale(s, s);
      sctx.translate(0, -12); // pivot at the stem end
      sctx.fillStyle = l.dark ? "rgba(22, 48, 38, 0.82)" : "rgba(78, 128, 102, 0.75)";
      sctx.fill(LEAF);
      sctx.strokeStyle = l.dark ? "rgba(70, 110, 90, 0.5)" : "rgba(170, 210, 180, 0.45)";
      sctx.lineWidth = 0.5;
      sctx.stroke(RIB);
      sctx.restore();
    }

    // frost copy: smaller and blurred
    bctx.clearRect(0, 0, blur.width, blur.height);
    if (canFilter) bctx.filter = "blur(2px)";
    bctx.drawImage(scene, 0, 0, blur.width, blur.height);
    if (canFilter) bctx.filter = "none";
  }

  // ---------- Glass: mask and beads ----------
  function wipe(x, y, r, strength = 1) {
    const mx = x / MASK_SCALE, my = y / MASK_SCALE, mr = r / MASK_SCALE;
    const g = mctx.createRadialGradient(mx, my, 0, mx, my, mr);
    g.addColorStop(0, `rgba(0, 0, 0, ${strength})`);
    g.addColorStop(0.55, `rgba(0, 0, 0, ${strength * 0.9})`);
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    mctx.globalCompositeOperation = "destination-out";
    mctx.fillStyle = g;
    mctx.beginPath(); mctx.arc(mx, my, mr, 0, TAU); mctx.fill();
    mctx.globalCompositeOperation = "source-over";

    dctx.globalCompositeOperation = "destination-out";
    dctx.fillStyle = "#000";
    dctx.beginPath(); dctx.arc(x, y, r * 0.9, 0, TAU); dctx.fill();
    dctx.globalCompositeOperation = "source-over";
  }

  function drawBead(x, y, r) {
    dctx.fillStyle = "rgba(10, 30, 22, 0.3)";
    dctx.beginPath(); dctx.arc(x, y + r * 0.35, r, 0, TAU); dctx.fill();
    const g = dctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(235, 245, 236, 0.06)");
    g.addColorStop(0.8, "rgba(235, 245, 236, 0.22)");
    g.addColorStop(1, "rgba(235, 245, 236, 0.55)");
    dctx.fillStyle = g;
    dctx.beginPath(); dctx.arc(x, y, r, 0, TAU); dctx.fill();
    if (r > 1) {
      dctx.fillStyle = "rgba(255, 255, 255, 0.75)";
      dctx.beginPath(); dctx.arc(x - r * 0.35, y - r * 0.4, r * 0.3, 0, TAU); dctx.fill();
    }
  }

  function sprinkle(n) {
    for (let i = 0; i < n; i++) {
      const r = Math.random() < 0.85 ? rand(0.5, 1.6) : rand(1.6, 3);
      drawBead(rand(0, w), rand(0, h), r);
    }
  }

  // ---------- Drops ----------
  function makeDrop(x = rand(0, w), y = rand(-20, h * 0.9), r = rand(3, 9)) {
    return { x, y, r, vy: 0, vx: 0, sliding: false, hold: rand(0.5, 6), trail: 0, seed: rand(0, TAU), grow: rand(0.15, 0.5) };
  }

  function dropTarget() { return Math.round(Math.min(70, Math.max(24, (w * h) / 22000))); }

  function updateDrop(d, dt) {
    if (!d.sliding) {
      d.r = Math.min(18, d.r + d.grow * dt);
      d.hold -= dt;
      if (d.hold <= 0 && d.r > 7) { d.sliding = true; d.vy = 0; }
      return;
    }
    const terminal = 40 + d.r * 22;
    d.vy += (terminal - d.vy) * Math.min(1, dt * 1.6);
    const px = d.x, py = d.y;
    d.y += d.vy * dt;
    d.x += Math.sin(clock * 3 + d.seed + d.y * 0.04) * d.r * 0.6 * dt;

    // clear a streak behind the drop
    const dist = Math.hypot(d.x - px, d.y - py);
    const step = Math.max(1.5, d.r * 0.5);
    for (let s = 0; s <= dist; s += step) {
      const t = dist ? s / dist : 0;
      wipe(px + (d.x - px) * t, py + (d.y - py) * t - d.r * 0.4, d.r * 0.85);
    }
    // leave little beads in the trail and lose a bit of water
    d.trail += dist;
    if (d.trail > d.r * 1.6) {
      d.trail = 0;
      if (Math.random() < 0.6) {
        drawBead(px + rand(-1, 1), py - d.r * rand(0.6, 1.4), d.r * rand(0.18, 0.32));
        d.r *= 0.985;
      }
    }
    // stick now and then (small drops more often)
    if (Math.random() < dt * 0.9 * (6 / d.r)) { d.sliding = false; d.hold = rand(0.3, 2.5); }
    if (d.r < 3) d.sliding = false;
  }

  function mergeDrops() {
    for (let i = 0; i < drops.length; i++) {
      const a = drops[i];
      for (let j = i + 1; j < drops.length; j++) {
        const b = drops[j];
        if (Math.abs(a.x - b.x) > a.r + b.r || Math.abs(a.y - b.y) > a.r + b.r) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 0.8) {
          const [big, small] = a.r >= b.r ? [a, b] : [b, a];
          big.r = Math.min(20, Math.sqrt(big.r * big.r + small.r * small.r));
          big.sliding = big.sliding || small.sliding || big.r > 9;
          small.dead = true;
        }
      }
    }
    drops = drops.filter((d) => !d.dead);
  }

  function drawDrop(d) {
    const stretch = d.sliding ? Math.min(1, d.vy / 260) : 0;
    const rx = d.r * (1 - 0.1 * stretch), ry = d.r * (1 + 0.32 * stretch);
    const x = d.x, y = d.y;

    ctx.fillStyle = "rgba(6, 20, 14, 0.42)";
    ctx.beginPath(); ctx.ellipse(x, y + ry * 0.22, rx * 1.04, ry * 1.04, 0, 0, TAU); ctx.fill();

    // lens: the scene behind, magnified and upside down
    ctx.save();
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.clip();
    const span = d.r * 3;
    let sx = (x - span) / SCENE_SCALE, sy = (y - span) / SCENE_SCALE;
    const ss = (span * 2) / SCENE_SCALE;
    sx = Math.max(0, Math.min(scene.width - ss, sx));
    sy = Math.max(0, Math.min(scene.height - ss, sy));
    ctx.translate(x, y);
    ctx.scale(1, -1);
    ctx.drawImage(scene, sx, sy, ss, ss, -rx, -ry, rx * 2, ry * 2);
    ctx.restore();

    // depth: darker rim, light pooled at the bottom, bright glint top-left
    const shade = ctx.createRadialGradient(x - rx * 0.2, y - ry * 0.25, 0, x, y, Math.max(rx, ry));
    shade.addColorStop(0, "rgba(255, 255, 255, 0.12)");
    shade.addColorStop(0.7, "rgba(255, 255, 255, 0)");
    shade.addColorStop(1, "rgba(6, 20, 14, 0.35)");
    ctx.fillStyle = shade;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = Math.max(0.8, d.r * 0.12);
    ctx.beginPath(); ctx.ellipse(x, y, rx * 0.82, ry * 0.82, 0, Math.PI * 0.2, Math.PI * 0.8); ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.beginPath(); ctx.ellipse(x - rx * 0.36, y - ry * 0.44, rx * 0.26, ry * 0.16, -0.5, 0, TAU); ctx.fill();
  }

  // ---------- Frame ----------
  function draw() {
    drawScene();

    // frost = blurred scene, lightened, kept only where the mask is fogged
    fctx.globalCompositeOperation = "source-over";
    fctx.clearRect(0, 0, frost.width, frost.height);
    fctx.drawImage(mask, 0, 0);
    fctx.globalCompositeOperation = "source-in";
    fctx.drawImage(blur, 0, 0, frost.width, frost.height);
    fctx.globalCompositeOperation = "source-atop";
    fctx.fillStyle = "rgba(226, 240, 230, 0.12)";
    fctx.fillRect(0, 0, frost.width, frost.height);
    if (tint.amount > 0.01) {
      fctx.fillStyle = rgba(tint.color, 0.3 * tint.amount);
      fctx.fillRect(0, 0, frost.width, frost.height);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(scene, 0, 0, w, h); // the clear view
    ctx.drawImage(frost, 0, 0, w, h);
    if (grain) {
      ctx.globalAlpha = 0.035;
      ctx.fillStyle = grain;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.drawImage(beads, 0, 0, w, h);
    for (const d of drops) drawDrop(d);

    // slow sheen across the glass
    const band = ((clock * 0.04) % 1.8) - 0.4;
    const sg = ctx.createLinearGradient(w * band, 0, w * (band + 0.5), h);
    sg.addColorStop(0, "rgba(255, 255, 255, 0)");
    sg.addColorStop(0.5, "rgba(255, 255, 255, 0.07)");
    sg.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, w, h);

    for (const r of rings) {
      const k = r.age / r.life;
      ctx.strokeStyle = rgba(r.color, (1 - k) * 0.5);
      ctx.lineWidth = 2 * (1 - k) + 0.5;
      ctx.beginPath(); ctx.arc(r.x, r.y, 60 + k * Math.max(w, h) * 0.6, 0, TAU); ctx.stroke();
    }

    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    vg.addColorStop(0, "rgba(10, 26, 20, 0)");
    vg.addColorStop(1, "rgba(10, 26, 20, 0.35)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  function update(dt) {
    clock += dt;
    for (const d of drops) updateDrop(d, dt);
    mergeDrops();
    drops = drops.filter((d) => d.y - d.r * 2 < h);
    while (drops.length < dropTarget()) drops.push(makeDrop());

    // the glass slowly fogs back up and new condensation forms
    refog += dt;
    if (refog > 0.2) {
      refog = 0;
      mctx.fillStyle = "rgba(255, 255, 255, 0.025)";
      mctx.fillRect(0, 0, mask.width, mask.height);
    }
    sprinkle(Math.round((w * h * dt) / 70000) || (Math.random() < 0.3 ? 1 : 0));

    for (let i = rings.length - 1; i >= 0; i--) {
      rings[i].age += dt;
      if (rings[i].age > rings[i].life) rings.splice(i, 1);
    }
    tint.amount *= Math.pow(0.25, dt);
  }

  function frame(t) {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    if (dt) update(dt);
    draw();
    if (running) raf = requestAnimationFrame(frame);
  }

  function play() {
    if (reduced || running) return;
    running = true;
    last = 0;
    raf = requestAnimationFrame(frame);
  }
  function pause() {
    running = false;
    cancelAnimationFrame(raf);
  }

  function makeGrain() {
    const g = makeCanvas();
    g.width = g.height = 128;
    const gx = g.getContext("2d");
    const img = gx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    gx.putImageData(img, 0, 0);
    return ctx.createPattern(g, "repeat");
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    scene.width = Math.ceil(w / SCENE_SCALE); scene.height = Math.ceil(h / SCENE_SCALE);
    blur.width = Math.ceil(w / BLUR_SCALE); blur.height = Math.ceil(h / BLUR_SCALE);
    mask.width = frost.width = Math.ceil(w / MASK_SCALE);
    mask.height = frost.height = Math.ceil(h / MASK_SCALE);
    beads.width = w; beads.height = h;

    mctx.fillStyle = "#fff";
    mctx.fillRect(0, 0, mask.width, mask.height);
    dctx.clearRect(0, 0, w, h);
    sprinkle(Math.round((w * h) / 900));
    makeScene();
    drops = Array.from({ length: dropTarget() }, () => makeDrop());
    if (!grain) grain = makeGrain();

    // start mid-shower: some drops already running, then settle a few
    // seconds unseen so the glass has streaks from the first frame
    for (const d of drops) {
      if (Math.random() < 0.45) { d.r = rand(8, 15); d.sliding = true; d.vy = rand(40, 160); }
    }
    for (let i = 0, n = reduced ? 150 : 45; i < n; i++) update(1 / 30);
    if (!running) draw();
  }

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 120);
  });
  // the cursor wipes the frost like a finger on a window
  window.addEventListener("pointermove", (e) => {
    if (reduced) return;
    const x = e.clientX, y = e.clientY;
    if (pointer.x !== null) {
      const dist = Math.hypot(x - pointer.x, y - pointer.y);
      if (dist < 200) {
        for (let s = 0; s <= dist; s += 8) {
          const t = dist ? s / dist : 0;
          wipe(pointer.x + (x - pointer.x) * t, pointer.y + (y - pointer.y) * t, 26, 0.5);
        }
      }
    }
    pointer.x = x; pointer.y = y;
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => { pointer.x = pointer.y = null; });
  document.addEventListener("visibilitychange", () => (document.hidden ? pause() : play()));

  window.authBg = {
    pulse(kind) {
      if (reduced) return;
      const error = kind === "error";
      tint.color = error ? CLAY : MINT;
      tint.amount = 1;
      const card = document.querySelector(".auth-panel");
      const rect = card ? card.getBoundingClientRect() : { left: w / 2, top: h / 2, width: 0, height: 0 };
      rings.push({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, age: 0, life: 1.6, color: tint.color });
      if (error) {
        // shake every drop loose
        for (const d of drops) { d.sliding = true; d.vy = rand(80, 200); d.x += rand(-3, 3); }
      } else {
        // a run of fresh drops along the top
        for (let i = 0; i < 14; i++) {
          const d = makeDrop(rand(0, w), rand(-10, h * 0.2), rand(7, 12));
          d.sliding = true; d.vy = rand(60, 160);
          drops.push(d);
        }
      }
    },
  };

  resize();
  play();
})();
