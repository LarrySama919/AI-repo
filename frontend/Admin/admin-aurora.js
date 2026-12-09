/* ==========================================================================
   Skinwise Admin — "Aurora" motion layer
   --------------------------------------------------------------------------
   Purely additive. This file never replaces, wraps or calls any function in
   admin.js / ui-extras.js / pro-shell.js. It only:
     1. glides one highlight pill between sidebar items,
     2. adds a live breadcrumb to the floating header,
     3. counts stat numbers up (see note below),
     4. adds insight chips under the usage chart (from the chart's own points)
        and feeds the attention donut its ring stops,
     5. flashes a thin progress hairline on navigation,
     6. swaps the logout dialog's icon chip for a person-walks-out-the-door scene.
   Remove the <script> tag in dashboard.html to disable everything here.

   Note on counters: admin.js already ships `animateCounters()`, but it only
   runs when a view is opened, so the first data load never counted up. It
   opts out of any element that has data-count-animated="true". We set that
   existing flag so there is exactly one counter running (this one), which
   also replays on every tab open and animates from the previous value when
   data refreshes.
   ========================================================================== */
(() => {
  "use strict";

  const app = document.querySelector('#app[data-profile-role="admin"]');
  if (!app) return;

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const raf = window.requestAnimationFrame.bind(window);

  /* ---------- helpers ---------------------------------------------------- */
  function retrigger(element, className) {
    element.classList.remove(className);
    void element.offsetWidth; // restart the CSS animation
    element.classList.add(className);
  }

  const formatters = new Map();
  function formatter(decimals) {
    if (!formatters.has(decimals)) {
      formatters.set(decimals, new Intl.NumberFormat(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }));
    }
    return formatters.get(decimals);
  }

  // Same number shapes admin.js produces: 12,840 · 98.6% · 3.4s · +12.5%
  const NUMBER_SHAPE = /^([+-]?)([\d,]+)(\.\d+)?(%|s)?$/;
  function parseStat(text) {
    const match = String(text).trim().match(NUMBER_SHAPE);
    if (!match) return null;
    const decimals = match[3] ? match[3].length - 1 : 0;
    const value = Number(`${match[1]}${match[2].replace(/,/g, "")}${match[3] || ""}`);
    if (!Number.isFinite(value)) return null;
    return { value, decimals, suffix: match[4] || "", plus: match[1] === "+" };
  }

  /* ---------- 1. Sidebar: gliding active pill ---------------------------- */
  const nav = app.querySelector(".side-nav");
  let pill = null;

  function placePill(animate = true) {
    if (!nav || !pill) return;
    const active = nav.querySelector(".side-item.is-active");
    if (!active) {
      pill.classList.remove("is-ready"); // e.g. a sub-page with no sidebar item
      return;
    }
    const firstPlacement = !pill.classList.contains("is-ready");
    const instant = !animate || firstPlacement;
    if (instant) pill.classList.add("no-anim");
    pill.style.setProperty("--aw-y", `${active.offsetTop}px`);
    pill.style.height = `${active.offsetHeight}px`;
    pill.classList.add("is-ready");
    if (instant) {
      void pill.offsetWidth;
      raf(() => pill.classList.remove("no-anim"));
    }
  }

  function trackPill(duration) {
    const end = performance.now() + duration;
    (function step(now) {
      placePill(false);
      if (now < end) raf(step);
    })(performance.now());
  }

  if (nav) {
    pill = document.createElement("span");
    pill.className = "aw-nav-pill no-anim";
    pill.setAttribute("aria-hidden", "true");
    nav.prepend(pill);
    nav.classList.add("aw-has-pill");

    new MutationObserver((records) => {
      if (records.every((record) => record.target === pill)) return;
      placePill(true);
    }).observe(nav, { subtree: true, attributes: true, attributeFilter: ["class"] });

    // collapse / expand changes item positions while it animates
    new MutationObserver(() => trackPill(380)).observe(app, {
      attributes: true,
      attributeFilter: ["class"],
    });

    if ("ResizeObserver" in window) new ResizeObserver(() => placePill(false)).observe(nav);
    window.addEventListener("resize", () => placePill(false), { passive: true });
    if (document.fonts?.ready) document.fonts.ready.then(() => placePill(false));
    placePill(false);
  }

  /* ---------- 2. Floating header: live breadcrumb ------------------------ */
  const topbar = app.querySelector(".topbar");
  let crumbPage = null;

  if (topbar) {
    const crumb = document.createElement("div");
    crumb.className = "aw-crumb";

    const root = document.createElement("span");
    root.className = "aw-crumb-root";
    root.textContent = "Skinwise";

    const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    chevron.setAttribute("viewBox", "0 0 24 24");
    chevron.setAttribute("fill", "none");
    chevron.setAttribute("stroke", "currentColor");
    chevron.setAttribute("stroke-width", "2");
    chevron.setAttribute("stroke-linecap", "round");
    chevron.setAttribute("stroke-linejoin", "round");
    chevron.setAttribute("aria-hidden", "true");
    const chevronPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    chevronPath.setAttribute("d", "m9 6 6 6-6 6");
    chevron.append(chevronPath);

    crumbPage = document.createElement("span");
    crumbPage.className = "aw-crumb-page";

    crumb.append(root, chevron, crumbPage);
    const menuToggle = topbar.querySelector(".menu-toggle");
    if (menuToggle) menuToggle.after(crumb);
    else topbar.prepend(crumb);

    const onScroll = () => topbar.classList.toggle("is-stuck", window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function syncCrumb() {
    if (!crumbPage) return;
    const title = app.querySelector(".view.is-active")?.dataset.title || "";
    if (crumbPage.textContent === title) return;
    crumbPage.textContent = title;
    if (!reduceMotion.matches) retrigger(crumbPage, "is-swapping");
  }

  /* ---------- 3. Navigation progress hairline ---------------------------- */
  const progress = document.createElement("div");
  progress.className = "aw-progress";
  progress.setAttribute("aria-hidden", "true");
  document.body.append(progress);

  function flashProgress() {
    if (reduceMotion.matches) return;
    progress.classList.remove("is-running");
    void progress.offsetWidth;
    progress.classList.add("is-running");
  }

  /* ---------- 4. Animated counters --------------------------------------- */
  function syncMeter(stat, parsed) {
    // "Analysis completion" / "Completion rate" style cards get a progress track
    if (!stat || !parsed || parsed.suffix !== "%") return;
    const label = stat.querySelector("p")?.textContent || "";
    if (!/completion|rate/i.test(label)) return;
    stat.dataset.awMeter = "true";
    stat.style.setProperty("--aw-pct", `${Math.min(100, Math.max(0, parsed.value))}%`);
  }

  function countUp(element, options = {}) {
    const text = element.textContent.trim();
    const target = parseStat(text);
    if (!target) return;

    syncMeter(element.closest(".stat"), target);

    const previous = options.fromPrevious ? parseStat(element.dataset.awFinal || "") : null;
    element.dataset.awFinal = text;
    if (reduceMotion.matches || element.dataset.awBusy) return;

    const magnitude = Math.abs(target.value);
    const startValue = previous && previous.decimals === target.decimals ? Math.abs(previous.value) : 0;
    if (magnitude < 2 && target.decimals === 0) return;
    if (startValue === magnitude) return;

    const format = formatter(target.decimals);
    const sign = target.value < 0 ? "-" : target.plus ? "+" : "";
    const smallest = target.decimals ? 10 ** -target.decimals : Math.min(1, magnitude);
    const duration = 650;
    const startedAt = performance.now();
    let lastWritten = null;

    element.dataset.awBusy = "1";
    (function frame(now) {
      // Someone else (admin.js) wrote a new value mid-count: stop and keep theirs.
      if (!element.isConnected || (lastWritten !== null && element.textContent !== lastWritten)) {
        delete element.dataset.awBusy;
        return;
      }
      const t = Math.min((now - startedAt) / duration, 1);
      const eased = t === 1 ? 1 : 1 - 2 ** (-10 * t);
      const current = startValue + (magnitude - startValue) * eased;
      lastWritten = t === 1 ? text : `${sign}${format.format(Math.max(smallest, current))}${target.suffix}`;
      element.textContent = lastWritten;
      if (t < 1) raf(frame);
      else delete element.dataset.awBusy;
    })(startedAt);
  }

  const isVisible = (element) => element.getClientRects().length > 0;

  function claimCounters(root) {
    // Use admin.js's own opt-out flag so only one counter runs.
    root.querySelectorAll?.(".stat-num").forEach((element) => {
      element.dataset.countAnimated = "true";
    });
  }

  const views = app.querySelector(".views");
  if (views) {
    claimCounters(views);

    new MutationObserver((records) => {
      let navigated = false;
      records.forEach((record) => {
        if (record.type === "attributes") {
          if (record.target.classList?.contains("view") && record.attributeName === "class") navigated = true;
          return;
        }
        if (record.type === "childList") {
          record.addedNodes.forEach((node) => {
            if (node.nodeType === 1) claimCounters(node);
          });
        }
        const node = record.target.nodeType === 3 ? record.target.parentElement : record.target;
        const stat = node?.closest?.(".stat-num");
        if (!stat || stat.dataset.awBusy) return;
        if (!isVisible(stat)) return; // hidden tabs replay when opened
        if (stat.dataset.awFinal === stat.textContent.trim()) return; // unchanged re-render
        countUp(stat, { fromPrevious: true });
      });
      if (navigated) onNavigate();
    }).observe(views, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  let lastViewId = app.querySelector(".view.is-active")?.id || "";
  function onNavigate() {
    const active = app.querySelector(".view.is-active");
    if (!active || active.id === lastViewId) return;
    lastViewId = active.id;
    syncCrumb();
    flashProgress();
    active.querySelectorAll(".stat-num").forEach((element) => {
      if (!element.dataset.awBusy) countUp(element);
    });
  }
  syncCrumb();

  /* ---------- 5. Donut ring (legend numbers -> conic stops) ------------- */
  // The existing CSS colours the ring from --donut-a/--donut-b, which nothing
  // sets, so the ring never showed. Derive our own stops from the legend.
  const attentionCard = app.querySelector("#view-overview .attention-list")?.closest(".card");

  function syncDonut() {
    const donut = attentionCard?.querySelector(".glass-donut");
    const values = Array.from(attentionCard?.querySelectorAll(".glass-donut-legend li b") || [])
      .map((node) => Number(node.textContent.replace(/[^\d.]/g, "")) || 0);
    if (!donut || values.length < 3) return;
    const total = values[0] + values[1] + values[2];
    if (!total) return;
    donut.style.setProperty("--aw-da", `${(values[0] / total * 100).toFixed(2)}%`);
    donut.style.setProperty("--aw-db", `${((values[0] + values[1]) / total * 100).toFixed(2)}%`);
  }

  if (attentionCard) {
    syncDonut();
    new MutationObserver(syncDonut).observe(attentionCard, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }

  /* ---------- 6. Chart insight chips ------------------------------------- */
  const chartHost = app.querySelector("#view-overview .chart-bars");
  const chartCard = chartHost?.closest(".card");

  function readChartPoints() {
    return Array.from(chartHost.querySelectorAll(".glass-area-point > title"))
      .map((title) => {
        const match = title.textContent.match(/^(.*?):\s*([\d,.]+)/);
        return match ? { label: match[1].trim(), value: Number(match[2].replace(/,/g, "")) } : null;
      })
      .filter((point) => point && Number.isFinite(point.value));
  }

  function insightChip(caption, value, note) {
    const chip = document.createElement("div");
    chip.className = "aw-insight";
    const small = document.createElement("small");
    small.textContent = caption;
    const strong = document.createElement("strong");
    strong.textContent = value;
    const span = document.createElement("span");
    span.textContent = note;
    chip.append(small, strong, span);
    return chip;
  }

  function buildInsights() {
    if (!chartHost || !chartCard) return;
    const points = readChartPoints();
    let box = chartCard.querySelector(":scope > .aw-insights");

    if (points.length < 2) {
      box?.remove();
      return;
    }

    const signature = points.map((point) => `${point.label}:${point.value}`).join("|");
    if (box?.dataset.signature === signature) return;

    const total = points.reduce((sum, point) => sum + point.value, 0);
    const peak = points.reduce((best, point) => (point.value > best.value ? point : best), points[0]);
    const average = Math.round(total / points.length);
    const number = formatter(0);

    if (!box) {
      box = document.createElement("div");
      box.className = "aw-insights";
      chartCard.append(box);
    }
    box.dataset.signature = signature;
    box.replaceChildren(
      insightChip("7-day total", number.format(total), "scans recorded"),
      insightChip("Peak day", number.format(peak.value), `on ${peak.label}`),
      insightChip("Daily average", number.format(average), "scans per day"),
    );
    box.querySelectorAll("strong").forEach((element) => countUp(element));
  }

  if (chartHost) {
    buildInsights();
    new MutationObserver(buildInsights).observe(chartHost, { childList: true, subtree: true });
  }

  /* ---------- 7. Logout dialog: person walks out through a door ----------- */
  // ui-extras.js's ask() fills #sw-confirm-mark with the "logout" icon. When
  // that icon appears we swap the little chip for an animated scene. The
  // dialog's buttons, copy and promise flow are untouched.
  const EXIT_SCENE = `
<svg class="aw-exit-scene" viewBox="0 0 340 104" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="aw-exit-light" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe7b8"/>
      <stop offset="1" stop-color="#ffb487"/>
    </linearGradient>
  </defs>
  <line class="aw-floor" x1="14" y1="90" x2="326" y2="90"/>
  <rect class="aw-light" x="248" y="19" width="48" height="71" rx="2"/>
  <rect class="aw-door" x="248" y="19" width="48" height="71" rx="2"/>
  <circle class="aw-knob" cx="289" cy="56" r="2.4"/>
  <rect class="aw-frame" x="246" y="17" width="52" height="73" rx="3"/>
  <g class="aw-person">
    <ellipse class="aw-shadow" cx="0" cy="1.5" rx="10" ry="2.2"/>
    <g class="aw-bob">
      <rect class="aw-bag" x="-12" y="-39" width="7" height="13" rx="2.5"/>
      <line class="aw-limb aw-leg aw-leg-a" x1="0" y1="-22" x2="0" y2="0"/>
      <line class="aw-limb aw-leg aw-leg-b" x1="0" y1="-22" x2="0" y2="0"/>
      <line class="aw-limb aw-torso" x1="0" y1="-22" x2="0" y2="-38"/>
      <line class="aw-limb aw-arm aw-arm-a" x1="0" y1="-36" x2="0" y2="-22"/>
      <line class="aw-limb aw-arm aw-arm-b" x1="0" y1="-36" x2="0" y2="-22"/>
      <circle class="aw-head" cx="1" cy="-47" r="6.5"/>
    </g>
  </g>
</svg>`;

  const confirmMark = document.querySelector("#sw-confirm-mark");
  if (confirmMark) {
    new MutationObserver(() => {
      if (confirmMark.querySelector(".aw-exit-scene")) return;
      if (confirmMark.querySelector('use[href="#i-logout"]')) {
        confirmMark.classList.add("aw-exit");
        confirmMark.setAttribute("role", "img");
        confirmMark.setAttribute("aria-label", "A person leaving through a door");
        confirmMark.innerHTML = EXIT_SCENE;
      } else {
        confirmMark.removeAttribute("role");
        confirmMark.removeAttribute("aria-label");
      }
    }).observe(confirmMark, { childList: true });
  }
})();
