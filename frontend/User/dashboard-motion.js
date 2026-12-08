/* Skinwise dashboard — interaction layer.
   Heading reveals, scroll reveals, pointer spotlight, card tilt, magnetic buttons, trend chart readout and
   page chrome (scroll progress, cursor glow). user.js owns data and view
   switching; this file only listens to its "skinwise:ready" / "skinwise:view"
   events. Everything decorative is skipped under prefers-reduced-motion. */
(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];

  const REVEAL = [
    ".tl-item", ".tracked-scan-row", ".tracked-scans-empty", ".product-card", ".doctor-card",
    ".product-category-card", ".doctor-search", ".progress-hero", ".progress-section-head",
    ".ai-analysis-shell",
  ].join(",");
  const SPOT = ".card, .tl-card, .tracked-scan-row, .pulse-tile, .scan-mode-card, .progress-stat";
  const TILT = ".module-card, .product-card, .doctor-card, .pulse-tile";

  function onReady(fn) {
    if (window.skinwiseReady) fn();
    else document.addEventListener("skinwise:ready", fn, { once: true });
  }

  onReady(() => {
    setupScrollChrome();
    setupTrendReadout();
    if (!reduceMotion) setupReveal();
    if (finePointer && !reduceMotion) {
      setupPointerEffects();
      setupCursorGlow();
    }
    document.addEventListener("skinwise:view", (event) => onView(event.detail));
    const initial = window.skinwiseNav?.currentView?.() || "overview";
    onView(initial, { initial: true });
  });

  /* ---------------- view changes ---------------- */
  function onView(name, { initial = false } = {}) {
    const view = $("#view-" + name);
    if (!view) return;
    $$(".view.is-entered").forEach((v) => v.classList.remove("is-entered"));
    // user.js swaps views after a short exit tween, so wait for the swap.
    const run = () => {
      if (!reduceMotion) replayHeading(view);
      requestAnimationFrame(() => view.classList.add("is-entered"));
      if (!reduceMotion) rearmReveals(view);
    };
    if (initial || view.classList.contains("is-active")) run();
    else waitForActive(view, run);
  }

  function waitForActive(view, fn) {
    const observer = new MutationObserver(() => {
      if (!view.classList.contains("is-active")) return;
      observer.disconnect();
      fn();
    });
    observer.observe(view, { attributes: true, attributeFilter: ["class"] });
    setTimeout(() => observer.disconnect(), 1500);
  }

  /* ---------------- heading reveal ---------------- */
  function splitHeading(heading) {
    if (heading.dataset.split) return;
    heading.dataset.split = "true";
    let index = 0;
    const wrap = (content) => {
      const outer = document.createElement("span");
      outer.className = "hw";
      const inner = document.createElement("span");
      inner.className = "hw-i";
      inner.style.setProperty("--i", index++);
      inner.append(content);
      outer.append(inner);
      return outer;
    };
    const fragment = document.createDocumentFragment();
    [...heading.childNodes].forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        node.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          fragment.append(/^\s+$/.test(part) ? document.createTextNode(part) : wrap(document.createTextNode(part)));
        });
      } else if (node.nodeName === "BR") {
        fragment.append(node);
      } else {
        fragment.append(wrap(node));
      }
    });
    heading.replaceChildren(fragment);
  }

  function replayHeading(view) {
    const head = $(".view-head", view);
    if (!head) return;
    const title = $("h1", head);
    if (title) splitHeading(title);
    head.classList.remove("is-in");
    void head.offsetWidth;
    requestAnimationFrame(() => head.classList.add("is-in"));
  }

  /* ---------------- scroll reveals ---------------- */
  let revealObserver;

  function setupReveal() {
    revealObserver = new IntersectionObserver((entries) => {
      let order = 0;
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        el.style.setProperty("--rd", Math.min(order++, 8) * 60 + "ms");
        el.classList.add("is-revealed");
        revealObserver.unobserve(el);
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -4% 0px" });

    $$(REVEAL, $("#views")).forEach(arm);
    new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          if (node.matches(REVEAL)) arm(node);
          $$(REVEAL, node).forEach(arm);
        });
      });
    }).observe($("#views"), { childList: true, subtree: true });
  }

  function arm(el) {
    if (!revealObserver || el.closest("[data-anim]")) return;
    el.classList.add("reveal");
    el.classList.remove("is-revealed");
    revealObserver.observe(el);
  }

  function rearmReveals(view) {
    $$(REVEAL, view).forEach(arm);
  }

  /* ---------------- spotlight, tilt, magnetic buttons ---------------- */
  function setupPointerEffects() {
    let frame = 0;
    let last = null;
    let tilted = null;
    let magnet = null;

    const resetTilt = (el) => {
      if (!el) return;
      el.classList.remove("is-tilting");
      el.style.removeProperty("--rx");
      el.style.removeProperty("--ry");
    };
    const resetMagnet = (el) => {
      if (el) el.style.translate = "";
    };

    const apply = () => {
      frame = 0;
      if (!last) return;
      const { target, x, y } = last;

      const spot = target.closest(SPOT);
      if (spot) {
        const r = spot.getBoundingClientRect();
        spot.style.setProperty("--mx", (x - r.left).toFixed(1) + "px");
        spot.style.setProperty("--my", (y - r.top).toFixed(1) + "px");
      }

      const tilt = target.closest(TILT);
      if (tilt !== tilted) resetTilt(tilted);
      tilted = tilt;
      if (tilt) {
        const r = tilt.getBoundingClientRect();
        const px = (x - r.left) / r.width - 0.5;
        const py = (y - r.top) / r.height - 0.5;
        tilt.classList.add("is-tilting");
        tilt.style.setProperty("--ry", (px * 7).toFixed(2) + "deg");
        tilt.style.setProperty("--rx", (py * -7).toFixed(2) + "deg");
      }

      const button = target.closest(".btn-primary:not(:disabled)");
      if (button !== magnet) resetMagnet(magnet);
      magnet = button;
      if (button) {
        const r = button.getBoundingClientRect();
        const dx = x - (r.left + r.width / 2);
        const dy = y - (r.top + r.height / 2);
        button.style.translate = `${(dx * 0.18).toFixed(1)}px ${(dy * 0.28).toFixed(1)}px`;
      }

      const hero = target.closest(".progress-hero");
      if (hero) {
        const r = hero.getBoundingClientRect();
        hero.style.setProperty("--ox", ((x - r.left) / r.width - 0.5).toFixed(3));
        hero.style.setProperty("--oy", ((y - r.top) / r.height - 0.5).toFixed(3));
      }
    };

    document.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") return;
      last = { target: event.target, x: event.clientX, y: event.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
    }, { passive: true });

    document.addEventListener("pointerout", (event) => {
      if (event.relatedTarget && document.documentElement.contains(event.relatedTarget)) {
        if (tilted && !tilted.contains(event.relatedTarget)) { resetTilt(tilted); tilted = null; }
        if (magnet && !magnet.contains(event.relatedTarget)) { resetMagnet(magnet); magnet = null; }
        const hero = event.target.closest?.(".progress-hero");
        if (hero && !hero.contains(event.relatedTarget)) {
          hero.style.removeProperty("--ox");
          hero.style.removeProperty("--oy");
        }
        return;
      }
      resetTilt(tilted); tilted = null;
      resetMagnet(magnet); magnet = null;
    });
  }

  /* ---------------- page chrome ---------------- */
  function setupScrollChrome() {
    const bar = document.createElement("div");
    bar.className = "dash-scroll-progress";
    bar.setAttribute("aria-hidden", "true");
    document.body.append(bar);
    const topbar = $(".topbar");
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.setProperty("--p", max > 0 ? (window.scrollY / max).toFixed(4) : 0);
      topbar?.classList.toggle("is-scrolled", window.scrollY > 8);
    };
    window.addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(update); }, { passive: true });
    document.addEventListener("skinwise:view", () => requestAnimationFrame(update));
    update();
  }

  function setupCursorGlow() {
    const glow = document.createElement("div");
    glow.className = "dash-cursor-glow";
    glow.setAttribute("aria-hidden", "true");
    document.body.prepend(glow);
    const target = { x: innerWidth / 2, y: innerHeight / 2 };
    const pos = { ...target };
    let running = false;
    const tick = () => {
      pos.x += (target.x - pos.x) * 0.14;
      pos.y += (target.y - pos.y) * 0.14;
      glow.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`;
      if (Math.abs(target.x - pos.x) + Math.abs(target.y - pos.y) > 0.4) requestAnimationFrame(tick);
      else running = false;
    };
    window.addEventListener("pointermove", (event) => {
      target.x = event.clientX;
      target.y = event.clientY;
      glow.classList.add("is-live");
      if (!running) { running = true; requestAnimationFrame(tick); }
    }, { passive: true });
    document.addEventListener("pointerleave", () => glow.classList.remove("is-live"));
  }

  /* ---------------- trend chart readout ---------------- */
  function setupTrendReadout() {
    const body = $("#trend-body");
    if (!body) return;
    const guide = document.createElement("span");
    guide.className = "trend-guide";
    guide.setAttribute("aria-hidden", "true");
    const tip = document.createElement("span");
    tip.className = "trend-tip";
    tip.setAttribute("aria-hidden", "true");
    body.append(guide, tip);
    let hot = null;

    const hide = () => {
      body.classList.remove("is-reading");
      hot?.classList.remove("is-hot");
      hot = null;
    };

    const read = (event) => {
      const dots = $$("#trend-dots circle", body).filter((dot) => dot.dataset.value);
      if (!dots.length) return hide();
      const box = body.getBoundingClientRect();
      let best = null;
      let bestDistance = Infinity;
      dots.forEach((dot) => {
        const r = dot.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const distance = Math.abs(cx - event.clientX);
        if (distance < bestDistance) { bestDistance = distance; best = { dot, cx, cy: r.top + r.height / 2 }; }
      });
      if (!best) return hide();
      if (hot !== best.dot) {
        hot?.classList.remove("is-hot");
        hot = best.dot;
        hot.classList.add("is-hot");
        const label = hot.dataset.label ? `<em>${escapeHtml(hot.dataset.label)}</em>` : "";
        tip.innerHTML = `<strong>${hot.dataset.value}%</strong>${label}<small>${escapeHtml(hot.dataset.date || "")}</small>`;
      }
      const chart = $("#trend-chart", body);
      if (chart) body.style.setProperty("--guide-h", chart.getBoundingClientRect().height.toFixed(0) + "px");
      const x = best.cx - box.left;
      guide.style.transform = `translateX(${x.toFixed(1)}px)`;
      const half = tip.offsetWidth / 2;
      const clampedX = Math.min(Math.max(x, half + 4), box.width - half - 4);
      tip.style.left = clampedX.toFixed(1) + "px";
      tip.style.top = (best.cy - box.top).toFixed(1) + "px";
      body.classList.add("is-reading");
    };

    body.addEventListener("pointermove", read);
    body.addEventListener("pointerdown", read);
    body.addEventListener("pointerleave", hide);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
})();
