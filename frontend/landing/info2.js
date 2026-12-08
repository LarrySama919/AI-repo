// Skinwise info pages — motion layer (GSAP + ScrollTrigger + canvas).
// Progressive enhancement: with no GSAP / reduced motion the pages are fully readable.
(() => {
  const d = document, root = d.documentElement, body = d.body;
  const $ = (s, c = d) => c.querySelector(s);
  const $$ = (s, c = d) => [...c.querySelectorAll(s)];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = matchMedia("(pointer: fine)").matches;
  const G = typeof gsap !== "undefined" && typeof ScrollTrigger !== "undefined" && !reduce;
  const css = (n) => getComputedStyle(body).getPropertyValue(n).trim();
  if (G) gsap.registerPlugin(ScrollTrigger);

  // ── Canvas particle field ──────────────────────────────────────────
  const cv = $("#x-field");
  if (cv) {
    const ctx = cv.getContext("2d");
    let w = 0, h = 0, dpr = 1, pts = [], mx = -999, my = -999, raf = 0, color = "143,214,160";
    const hex2rgb = (hex) => {
      const m = hex.replace("#", "");
      const n = parseInt(m.length === 3 ? m.replace(/./g, "$&$&") : m, 16);
      return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
    };
    const size = () => {
      dpr = Math.min(2, devicePixelRatio || 1);
      w = innerWidth; h = innerHeight;
      cv.width = w * dpr; cv.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(90, Math.round((w * h) / 17000));
      pts = Array.from({ length: n }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35, r: Math.random() * 1.8 + .6,
      }));
      try { color = hex2rgb(css("--acc") || "#8fd6a0"); } catch (e) { /* keep default */ }
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (!reduce) {
          const dx = p.x - mx, dy = p.y - my, dist = Math.hypot(dx, dy);
          if (dist < 150) { p.vx += (dx / dist) * .05; p.vy += (dy / dist) * .05; }
          p.vx *= .985; p.vy *= .985;
          p.x += p.vx + (Math.random() - .5) * .04; p.y += p.vy + (Math.random() - .5) * .04;
          if (p.x < -10) p.x = w + 10; if (p.x > w + 10) p.x = -10;
          if (p.y < -10) p.y = h + 10; if (p.y > h + 10) p.y = -10;
        }
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283);
        ctx.fillStyle = `rgba(${color},.7)`; ctx.fill();
        for (let j = i + 1; j < pts.length; j++) {
          const q = pts[j], l = Math.hypot(p.x - q.x, p.y - q.y);
          if (l < 130) {
            ctx.strokeStyle = `rgba(${color},${(1 - l / 130) * .22})`;
            ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
          }
        }
      }
      if (!reduce && !d.hidden) raf = requestAnimationFrame(draw);
    };
    size(); draw();
    addEventListener("resize", () => { cancelAnimationFrame(raf); size(); draw(); });
    addEventListener("pointermove", (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });
    d.addEventListener("visibilitychange", () => { cancelAnimationFrame(raf); if (!d.hidden) draw(); });
  }

  // ── Cursor glow ────────────────────────────────────────────────────
  const glow = $(".x-glow");
  if (glow && fine && !reduce) {
    let gx = innerWidth / 2, gy = innerHeight / 2, tx = gx, ty = gy;
    addEventListener("pointermove", (e) => { tx = e.clientX; ty = e.clientY; glow.classList.add("is-live"); }, { passive: true });
    (function loop() {
      gx += (tx - gx) * .1; gy += (ty - gy) * .1;
      glow.style.transform = `translate3d(${gx}px,${gy}px,0)`;
      requestAnimationFrame(loop);
    })();
  }

  // ── Progress bar + section rail (plain scroll, works without GSAP) ──
  const bar = $(".x-bar");
  const marks = $$("[data-rail]");
  const rail = d.createElement("nav");
  rail.className = "x-rail"; rail.setAttribute("aria-hidden", "true");
  const dots = marks.map((m) => {
    const b = d.createElement("button");
    b.type = "button"; b.tabIndex = -1;
    b.innerHTML = `<span>${m.dataset.rail}</span>`;
    b.addEventListener("click", () => m.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }));
    rail.append(b);
    return b;
  });
  if (marks.length > 1) body.append(rail);
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const max = root.scrollHeight - innerHeight;
    if (bar) bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    let cur = 0;
    marks.forEach((m, i) => { if (m.getBoundingClientRect().top < innerHeight * .5) cur = i; });
    dots.forEach((b, i) => b.classList.toggle("is-active", i === cur));
  };
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  // ── Page curtain: wipe out when leaving to another page ────────────
  const curtain = $(".x-curtain");
  if (curtain && !reduce) {
    d.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button || a.target === "_blank") return;
      const u = new URL(a.href, location.href);
      if (u.origin !== location.origin || (u.pathname === location.pathname && u.hash)) return;
      e.preventDefault();
      curtain.classList.add("is-in");
      setTimeout(() => { location.href = u.href; }, 520);
    });
    addEventListener("pageshow", (e) => { if (e.persisted) curtain.style.display = "none"; });
  }

  // ── Magnetic buttons + tilt cards ──────────────────────────────────
  if (fine && !reduce) {
    $$("[data-magnet]").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        el.style.translate = `${(e.clientX - r.left - r.width / 2) * .22}px ${(e.clientY - r.top - r.height / 2) * .35}px`;
      });
      el.addEventListener("pointerleave", () => { el.style.translate = ""; });
    });
    $$("[data-tilt]").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        const rx = ((e.clientY - r.top) / r.height - .5) * -9, ry = ((e.clientX - r.left) / r.width - .5) * 11;
        el.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) translateZ(0)`;
      });
      el.addEventListener("pointerleave", () => { el.style.transform = ""; });
    });
  }

  // ── Quick-read toggle (privacy / terms) ────────────────────────────
  $$("[data-quick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const on = btn.getAttribute("aria-pressed") !== "true";
      $$("[data-quick]").forEach((b) => b.setAttribute("aria-pressed", String(on)));
      $$(".x-sheet").forEach((s) => s.classList.toggle("is-quick", on));
      if (G) setTimeout(() => ScrollTrigger.refresh(), 620);
    });
  });

  // ── Contact form ───────────────────────────────────────────────────
  const form = $("#contact-form");
  if (form) {
    const msg = $("#contact-message"), count = $("#x-count"), status = $("#contact-status");
    msg?.addEventListener("input", () => { if (count) count.textContent = `${msg.value.length} / ${msg.maxLength}`; });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        form.classList.remove("x-shake"); void form.offsetWidth; form.classList.add("x-shake");
        return;
      }
      const show = () => {
        status.hidden = false;
        status.textContent = "Message delivery is not connected yet, so your note was not sent or saved.";
      };
      const plane = $(".x-send svg", form);
      if (G && plane) {
        gsap.timeline({ onComplete: () => { gsap.set(plane, { clearProps: "all" }); show(); } })
          .to(plane, { x: 120, y: -50, rotate: -25, opacity: 0, duration: .7, ease: "power2.in" });
      } else show();
    });
  }

  if (!G) return; // everything below needs GSAP

  // ── Split text ─────────────────────────────────────────────────────
  const splitChars = (el) => {
    const out = d.createElement("span");
    out.className = "x-split"; out.setAttribute("aria-hidden", "true");
    const walk = (node, parent) => node.childNodes.forEach((n) => {
      if (n.nodeType === 3) {
        n.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { parent.appendChild(d.createTextNode(" ")); return; }
          const w = d.createElement("span"); w.className = "x-word";
          [...part].forEach((ch) => { const c = d.createElement("span"); c.className = "x-char"; c.textContent = ch; w.appendChild(c); });
          parent.appendChild(w);
        });
      } else if (n.nodeType === 1) {
        const c = n.cloneNode(false); parent.appendChild(c); walk(n, c);
      }
    });
    walk(el, out);
    el.setAttribute("aria-label", el.textContent.replace(/\s+/g, " ").trim());
    el.replaceChildren(out);
    return $$(".x-char", out);
  };

  const heroSplit = [];
  $$("[data-split]").forEach((el) => {
    const chars = splitChars(el);
    if (el.closest(".x-hero")) { heroSplit.push(...chars); gsap.set(chars, { yPercent: 115, rotate: 7 }); }
    else {
      gsap.set(chars, { yPercent: 115, rotate: 7 });
      ScrollTrigger.create({
        trigger: el, start: "top 86%", once: true,
        onEnter: () => gsap.to(chars, { yPercent: 0, rotate: 0, duration: 1.1, stagger: .016, ease: "expo.out" }),
      });
    }
  });

  // ── Entrance (after the CSS curtain lifts) ─────────────────────────
  const heroEls = $$(".x-hero [data-x]");
  gsap.set(heroEls, { y: 36, opacity: 0 });
  gsap.timeline({ delay: 1.05 })
    .to(heroSplit, { yPercent: 0, rotate: 0, duration: 1.25, stagger: .02, ease: "expo.out" })
    .to(heroEls, { y: 0, opacity: 1, duration: 1, stagger: .12, ease: "power3.out" }, "-=.9");

  // ── Scroll reveals ─────────────────────────────────────────────────
  const rest = $$("[data-x]").filter((el) => !el.closest(".x-hero"));
  gsap.set(rest, { y: 50, opacity: 0 });
  ScrollTrigger.batch(rest, {
    start: "top 90%", once: true,
    onEnter: (els) => gsap.to(els, { y: 0, opacity: 1, duration: 1.1, stagger: .12, ease: "power3.out" }),
  });

  // manifesto: words light up with scroll
  $$("[data-words]").forEach((el) => {
    const frag = d.createDocumentFragment();
    const walk = (node, parent) => node.childNodes.forEach((n) => {
      if (n.nodeType === 3) {
        n.textContent.split(/(\s+)/).forEach((p) => {
          if (!p) return;
          if (/^\s+$/.test(p)) { parent.appendChild(d.createTextNode(" ")); return; }
          const s = d.createElement("span"); s.className = "w"; s.textContent = p; parent.appendChild(s);
        });
      } else { const c = n.cloneNode(false); parent.appendChild(c); walk(n, c); }
    });
    walk(el, frag); el.replaceChildren(frag);
    gsap.to($$(".w", el), { opacity: 1, ease: "none", stagger: .12,
      scrollTrigger: { trigger: el, start: "top 78%", end: "bottom 50%", scrub: true } });
  });

  // ── Marquee: speed + direction follow scroll velocity ──────────────
  const track = $(".x-ticker-track");
  if (track) {
    track.style.animation = "none";
    const tw = gsap.to(track, { xPercent: -50, duration: 36, ease: "none", repeat: -1 });
    ScrollTrigger.create({
      onUpdate: (s) => {
        const v = s.getVelocity();
        gsap.timeline({ overwrite: true })
          .to(tw, { timeScale: (v < 0 ? -1 : 1) * (1 + Math.min(7, Math.abs(v) / 350)), duration: .15 })
          .to(tw, { timeScale: 1, duration: 1.2 }, ">.1");
      },
    });
  }

  // ── Pinned horizontal principles (desktop) ─────────────────────────
  const mm = gsap.matchMedia();
  mm.add("(min-width: 961px)", () => {
    const sec = $(".x-h"), tr = $(".x-h-track"), meter = $(".x-h-meter i");
    if (!sec || !tr) return;
    const dist = () => Math.max(0, tr.scrollWidth - innerWidth + 24);
    const tween = gsap.to(tr, {
      x: () => -dist(), ease: "none",
      scrollTrigger: { trigger: sec, start: "top top+=64", end: () => "+=" + dist(), pin: true, scrub: .8, invalidateOnRefresh: true, anticipatePin: 1,
        onUpdate: (s) => meter && gsap.set(meter, { scaleX: s.progress }) },
    });
    $$(".x-panel", tr).forEach((p) => {
      gsap.fromTo(p, { rotate: 4, y: 40, scale: .94 }, { rotate: 0, y: 0, scale: 1, ease: "none",
        scrollTrigger: { trigger: p, containerAnimation: tween, start: "left 96%", end: "left 48%", scrub: true } });
    });
  });

  // ── Documents: line draw, lit clauses, active TOC / chips ──────────
  const sections = $(".x-sections");
  if (sections) {
    const fill = $(".x-line-fill");
    if (fill) gsap.fromTo(fill, { scaleY: 0 }, { scaleY: 1, ease: "none",
      scrollTrigger: { trigger: sections, start: "top 62%", end: "bottom 62%", scrub: true } });
    const links = $$(".x-toc a, .x-chips a");
    const setActive = (id) => links.forEach((a) => a.classList.toggle("is-active", a.getAttribute("href") === `#${id}`));
    const clauses = $$("[data-clause]");
    const tocFill = $(".x-toc i");
    clauses.forEach((c, i) => {
      ScrollTrigger.create({ trigger: c, start: "top 62%", onEnter: () => c.classList.add("is-lit"), onLeaveBack: () => c.classList.remove("is-lit") });
      ScrollTrigger.create({ trigger: c, start: "top 50%", end: "bottom 50%", onToggle: (s) => {
        if (s.isActive) { setActive(c.id); if (tocFill) gsap.to(tocFill, { scaleY: (i + 1) / clauses.length, duration: .6, ease: "power3.out" }); }
      } });
      const num = $(".x-num", c);
      if (num && body.classList.contains("x-terms")) {
        gsap.fromTo(num, { color: "rgba(0,0,0,0)" }, { color: css("--x-acc-ink"), ease: "none",
          scrollTrigger: { trigger: c, start: "top 72%", end: "top 32%", scrub: true } });
      }
    });
    $$(".x-toc a, .x-chips a").forEach((a) => a.addEventListener("click", (e) => {
      const t = $(a.getAttribute("href"));
      if (!t) return;
      e.preventDefault();
      t.scrollIntoView({ behavior: "smooth", block: "center" });
    }));
  }

  // ── Mouse + scroll parallax on hero art ────────────────────────────
  $$("[data-parallax]").forEach((el) => {
    const rx = gsap.quickTo(el, "rotationY", { duration: .8, ease: "power3" });
    const ry = gsap.quickTo(el, "rotationX", { duration: .8, ease: "power3" });
    gsap.set(el, { transformPerspective: 1000 });
    addEventListener("pointermove", (e) => {
      rx((e.clientX / innerWidth - .5) * 14); ry(-(e.clientY / innerHeight - .5) * 14);
    }, { passive: true });
    gsap.to(el, { yPercent: -12, ease: "none", scrollTrigger: { trigger: el, start: "top 40%", end: "bottom top", scrub: true } });
  });

  // terms: § glyph drifts, spins with scroll
  const glyph = $("[data-glyph]");
  if (glyph) {
    gsap.to(glyph, { rotationY: 360, duration: 26, ease: "none", repeat: -1 });
    gsap.to(glyph, { yPercent: 18, ease: "none", scrollTrigger: { trigger: ".x-hero", start: "top top", end: "bottom top", scrub: true } });
  }

  addEventListener("load", () => ScrollTrigger.refresh());
})();
