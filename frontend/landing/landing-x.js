(() => {
  const d = document, root = d.documentElement;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = matchMedia("(pointer: fine)").matches;
  const $ = (s, c = d) => c.querySelector(s);
  const $$ = (s, c = d) => [...c.querySelectorAll(s)];
  root.classList.add("js-x");

  // ── Manifesto: split into words, light up with scroll ──────────────
  const man = $(".x-manifesto");
  let words = [];
  if (man) {
    const wrap = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const frag = d.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((t) => {
            if (!t) return;
            if (/^\s+$/.test(t)) frag.append(t);
            else { const s = d.createElement("span"); s.className = "w"; s.textContent = t; frag.append(s); }
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1) wrap(n);
      });
    };
    wrap(man);
    words = $$(".w", man);
  }
  const lightWords = () => {
    if (!words.length) return;
    const r = man.getBoundingClientRect();
    const p = reduce ? 1 : Math.min(1, Math.max(0, (innerHeight * 0.85 - r.top) / (r.height + innerHeight * 0.35)));
    const n = Math.round(p * words.length);
    words.forEach((w, i) => w.classList.toggle("on", i < n));
  };

  // ── Hero particle field ────────────────────────────────────────────
  const hero = $(".hero");
  if (hero && !reduce) {
    const cv = d.createElement("canvas");
    cv.id = "x-field"; cv.setAttribute("aria-hidden", "true");
    hero.prepend(cv);
    const ctx = cv.getContext("2d");
    let w = 0, h = 0, pts = [], mx = -999, my = -999, raf = 0, vis = true;
    const size = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = hero.clientWidth; h = hero.clientHeight;
      cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pts = Array.from({ length: Math.min(80, Math.round((w * h) / 16000)) }, () => ({
        x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35, r: Math.random() * 1.8 + .7,
      }));
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const dx = p.x - mx, dy = p.y - my, dist = Math.hypot(dx, dy);
        if (dist < 150) { p.vx += (dx / dist) * .05; p.vy += (dy / dist) * .05; }
        p.vx *= .985; p.vy *= .985; p.x += p.vx; p.y += p.vy;
        if (p.x < -10) p.x = w + 10; if (p.x > w + 10) p.x = -10;
        if (p.y < -10) p.y = h + 10; if (p.y > h + 10) p.y = -10;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fillStyle = "rgba(47,122,82,.55)"; ctx.fill();
        for (let j = i + 1; j < pts.length; j++) {
          const q = pts[j], l = Math.hypot(p.x - q.x, p.y - q.y);
          if (l < 130) { ctx.strokeStyle = `rgba(47,122,82,${(1 - l / 130) * .22})`; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
        }
      }
      raf = vis && !d.hidden ? requestAnimationFrame(draw) : 0;
    };
    size(); draw();
    addEventListener("resize", () => { size(); });
    hero.addEventListener("pointermove", (e) => { const r = hero.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; }, { passive: true });
    hero.addEventListener("pointerleave", () => { mx = my = -999; });
    new IntersectionObserver((es) => { vis = es[0].isIntersecting; if (vis && !raf) draw(); }).observe(hero);
    d.addEventListener("visibilitychange", () => { if (!d.hidden && !raf) draw(); });
  }
  if (hero) {
    const cue = d.createElement("div");
    cue.className = "x-scrollcue"; cue.setAttribute("aria-hidden", "true"); cue.innerHTML = "<span>Scroll</span><i></i>";
    hero.append(cue);
  }

  let tick = false;
  const onScroll = () => {
    tick = false;
    lightWords();
    sweep();
  };
  addEventListener("scroll", () => { if (!tick) { tick = true; requestAnimationFrame(onScroll); } }, { passive: true });

  // ── Reveal safety net: nothing stays hidden once it is on/above screen ──
  const sweep = () => {
    $$("[data-reveal]:not(.is-in)").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.top < innerHeight * 0.98) el.classList.add("is-in");
    });
  };
  [400, 1200, 2500, 5000].forEach((t) => setTimeout(sweep, t));
  addEventListener("load", sweep);
  addEventListener("resize", sweep);

  // ── Curtain wipe when leaving to another page ──────────────────────
  if (!reduce) {
    const cur = d.createElement("div");
    cur.className = "x-curtain"; cur.setAttribute("aria-hidden", "true");
    cur.innerHTML = '<img src="assets/skinwise-pet-core.png" alt="" />';
    d.body.append(cur);
    d.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button || a.target === "_blank") return;
      const u = new URL(a.href, location.href);
      if (u.origin !== location.origin && u.protocol !== "file:") return;
      if (u.pathname === location.pathname) return;
      e.preventDefault(); cur.classList.add("is-in");
      setTimeout(() => { location.href = u.href; }, 520);
    });
    addEventListener("pageshow", (e) => { if (e.persisted) cur.classList.remove("is-in"); });
  }

  // ── Magnetic buttons + tilt cards ──────────────────────────────────
  if (fine && !reduce) {
    $$("[data-magnet]").forEach((el) => {
      el.addEventListener("pointermove", (e) => { const r = el.getBoundingClientRect(); el.style.translate = `${(e.clientX - r.left - r.width / 2) * .2}px ${(e.clientY - r.top - r.height / 2) * .3}px`; });
      el.addEventListener("pointerleave", () => { el.style.translate = ""; });
    });
    $$("[data-tilt]").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        el.style.transform = `perspective(900px) rotateX(${((e.clientY - r.top) / r.height - .5) * -7}deg) rotateY(${((e.clientX - r.left) / r.width - .5) * 9}deg)`;
      });
      el.addEventListener("pointerleave", () => { el.style.transform = ""; });
    });
  }
  onScroll();
})();
