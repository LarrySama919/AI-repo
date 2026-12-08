// Intro loader: canvas background, mascot runs along the progress track, waves when loading is done.
(() => {
  const root = document.documentElement;
  const intro = document.querySelector("#landing-intro");
  if (!root.classList.contains("landing-intro-pending") || !intro) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s) => intro.querySelector(s);

  // ── Canvas backdrop: drifting colour blobs, constellation, periodic scan beam ──
  const cv = $("#intro-canvas");
  const ctx = cv.getContext("2d");
  let w = 0, h = 0, dpr = 1, pts = [], mx = -999, my = -999, raf = 0, t0 = performance.now(), alive = true, burst = [];
  const blobs = [
    { c: "159,207,154", r: .42, sx: .13, sy: .17, ox: .25, oy: .3 },
    { c: "232,184,120", r: .34, sx: .1, sy: .14, ox: .75, oy: .7 },
    { c: "204,121,95", r: .28, sx: .16, sy: .11, ox: .8, oy: .2 },
  ];
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    w = innerWidth; h = innerHeight;
    cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pts = Array.from({ length: Math.min(70, Math.round((w * h) / 20000)) }, () => ({
      x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .4, vy: (Math.random() - .5) * .4, r: Math.random() * 1.8 + .7,
    }));
  };
  const draw = (now) => {
    if (!alive) return;
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, w, h);
    blobs.forEach((b, i) => {
      const x = (b.ox + Math.sin(t * b.sx + i) * .12) * w, y = (b.oy + Math.cos(t * b.sy + i * 2) * .12) * h, r = b.r * Math.max(w, h);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${b.c},.28)`); g.addColorStop(1, `rgba(${b.c},0)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });
    // scan beam sweeping top to bottom, like the face scan on the page
    const beam = ((t * .12) % 1.6 - .3) * h;
    const bg = ctx.createLinearGradient(0, beam - 70, 0, beam + 70);
    bg.addColorStop(0, "rgba(47,122,82,0)"); bg.addColorStop(.5, "rgba(47,122,82,.09)"); bg.addColorStop(1, "rgba(47,122,82,0)");
    ctx.fillStyle = bg; ctx.fillRect(0, beam - 70, w, 140);
    ctx.fillStyle = "rgba(47,122,82,.25)"; ctx.fillRect(0, beam, w, 1);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], dx = p.x - mx, dy = p.y - my, d = Math.hypot(dx, dy);
      if (d < 160) { p.vx += (dx / d) * .06; p.vy += (dy / d) * .06; }
      p.vx *= .985; p.vy *= .985; p.x += p.vx; p.y += p.vy;
      if (p.x < -10) p.x = w + 10; if (p.x > w + 10) p.x = -10;
      if (p.y < -10) p.y = h + 10; if (p.y > h + 10) p.y = -10;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fillStyle = "rgba(47,122,82,.5)"; ctx.fill();
      for (let j = i + 1; j < pts.length; j++) {
        const q = pts[j], l = Math.hypot(p.x - q.x, p.y - q.y);
        if (l < 120) { ctx.strokeStyle = `rgba(47,122,82,${(1 - l / 120) * .2})`; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
      }
    }
    // celebration burst
    burst = burst.filter((b) => b.life > 0);
    burst.forEach((b) => {
      b.x += b.vx; b.y += b.vy; b.vy += .12; b.vx *= .99; b.life -= 1; b.rot += b.vr;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot); ctx.globalAlpha = Math.max(0, b.life / b.max);
      ctx.fillStyle = b.c; ctx.fillRect(-b.s, -b.s / 2, b.s * 2, b.s); ctx.restore();
    });
    raf = requestAnimationFrame(draw);
  };
  size();
  addEventListener("resize", size);
  addEventListener("pointermove", (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });
  if (reduce) { draw(t0); cancelAnimationFrame(raf); } else raf = requestAnimationFrame(draw);
  const stopCanvas = () => { alive = false; cancelAnimationFrame(raf); };
  const confetti = (x, y) => {
    const cols = ["#2f7a52", "#9fcf9a", "#e8b878", "#cc795f", "#324f43"];
    for (let i = 0; i < 70; i++) {
      const a = -Math.PI / 2 + (Math.random() - .5) * 2.2, v = 4 + Math.random() * 7;
      burst.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, s: 3 + Math.random() * 4, c: cols[i % cols.length], life: 90 + Math.random() * 50, max: 140, rot: Math.random() * 6, vr: (Math.random() - .5) * .3 });
    }
  };

  // ── Mascot: sprite sheets drawn on a canvas ───────────────────────────
  const mascotEl = $(".intro-mascot"), mc = mascotEl.querySelector("canvas"), mctx = mc.getContext("2d");
  mc.width = 160 * 2; mc.height = 198 * 2;
  const run = new Image(), wave = new Image(), hello = $(".intro-hello img");
  run.src = new URL("../User/assets/skinwise-nav-pet-right-sheet.png", document.baseURI).href;
  wave.src = new URL("assets/intro-wave-sheet.png", document.baseURI).href;
  const RUN = Array.from({ length: 22 }, (_, i) => i); // leaning, bouncing frames
  const WAVE_N = 34, WAVE_COLS = 9;
  let mode = "run", fi = 0, last = 0;
  const drawFrame = (img, col, row) => {
    mctx.clearRect(0, 0, mc.width, mc.height);
    mctx.drawImage(img, col * 160, row * 198, 160, 198, 0, 0, mc.width, mc.height);
  };
  const stepSprite = (now) => {
    if (!alive) return;
    if (now - last > (mode === "run" ? 42 : 55)) {
      last = now;
      if (mode === "run" && run.complete) { const f = RUN[fi++ % RUN.length]; drawFrame(run, f % 10, Math.floor(f / 10)); }
      else if (mode === "wave" && wave.complete) {
        const n = fi++ % (WAVE_N * 2 - 2), f = n < WAVE_N ? n : WAVE_N * 2 - 2 - n; // ping-pong
        drawFrame(wave, f % WAVE_COLS, Math.floor(f / WAVE_COLS));
      }
    }
    requestAnimationFrame(stepSprite);
  };
  requestAnimationFrame(stepSprite);

  // ── Progress (real asset loading, eased, with a minimum run time) ─────
  const fill = $(".intro-fill"), pct = $(".intro-pct"), label = $(".intro-label"), track = $(".intro-track"), runner = $(".intro-runner"), bubble = $(".intro-hello");
  const things = [run, wave, hello];
  let loaded = 0;
  const done = () => { loaded++; };
  things.forEach((im) => (im.complete && im.naturalWidth ? done() : (im.addEventListener("load", done, { once: true }), im.addEventListener("error", done, { once: true }))));
  const pageLoaded = new Promise((r) => (document.readyState === "complete" ? r() : addEventListener("load", r, { once: true })));
  pageLoaded.then(() => { loaded += 2; });
  const fontsReady = (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { loaded += 1; });
  const total = things.length + 3;
  const MIN_MS = reduce ? 500 : 3400;

  const state = { p: 0 };
  let waving = false, resolveDone, finished = false;
  const donePromise = new Promise((r) => (resolveDone = r));
  const startedAt = performance.now();
  const setP = (p) => {
    const trackW = track.clientWidth;
    fill.style.transform = `scaleX(${p})`;
    mascotEl.style.left = `${p * trackW}px`;
    pct.textContent = `${Math.round(p * 100)}%`;
  };

  const celebrate = () => {
    if (waving || finished) return;
    waving = true; mode = "wave"; fi = 0;
    label.textContent = "Ready";
    const r = mascotEl.getBoundingClientRect();
    confetti(r.left + r.width / 2, r.top + 10);
    if (window.gsap && !reduce) {
      gsap.fromTo(mascotEl, { y: 0, scaleY: .86, scaleX: 1.1 }, { y: -26, scaleY: 1.06, scaleX: .96, duration: .26, ease: "power2.out", yoyo: true, repeat: 1, transformOrigin: "50% 100%" });
      gsap.fromTo(bubble, { opacity: 0, scale: .2, rotate: -12 }, { opacity: 1, scale: 1, rotate: 0, duration: .7, delay: .15, ease: "elastic.out(1,.55)" });
    } else { bubble.style.opacity = "1"; }
    setTimeout(() => resolveDone(), reduce ? 400 : 1900);
  };

  const tick = () => {
    if (finished || waving) return;
    const elapsed = performance.now() - startedAt;
    const real = elapsed > 8000 ? 1 : Math.min(1, loaded / total); // 8s cap so a slow asset never traps the visitor
    const timeP = Math.min(1, elapsed / MIN_MS);
    // never ahead of real loading; never ahead of the time curve
    const target = Math.min(real, 1 - Math.pow(1 - timeP, 2.2));
    state.p += (target - state.p) * .12;
    if (target >= 1 && state.p > .995) state.p = 1;
    setP(state.p);
    if (!reduce && window.gsap) {
      const phase = performance.now() / 95;
      gsap.set(mascotEl, { y: -Math.abs(Math.sin(phase)) * 9, rotation: Math.sin(phase) * 2.5, transformOrigin: "50% 100%" });
    }
    if (state.p >= 1) { setP(1); celebrate(); return; }
    requestAnimationFrame(tick);
  };
  setP(0);
  requestAnimationFrame(tick);

  // dust puffs behind the runner
  let dustT = 0;
  const dust = () => {
    if (finished || waving || reduce) return;
    const r = mascotEl.getBoundingClientRect();
    const d = document.createElement("i");
    d.style.cssText = `position:fixed;z-index:3;left:${r.left + 8}px;top:${r.bottom - 6}px;width:8px;height:8px;border-radius:50%;background:rgba(120,151,127,.45);pointer-events:none`;
    intro.append(d);
    if (window.gsap) gsap.to(d, { x: -22 - Math.random() * 20, y: -6 - Math.random() * 10, scale: 2.2, opacity: 0, duration: .7, ease: "power1.out", onComplete: () => d.remove() });
    else d.remove();
    dustT = setTimeout(dust, 90);
  };
  if (!reduce) dust();

  const finish = () => { finished = true; clearTimeout(dustT); stopCanvas(); };
  window.SkinwiseIntro = {
    whenDone: () => donePromise,
    stop: finish,
  };
  // when the intro is handed off to the header, release resources
  new MutationObserver(() => { if (intro.classList.contains("is-handoff") || intro.classList.contains("is-landed")) { finish(); } }).observe(intro, { attributes: true, attributeFilter: ["class"] });
})();
