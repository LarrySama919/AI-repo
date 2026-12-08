/* Skinwise light / dark theme.
   Loaded in <head> before the stylesheets so the saved theme is applied before
   the first paint (no flash of the wrong theme). Any button with
   [data-theme-toggle] switches it; the choice is kept in localStorage. */
(() => {
  const KEY = "skinwise.theme";
  const root = document.documentElement;
  const META = { light: "#f7f6f0", dark: "#24352f" };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const read = () => {
    try { return localStorage.getItem(KEY) === "dark" ? "dark" : "light"; } catch { return "light"; }
  };

  function syncControls() {
    const dark = root.dataset.theme === "dark";
    document.querySelectorAll("[data-theme-toggle]").forEach((el) => {
      el.setAttribute("aria-checked", String(dark));
      el.title = dark ? "Switch to light mode" : "Switch to dark mode";
    });
    document.querySelectorAll("[data-theme-switch]").forEach((el) => { el.checked = dark; });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = META[root.dataset.theme] || META.light;
  }

  function apply(theme) {
    root.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch { /* private mode: theme lasts this visit */ }
    syncControls();
    window.dispatchEvent(new CustomEvent("skinwise:theme", { detail: { theme } }));
  }

  function setTheme(theme, origin) {
    if (theme === root.dataset.theme) return;
    // Circular reveal from the toggle where the browser supports view transitions.
    if (!reduce && document.startViewTransition && origin) {
      const box = origin.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      root.classList.add("theme-switching");
      const transition = document.startViewTransition(() => apply(theme));
      transition.ready.then(() => {
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 750, easing: "cubic-bezier(.65, 0, .35, 1)", pseudoElement: "::view-transition-new(root)" },
        );
      }).catch(() => {});
      transition.finished.finally(() => root.classList.remove("theme-switching"));
      return;
    }
    // Fallback: a short colour fade.
    root.classList.add("theme-fading");
    apply(theme);
    setTimeout(() => root.classList.remove("theme-fading"), 650);
  }

  root.dataset.theme = read();

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-theme-toggle]");
    if (!button) return;
    setTheme(root.dataset.theme === "dark" ? "light" : "dark", button);
  });
  document.addEventListener("change", (event) => {
    const input = event.target.closest("[data-theme-switch]");
    if (input) setTheme(input.checked ? "dark" : "light", input.closest("label") || input);
  });

  // Toggles arrive later through the include loader, so keep their state in step.
  const watch = () => {
    syncControls();
    new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && (n.matches?.("[data-theme-toggle],[data-theme-switch]") || n.querySelector?.("[data-theme-toggle],[data-theme-switch]"))))) {
        syncControls();
      }
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) watch(); else document.addEventListener("DOMContentLoaded", watch, { once: true });

  window.skinwiseTheme = { get: () => root.dataset.theme, set: (t) => setTheme(t === "dark" ? "dark" : "light") };
})();
