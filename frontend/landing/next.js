// Skinwise landing — "next level" interaction layer. Progressive enhancement:
// the page works without it. Respects prefers-reduced-motion.
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = window.matchMedia("(pointer: fine)").matches;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];

  // ── Scroll progress bar ──────────────────────────────────────────────
  const bar = document.createElement("div");
  bar.className = "scroll-progress";
  bar.setAttribute("aria-hidden", "true");
  document.body.prepend(bar);

  // ── Marquee: wrap proof items in a duplicated track ──────────────────
  const strip = $(".proof-strip");
  if (strip) {
    const items = $$(".proof-item", strip);
    const group = document.createElement("div");
    group.className = "proof-group";
    items.forEach((i) => group.appendChild(i));
    const clone = group.cloneNode(true);
    clone.setAttribute("aria-hidden", "true");
    const track = document.createElement("div");
    track.className = "proof-track";
    track.append(group, clone);
    strip.replaceChildren(track);
  }

  // ── Nav active link ──────────────────────────────────────────────────
  const navLinks = $$('.main-nav > a[href^="#"]');
  const sections = navLinks.map((a) => $(a.getAttribute("href"))).filter(Boolean);

  // ── Scroll-driven: progress, parallax, active nav ────────────────────
  const heroArt = $(".hero-art");
  const ambient = $$(".hero-ambient span");
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const max = root.scrollHeight - innerHeight;
    root.style.setProperty("--p", max > 0 ? (scrollY / max).toFixed(4) : 0);
    bar.style.setProperty("--p", max > 0 ? (scrollY / max).toFixed(4) : 0);
    if (!reduce && scrollY < innerHeight * 1.4) {
      if (heroArt) heroArt.style.translate = `0 ${(scrollY * -0.08).toFixed(1)}px`;
      ambient.forEach((el, i) => { el.style.translate = `0 ${(scrollY * (0.05 + i * 0.04)).toFixed(1)}px`; });
    }
    let current = null;
    sections.forEach((s) => { if (s.getBoundingClientRect().top < innerHeight * 0.4) current = s.id; });
    navLinks.forEach((a) => a.classList.toggle("is-active", a.getAttribute("href") === `#${current}`));
  };
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  if (reduce) return;

  // ── Cursor glow (desktop) ────────────────────────────────────────────
  if (fine) {
    const glow = document.createElement("div");
    glow.className = "cursor-glow";
    glow.setAttribute("aria-hidden", "true");
    document.body.prepend(glow);
    let gx = innerWidth / 2, gy = innerHeight / 2, tx = gx, ty = gy;
    addEventListener("pointermove", (e) => { tx = e.clientX; ty = e.clientY; glow.classList.add("is-live"); }, { passive: true });
    document.addEventListener("pointerleave", () => glow.classList.remove("is-live"));
    const follow = () => {
      gx += (tx - gx) * 0.12; gy += (ty - gy) * 0.12;
      glow.style.transform = `translate3d(${gx}px, ${gy}px, 0)`;
      requestAnimationFrame(follow);
    };
    follow();

    // Magnetic buttons
    $$(".button-scan, .header-cta, .button-light").forEach((btn) => {
      btn.addEventListener("pointermove", (e) => {
        const r = btn.getBoundingClientRect();
        const x = (e.clientX - r.left - r.width / 2) * 0.22;
        const y = (e.clientY - r.top - r.height / 2) * 0.35;
        btn.style.translate = `${x}px ${y}px`;
      });
      btn.addEventListener("pointerleave", () => { btn.style.translate = ""; });
    });

    // Spotlight follows the cursor inside step cards
    $$(".step-card").forEach((card) => {
      card.addEventListener("pointermove", (e) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
      });
    });

    // Hero art leans toward the cursor
    const hero = $(".hero");
    if (hero && heroArt) {
      hero.addEventListener("pointermove", (e) => {
        const r = heroArt.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
        const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
        heroArt.style.transform = `perspective(1200px) rotateY(${(dx * 6).toFixed(2)}deg) rotateX(${(-dy * 6).toFixed(2)}deg)`;
      });
      hero.addEventListener("pointerleave", () => { heroArt.style.transform = ""; });
    }
  }

  // ── Steps line draw ──────────────────────────────────────────────────
  const grid = $(".steps-grid");
  if (grid && "IntersectionObserver" in window) {
    new IntersectionObserver((entries, obs) => {
      if (entries[0].isIntersecting) { grid.classList.add("is-in-view"); obs.disconnect(); }
    }, { threshold: 0.25 }).observe(grid);
  }

  // ── Count-up on the sample result lines ("68%" etc. are widths, so we
  //    tween the visible "Sample" labels into percentages for life) ─────
  const card = $(".result-card");
  if (card && "IntersectionObserver" in window) {
    const labels = $$(".result-lines small", card);
    const widths = $$(".result-lines b", card).map((b) => parseFloat(b.dataset.w || b.style.width) || 0);
    new IntersectionObserver((entries, obs) => {
      if (!entries[0].isIntersecting) return;
      obs.disconnect();
      const t0 = performance.now();
      const dur = 1700;
      const tick = (now) => {
        const k = Math.min(1, (now - t0 - 300) / dur);
        const e = k <= 0 ? 0 : 1 - Math.pow(1 - k, 4);
        labels.forEach((l, i) => { l.textContent = k <= 0 ? "Sample" : `${Math.round(widths[i] * e)}%`; });
        if (k < 1) requestAnimationFrame(tick);
        else labels.forEach((l) => { l.textContent = "Sample"; });
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.4 }).observe(card);
  }
})();
