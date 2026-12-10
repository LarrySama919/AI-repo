// Skinwise landing — behaviour for the added sections (features bento,
// photo tips, FAQ, footer). Progressive enhancement; respects reduced motion.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = window.matchMedia("(pointer: fine)").matches;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const io = (els, fn, opts) => {
    if (!("IntersectionObserver" in window)) { els.forEach((el) => fn(el)); return; }
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { fn(e.target); obs.unobserve(e.target); } });
    }, opts);
    els.forEach((el) => obs.observe(el));
  };

  // ── Bento: tilt + spotlight ──────────────────────────────────────────
  if (fine && !reduce) {
    $$(".bento-card[data-tilt]").forEach((card) => {
      card.addEventListener("pointermove", (e) => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        card.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
        card.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
        const k = card.classList.contains("bento-scan") ? 3 : 6;
        card.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`);
        card.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
      });
      card.addEventListener("pointerleave", () => {
        card.style.setProperty("--rx", "0deg");
        card.style.setProperty("--ry", "0deg");
      });
    });
  }

  // History rows slide in once visible
  io($$(".bento-history"), (el) => el.classList.add("is-drawn"), { threshold: 0.4 });

  // ── Photo tips: the active tip drives the phone preview ─────────────
  const phone = $(".tips-phone");
  const tips = $$(".tip");
  if (phone && tips.length) {
    const setStep = (n) => {
      phone.dataset.tip = String(n);
      tips.forEach((t, i) => {
        t.classList.toggle("is-active", i === n - 1);
        t.classList.toggle("is-done", i < n - 1);
      });
      const text = $(".tips-status-text", phone);
      if (text) text.textContent = n >= tips.length ? "Ready to scan" : n === 0 ? "Adjusting photo" : `Check ${n} of ${tips.length}`;
    };
    let current = -1;
    let ticking = false;
    const update = () => {
      ticking = false;
      const line = window.innerHeight * 0.55;
      let n = 0;
      tips.forEach((t, i) => { if (t.getBoundingClientRect().top < line) n = i + 1; });
      if (n !== current) { current = n; setStep(n); }
    };
    if (reduce) setStep(tips.length);
    else {
      window.addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
      window.addEventListener("resize", update);
      update();
    }
    // Clicking a tip jumps the preview to it
    tips.forEach((t, i) => t.addEventListener("click", () => { current = i + 1; setStep(i + 1); }));
  }

  // ── FAQ: animated open / close, one open at a time ───────────────────
  const items = $$(".faq-item");
  const animate = (item, open) => {
    const body = $(".faq-body", item);
    if (!body || reduce || !body.animate) { item.open = open; return; }
    if (open) {
      item.open = true;
      const h = body.scrollHeight;
      body.animate([{ height: "0px", opacity: 0 }, { height: `${h}px`, opacity: 1 }], { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" });
    } else {
      const h = body.scrollHeight;
      const a = body.animate([{ height: `${h}px`, opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 300, easing: "cubic-bezier(.22,.7,.25,1)" });
      a.onfinish = () => { item.open = false; };
    }
  };
  items.forEach((item) => {
    const summary = $("summary", item);
    summary?.addEventListener("click", (e) => {
      e.preventDefault();
      const willOpen = !item.open;
      if (willOpen) items.forEach((other) => { if (other !== item && other.open) animate(other, false); });
      animate(item, willOpen);
    });
  });

})();
