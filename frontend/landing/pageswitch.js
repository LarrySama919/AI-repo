// Skinwise page switch — builds and plays the "scan portal" transition between landing pages.
// Load in <head> without defer, after any inline head scripts. Add data-arrive="always" to play the
// arrival on every load (info pages); otherwise it only plays after a switch from another page.
(() => {
  const d = document, root = d.documentElement;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const PAGES = {
    "landing_page.html": { word: "Home", a: "#8fd6a0", a2: "#e8b878" },
    "about.html": { word: "About", a: "#8fd6a0", a2: "#e8b878" },
    "privacy.html": { word: "Privacy", a: "#6fd3c0", a2: "#8fb6ff" },
    "terms.html": { word: "Terms", a: "#f0c070", a2: "#f09a6e" },
    "contact.html": { word: "Contact", a: "#ff9f80", a2: "#f0c070" },
  };
  const BG = "#0b1914", KEY = "xs-switch", EXIT_MS = 760, ARRIVE_FROM = 0.64;
  const dir = (p) => p.slice(0, p.lastIndexOf("/") + 1);
  const file = (p) => p.slice(p.lastIndexOf("/") + 1) || "landing_page.html";
  const here = location.pathname;

  // the exit stores the time it started, so looping motion can carry on from the same point
  let fromSwitch = false, elapsed = 0;
  try {
    const t = Number(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    if (t && Date.now() - t < 10000) { fromSwitch = true; elapsed = Date.now() - t; }
  } catch {}
  const always = d.currentScript?.dataset.arrive === "always";
  const arrive = (always || fromSwitch) && PAGES[file(here)];
  if (arrive) {
    root.classList.add("xs-arrive");
    root.style.setProperty("--xs-bg", BG);
    // a switch replaces the landing intro, it doesn't stack on top of it
    if (fromSwitch) root.classList.remove("landing-intro-pending");
  }

  const reticle = `<svg class="xs-reticle" viewBox="0 0 200 200">
    <circle class="r1" cx="100" cy="100" r="96"/><circle class="r2" cx="100" cy="100" r="80"/><circle class="r3" cx="100" cy="100" r="68"/>
    <path class="br" d="M48 66V48h18M134 48h18v18M152 134v18h-18M66 152H48v-18"/></svg>`;

  const build = (meta, mode) => {
    const el = d.createElement("div");
    el.className = `xs is-${mode}`;
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = `--a:${meta.a};--a2:${meta.a2};--bg:${BG}`;
    const petAsset = mode === "exit" || meta.word !== "Home"
      ? "skinwise-pet-rocket-frame0.png"
      : "skinwise-pet-core.png";
    const originalPet = mode === "arrive" && meta.word !== "Home"
      ? `<img class="xs-pet-original" src="${dir(here)}assets/skinwise-pet-rocket.png?v=1" alt="" decoding="sync" />`
      : "";
    const letters = [...meta.word].map((ch, i) => {
      const ang = Math.random() * Math.PI * 2, dist = 35 + Math.random() * 40;
      return `<span style="--i:${i};--dx:${(Math.cos(ang) * dist).toFixed(1)}vw;--dy:${(Math.sin(ang) * dist).toFixed(1)}vh;--r:${Math.round(Math.random() * 240 - 120)}deg">${ch}</span>`;
    }).join("");
    const run = Array.from({ length: 10 }, () => `<span>${meta.word}</span><i></i>`).join("");
    const tape = (c) => `<div class="xs-tape ${c}"><div>${run}${run}</div></div>`;
    el.innerHTML = `<div class="xs-cols">${Array.from({ length: 7 }, (_, i) => `<b style="--i:${i}"></b>`).join("")}</div>
      <div class="xs-flood"><span></span><span></span><span></span></div>
      <div class="xs-stage">
        ${tape("t1")}${tape("t2")}
        <div class="xs-word">${letters}</div>
        <div class="xs-scan">${reticle}<div class="xs-pet"><img class="xs-pet-frame0" src="${dir(here)}assets/${petAsset}?v=1" alt="" decoding="sync" />${originalPet}<span class="xs-beam"></span></div></div>
        <div class="xs-meta"><i class="xs-bar"></i><span class="xs-label">${mode === "exit" || fromSwitch ? "Opening" : "Scanning"} ${meta.word.toLowerCase()}<b>000%</b></span></div>
      </div>`;
    return el;
  };

  const count = (el, from, to, ms) => {
    const out = el.querySelector(".xs-label b"), start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / ms), p = from + (to - from) * (1 - Math.pow(1 - t, 3));
      el.style.setProperty("--p", p.toFixed(3));
      out.textContent = `${String(Math.round(p * 100)).padStart(3, "0")}%`;
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  // ── arrival ────────────────────────────────────────────────────────
  const playArrival = () => {
    const el = build(arrive, "arrive");
    if (fromSwitch) {
      el.classList.add("from-switch");
      el.style.setProperty("--el", `-${elapsed}ms`);
    }
    // Runs from <head>: hang the overlay on <html> right away rather than waiting for <body>,
    // so the first frame of the new page is already the full scene.
    root.appendChild(el);
    root.classList.add("xs-live");
    count(el, fromSwitch ? ARRIVE_FROM : 0, 1, 760);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.remove();
      root.classList.remove("xs-arrive", "xs-live");
    };
    const lastCol = el.querySelector(".xs-cols b:last-child");
    lastCol.addEventListener("animationend", finish);
    setTimeout(finish, 2600);
  };
  if (arrive) playArrival();

  // ── exit ───────────────────────────────────────────────────────────
  let leaving = false;
  d.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a || leaving || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target && a.target !== "_self") return;
    if (a.hasAttribute("download")) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || dir(u.pathname) !== dir(here)) return;
    const meta = PAGES[file(u.pathname)];
    if (!meta || u.pathname === here) return; // unknown page, or a jump within this one
    e.preventDefault();
    leaving = true;
    const start = Date.now();
    const el = build(meta, "exit");
    const x = e.clientX || innerWidth / 2, y = e.clientY || innerHeight / 2;
    el.style.setProperty("--x", `${x}px`);
    el.style.setProperty("--y", `${y}px`);
    d.body.append(el);
    count(el, 0, ARRIVE_FROM, EXIT_MS);
    try { sessionStorage.setItem(KEY, String(start)); } catch {}
    setTimeout(() => { location.href = u.href; }, EXIT_MS);
  });

  // coming back through the back/forward cache: clear any leftover overlay
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    leaving = false;
    d.querySelectorAll(".xs").forEach((n) => n.remove());
    root.classList.remove("xs-arrive", "xs-live");
    try { sessionStorage.removeItem(KEY); } catch {}
  });
})();
