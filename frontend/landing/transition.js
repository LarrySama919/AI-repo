// Page-switch transition. Runs only when navigating between pages (never on first load).
(() => {
  const root = document.documentElement;
  const KEY = "swt";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const base = (f) => new URL(f, document.currentScript ? document.currentScript.src : location.href).href;
  const RUN = base("assets/loader-run.gif"), WAVE = base("assets/loader-wave.gif");
  const arriving = root.classList.contains("sw-arrive");
  const release = () => { root.classList.remove("sw-arrive"); };
  if (reduce) { release(); try { sessionStorage.removeItem(KEY); } catch (e) {} return; }

  // ── overlay ──────────────────────────────────────────────────────────
  const el = document.createElement("div");
  el.id = "sw-transition"; el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<canvas></canvas><div class="swt-center">
    <div class="swt-kicker">Opening</div><div class="swt-title">Skinwise</div>
    <div class="swt-runner"><div class="swt-track"><div class="swt-fill"></div><div class="swt-ticks"></div></div>
      <div class="swt-mascot"><img alt="" /></div></div>
    <div class="swt-meta"><span class="swt-label">Loading</span><b class="swt-pct">0%</b></div></div>`;
  root.append(el);
  const $ = (s) => el.querySelector(s);
  const cv = $("canvas"), fill = $(".swt-fill"), mascot = $(".swt-mascot"), img = $(".swt-mascot img"), pct = $(".swt-pct"), label = $(".swt-label"), title = $(".swt-title"), kicker = $(".swt-kicker"), track = $(".swt-track");
  img.src = RUN;
  new Image().src = WAVE; // warm the wave GIF

  // ── contour-field shader ─────────────────────────────────────────────
  const gl = cv.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
  const U = {};
  let raf = 0, t0 = performance.now(), P = 0, mouse = [.5, .5], dprC = 1;
  if (gl) {
    const vs = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;
    const fs = `#version 300 es
precision highp float;
uniform vec2 r; uniform float t, p; uniform vec2 m; out vec4 o;
float h(vec2 s){ return fract(sin(dot(s, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 x){ vec2 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 x){ float a = .5, s = 0.; for(int i = 0; i < 5; i++){ s += a*n(x); x = x*2.03 + vec2(7.1, 3.7); a *= .5; } return s; }
void main(){
  vec2 uv = gl_FragCoord.xy / r;
  vec2 q = (gl_FragCoord.xy - .5*r) / min(r.x, r.y);
  vec2 mm = (m*r - .5*r) / min(r.x, r.y);
  float md = length(q - mm);
  q += normalize(q - mm + 1e-4) * .06 * exp(-md*md*7.);
  vec2 w = vec2(fbm(q*1.5 + vec2(0., t*.045)), fbm(q*1.5 + vec2(5.2, 1.3) - t*.035));
  float f = fbm(q*1.35 + 2.3*w + vec2(t*.028, 0.));
  float N = 16.;
  float v = f * N;
  float id = floor(v);
  float d = abs(fract(v) - .5);
  float fw = fwidth(v);
  float line = 1. - smoothstep(.5 - 1.5*fw - .38, .5 - .0*fw - .38 + fw, d + 0.0);
  line = smoothstep(.07 + fw*1.2, .0, d - .43 + .07) ; // thin ridge around each integer level
  float ridge = 1. - smoothstep(0., .06 + fw*1.4, .5 - d);
  float isIndex = step(.5, fract(id / 5. + .001)) ;
  // revealed region sweeps across, ragged along the field so it feels organic
  float front = mix(-.12, 1.12, p) + (w.x - .5) * .22;
  float rev = smoothstep(front + .015, front - .015, uv.x);
  float glow = exp(-abs(uv.x - front) * 34.) * step(.001, p) * step(p, .999);
  vec3 bg = vec3(.063, .137, .110);
  vec3 deep = vec3(.09, .22, .17), mint = vec3(.62, .86, .69), clay = vec3(.80, .47, .37), sand = vec3(.91, .72, .47);
  vec3 col = bg + (deep - bg) * smoothstep(.2, .8, f);
  // before the sweep: faint ridges; after: filled terraces + bright ridges
  float terr = fract(v);
  vec3 fillc = mix(deep, mix(vec3(.13, .33, .25), vec3(.2, .42, .32), f), terr * .8);
  col = mix(col, fillc, rev * .85);
  vec3 lc = mix(mint, mix(sand, clay, f), rev * isIndex * .9);
  col = mix(col, lc, ridge * mix(.16, .92, rev) * mix(.55, 1., isIndex));
  col += mint * glow * .45;
  // soft vignette keeps the centre readable for the title
  float vg = smoothstep(1.25, .25, length(uv - .5) * 1.5);
  col *= mix(.72, 1., vg);
  float cd = length((uv - .5) * vec2(r.x / r.y, 1.)); col = mix(col, bg, smoothstep(.55, .0, cd) * .38);
  o = vec4(col, 1.);
}`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(pr);
    if (gl.getProgramParameter(pr, gl.LINK_STATUS)) {
      gl.useProgram(pr);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, "a"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      ["r", "t", "p", "m"].forEach((k) => (U[k] = gl.getUniformLocation(pr, k)));
      U.ok = true;
    }
  }
  const resize = () => {
    dprC = Math.min(1.5, devicePixelRatio || 1);
    cv.width = Math.round(innerWidth * dprC); cv.height = Math.round(innerHeight * dprC);
    if (U.ok) gl.viewport(0, 0, cv.width, cv.height);
  };
  const frame = () => {
    if (!el.classList.contains("is-on")) { raf = 0; return; }
    if (U.ok) {
      gl.uniform2f(U.r, cv.width, cv.height); gl.uniform1f(U.t, (performance.now() - t0) / 1000);
      gl.uniform1f(U.p, P); gl.uniform2f(U.m, mouse[0], 1 - mouse[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    raf = requestAnimationFrame(frame);
  };
  addEventListener("pointermove", (e) => { mouse = [e.clientX / innerWidth, e.clientY / innerHeight]; }, { passive: true });
  addEventListener("resize", () => { if (el.classList.contains("is-on")) resize(); });

  // ── progress + mascot ────────────────────────────────────────────────
  const setP = (p) => {
    P = p;
    fill.style.transform = `scaleX(${p})`;
    mascot.style.transform = `translateX(${p * track.clientWidth}px)`;
    pct.textContent = `${Math.round(p * 100)}%`;
  };
  const hop = () => {
    // the shadow tracks the hop so the runner feels grounded
    const ph = performance.now() / 150;
    mascot.style.setProperty("--sh", String(1 - Math.abs(Math.sin(ph)) * .35));
  };
  const ease = (x) => 1 - Math.pow(1 - x, 2.4);
  const tween = (from, to, ms) => new Promise((res) => {
    const s = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - s) / ms);
      setP(from + (to - from) * ease(k)); hop();
      k < 1 ? requestAnimationFrame(step) : res();
    };
    requestAnimationFrame(step);
  });
  const open = () => { el.classList.add("is-on"); resize(); if (!raf) raf = requestAnimationFrame(frame); };
  const close = () => { el.classList.remove("is-on"); el.getAnimations().forEach((a) => a.cancel()); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const nameFor = (a) => {
    const txt = (a.dataset.swtTitle || a.textContent || "").replace(/[↗→↑]/g, "").replace(/\s+/g, " ").trim();
    if (txt && txt.length <= 22 && !/^(start|sign|explore|see|back)/i.test(txt)) return txt;
    const file = new URL(a.href, location.href).pathname.split("/").pop().replace(".html", "");
    return ({ about: "About us", contact: "Contact", privacy: "Privacy", terms: "Terms", landing_page: "Home", login: "Sign in" })[file] || "Skinwise";
  };

  // ── leaving: wipe in, run to 60%, navigate ───────────────────────────
  let leaving = false;
  document.addEventListener("click", async (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || leaving || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button || a.target === "_blank" || a.hasAttribute("download")) return;
    let u; try { u = new URL(a.href, location.href); } catch (err) { return; }
    if (!/^(https?|file):$/.test(u.protocol) || (u.protocol !== "file:" && u.origin !== location.origin)) return;
    if (u.pathname === location.pathname && u.search === location.search) return;
    e.preventDefault(); leaving = true;
    const name = nameFor(a);
    title.textContent = name; kicker.textContent = "Opening"; label.textContent = "Loading"; img.src = RUN; setP(0);
    el.style.clipPath = `circle(0px at ${e.clientX || innerWidth / 2}px ${e.clientY || innerHeight / 2}px)`;
    open();
    const wipe = el.animate([{ clipPath: `circle(0px at ${e.clientX || innerWidth / 2}px ${e.clientY || innerHeight / 2}px)` }, { clipPath: `circle(150vmax at ${e.clientX || innerWidth / 2}px ${e.clientY || innerHeight / 2}px)` }], { duration: 520, easing: "cubic-bezier(.7,0,.2,1)", fill: "forwards" });
    await wipe.finished.catch(() => {});
    await tween(0, .6, 700);
    try { sessionStorage.setItem(KEY, JSON.stringify({ t: Date.now(), name })); } catch (err) {}
    location.href = u.href;
  }, true);

  // ── arriving: finish the run, wave, wipe away ────────────────────────
  const arrive = async () => {
    let info = null;
    try { info = JSON.parse(sessionStorage.getItem(KEY) || "null"); sessionStorage.removeItem(KEY); } catch (e) {}
    if (!info || Date.now() - info.t > 9000) { release(); return; }
    title.textContent = info.name || "Skinwise"; kicker.textContent = "Opening"; label.textContent = "Loading"; img.src = RUN;
    el.style.clipPath = ""; setP(.6); open();
    release();                                    // page content is now covered by the overlay
    await Promise.race([new Promise((r) => (document.readyState === "complete" ? r() : addEventListener("load", r, { once: true }))), wait(2500)]); // never hold the visitor on a slow asset
    await tween(.6, 1, 520);
    img.src = WAVE; label.textContent = "Ready"; kicker.textContent = "Welcome";
    mascot.animate([{ transform: `translateX(${track.clientWidth}px) translateY(0)` }, { transform: `translateX(${track.clientWidth}px) translateY(-18px)` }, { transform: `translateX(${track.clientWidth}px) translateY(0)` }], { duration: 420, easing: "ease-out" });
    await wait(900);
    const out = el.animate([{ clipPath: "inset(0 0 0 0)" }, { clipPath: "inset(0 0 100% 0)" }], { duration: 650, easing: "cubic-bezier(.7,0,.2,1)", fill: "forwards" });
    await out.finished.catch(() => {});
    close();
  };
  if (arriving) arrive();

  addEventListener("pageshow", (e) => { if (e.persisted) { leaving = false; close(); release(); } });
})();
