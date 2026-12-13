// Skinwise landing — scrollbar "glow rail" behaviour. Progressive enhancement on top
// of the mascot scrollbar in motion.js (drag / keyboard / aria stay there).
// Adds: gradient fill + comet head, section waypoints, live readout, velocity
// lean/stretch, sparkle trail and a finish celebration.
(() => {
  const bar = document.querySelector("#skinwise-scrollbar");
  if (!bar) return;
  const art = bar.querySelector(".skinwise-scrollbar-art");
  const thumb = bar.querySelector(".skinwise-scrollbar-thumb");
  const hit = bar.querySelector(".skinwise-scrollbar-track-hitarea");
  if (!art || !thumb || !hit) return;

  const root = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // ── Build the DOM ───────────────────────────────────────────────────
  const rail = el("span", "sw-rail");
  const fill = el("span", "sw-fill");
  const head = el("span", "sw-head");
  rail.append(fill, head);
  art.append(rail);

  const nodesLayer = el("span", "sw-nodes");
  nodesLayer.setAttribute("aria-hidden", "true");
  hit.after(nodesLayer);

  const readout = el("span", "sw-readout");
  const pct = el("b", null, "0%");
  const where = el("i", null, "Start");
  readout.append(pct, where);
  thumb.append(readout);

  const fx = el("span", "sw-fx");
  fx.setAttribute("aria-hidden", "true");
  bar.prepend(fx);

  const SECTIONS = [
    ["main", "Start"],
    ["#features", "Features"],
    ["#how-it-works", "How it works"],
    ["#photo-tips", "Photo tips"],
    ["#insights", "Insights"],
    ["#shop", "Product guide"],
    ["#faq", "FAQ"],
    ["#join", "Join"],
  ].map(([sel, label]) => ({ target: document.querySelector(sel), label })).filter((s) => s.target);

  const nodes = SECTIONS.map((s, i) => {
    const btn = el("button", "sw-node");
    btn.type = "button";
    btn.tabIndex = -1;
    btn.style.setProperty("--i", i);
    btn.append(el("span", "sw-node-label", s.label));
    // keep the scrollbar's drag handler from grabbing a waypoint click
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", () => {
      window.scrollTo({ top: s.top, behavior: reduce.matches ? "auto" : "smooth" });
    });
    nodesLayer.append(btn);
    return Object.assign(s, { btn, top: 0 });
  });

  // ── Geometry ────────────────────────────────────────────────────────
  let scrollable = 0, artH = 0, gripBase = 0, travel = 0;
  const GRIP = 0.6; // fraction of mascot height where its hands hold the rail

  const measure = () => {
    scrollable = Math.max(0, root.scrollHeight - window.innerHeight);
    artH = art.offsetHeight;
    const h = thumb.offsetHeight;
    const start = thumb.offsetTop;
    travel = Math.max(0, art.offsetTop + artH - start - h * 0.74);
    gripBase = start - art.offsetTop + h * GRIP;
    nodesLayer.style.top = `${art.offsetTop}px`;
    nodes.forEach((n) => {
      const abs = n.target.getBoundingClientRect().top + window.scrollY;
      n.top = Math.min(scrollable, Math.max(0, Math.round(abs - (n.target.matches("main") ? 0 : 72))));
      const f = scrollable ? n.top / scrollable : 0;
      n.y = gripBase + travel * f;
      n.btn.style.top = `${n.y}px`;
    });
    // Dots stay on their real section, but labels are nudged apart so
    // sections that sit close together on the page never overlap.
    const GAP = 26;
    let prev = -Infinity;
    const ys = nodes.map((n) => (prev = Math.max(n.y, prev + GAP)));
    const floor = gripBase + travel;
    for (let i = ys.length - 1, next = Infinity; i >= 0; i--) {
      ys[i] = Math.min(ys[i], floor, next - GAP);
      next = ys[i];
    }
    nodes.forEach((n, i) => n.btn.style.setProperty("--label-shift", `${Math.round(ys[i] - n.y)}px`));
  };

  // ── Particles ───────────────────────────────────────────────────────
  const COLORS = ["#ffffff", "#cfe6ce", "#8fb08a", "#e3b27d", "#f1c9a9", "#cc795f"];
  const rand = (a, b) => a + Math.random() * (b - a);
  const spawn = (x, y, { dx, dy, size, leaf }) => {
    if (reduce.matches || fx.childElementCount > 70) return;
    const s = el("span", "sw-spark" + (leaf ? " is-leaf" : ""));
    s.style.setProperty("--x", `${x}px`);
    s.style.setProperty("--y", `${y}px`);
    s.style.setProperty("--dx", `${dx}px`);
    s.style.setProperty("--dy", `${dy}px`);
    s.style.setProperty("--r", `${rand(-200, 200)}deg`);
    s.style.setProperty("--s", `${size}px`);
    s.style.setProperty("--t", `${rand(0.6, 1.1).toFixed(2)}s`);
    s.style.setProperty("--c", COLORS[(Math.random() * COLORS.length) | 0]);
    s.addEventListener("animationend", () => s.remove(), { once: true });
    fx.append(s);
  };
  const railX = () => art.offsetLeft + art.offsetWidth / 2;
  const burst = (y, n) => {
    const x = railX();
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), d = rand(30, 90);
      spawn(x, y, { dx: Math.cos(a) * d, dy: Math.sin(a) * d - 20, size: rand(5, 10), leaf: i % 3 === 0 });
    }
  };

  // ── State ───────────────────────────────────────────────────────────
  let lastY = window.scrollY, vel = 0, running = false, lastEmit = 0;
  let passedCount = -1, celebrated = false, celebrateTimer = 0;
  let lastPct = -1, lastLabel = "";

  const render = (emit) => {
    const y = window.scrollY;
    const p = scrollable ? Math.min(1, Math.max(0, y / scrollable)) : 0;
    const grip = gripBase + travel * p;
    rail.style.setProperty("--sw-grip", `${grip}px`);
    bar.style.setProperty("--sw-unfilled", `${Math.max(0, artH - grip)}px`);

    // waypoints
    let passed = 0;
    nodes.forEach((n, i) => {
      const on = y >= n.top - 2;
      n.btn.classList.toggle("is-passed", on);
      if (on) passed = i + 1;
    });
    nodes.forEach((n, i) => n.btn.classList.toggle("is-current", i === passed - 1));
    if (passedCount >= 0 && passed > passedCount && emit) {
      for (let i = passedCount; i < passed; i++) {
        const b = nodes[i].btn;
        b.classList.remove("is-pop"); void b.offsetWidth; b.classList.add("is-pop");
        burst(art.offsetTop + parseFloat(b.style.top || 0), 10);
      }
    }
    passedCount = passed;

    // readout
    const pc = Math.round(p * 100);
    if (pc !== lastPct) { pct.textContent = `${pc}%`; lastPct = pc; }
    const label = SECTIONS[Math.max(0, passed - 1)].label;
    if (label !== lastLabel) { where.textContent = label; lastLabel = label; }

    // finish celebration
    if (p >= 0.985 && !celebrated && scrollable > 0 && emit) {
      celebrated = true;
      bar.classList.add("is-celebrate");
      burst(art.offsetTop + grip, 26);
      window.clearTimeout(celebrateTimer);
      celebrateTimer = window.setTimeout(() => bar.classList.remove("is-celebrate"), 1100);
    } else if (p < 0.9) celebrated = false;
    return grip;
  };

  const frame = (now) => {
    const y = window.scrollY;
    vel += ((y - lastY) - vel) * 0.25;
    lastY = y;
    const norm = Math.min(1, Math.abs(vel) / 40);
    const grip = render(true);

    if (!reduce.matches) {
      bar.style.setProperty("--vel", norm.toFixed(3));
      bar.style.setProperty("--lean", `${Math.max(-10, Math.min(10, vel * 0.35)).toFixed(2)}deg`);
      bar.style.setProperty("--stretch", (1 + norm * 0.1).toFixed(3));
      if (norm > 0.16 && now - lastEmit > 90 - norm * 55) {
        lastEmit = now;
        const dir = vel > 0 ? -1 : 1; // trail behind the direction of travel
        for (let i = 0; i < 1 + (norm > 0.6); i++) {
          spawn(railX() + rand(-6, 6), art.offsetTop + grip, {
            dx: rand(-34, 12), dy: dir * rand(20, 70), size: rand(3, 7), leaf: Math.random() < 0.25,
          });
        }
      }
    }

    if (Math.abs(vel) > 0.05) requestAnimationFrame(frame);
    else {
      running = false;
      vel = 0;
      bar.style.setProperty("--vel", "0");
      bar.style.setProperty("--lean", "0deg");
      bar.style.setProperty("--stretch", "1");
    }
  };

  const kick = () => {
    if (running) return;
    running = true;
    requestAnimationFrame(frame);
  };

  // ── Hover: expand the rail and reveal every waypoint label ──────────
  let nearTimer = 0;
  bar.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "touch") return;
    window.clearTimeout(nearTimer);
    bar.classList.add("is-near");
  });
  bar.addEventListener("pointerleave", () => {
    window.clearTimeout(nearTimer);
    nearTimer = window.setTimeout(() => bar.classList.remove("is-near"), 220);
  });

  // ── Wire up ─────────────────────────────────────────────────────────
  const refresh = () => { measure(); render(false); };
  window.addEventListener("scroll", kick, { passive: true });
  window.addEventListener("resize", refresh);
  window.addEventListener("load", refresh, { once: true });
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(refresh);
    ro.observe(root);
    if (document.body) ro.observe(document.body);
  }
  // sections settle as images/fonts/reveals load
  [400, 1500, 3500].forEach((t) => window.setTimeout(refresh, t));
  refresh();

  // entrance plays once the intro hands the page over
  const enter = () => bar.classList.add("sw-in");
  if (!root.classList.contains("landing-intro-pending")) enter();
  else {
    const mo = new MutationObserver(() => {
      if (!root.classList.contains("landing-intro-pending")) { mo.disconnect(); enter(); }
    });
    mo.observe(root, { attributes: true, attributeFilter: ["class"] });
    window.setTimeout(() => { mo.disconnect(); enter(); }, 12000);
  }
})();
