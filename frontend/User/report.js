/* Report a problem: edge trigger + help-desk modal for the user dashboard.
   Sends to POST /api/me/reports; lists the user's own reports from GET /api/me/reports. */
(() => {
  const VIEW_NAMES = {
    overview: "Overview",
    scan: "Scan",
    history: "History",
    products: "Product guide",
    dermatologists: "Dermatologists",
    settings: "Settings",
  };
  const CATEGORY_NAMES = { account: "Account", privacy: "Privacy & data", product: "Products", other: "Something else" };
  const STATUS_NAMES = { pending: "Pending", in_progress: "In progress", resolved: "Resolved", dismissed: "Closed" };
  const METER_LEN = 94.25; // 2πr, r = 15
  const DESC_MAX = 4000;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let currentView = "overview";
  document.addEventListener("skinwise:view", (event) => { currentView = event.detail || currentView; });

  function token() {
    for (const name of ["localStorage", "sessionStorage"]) {
      try {
        const value = window[name].getItem("skinwise.access_token");
        if (value) return value;
      } catch { /* storage blocked */ }
    }
    return "";
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      cache: "no-store",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}`, ...(options.headers || {}) },
    });
    let body = null;
    try { body = await response.json(); } catch { /* empty body */ }
    if (!response.ok) {
      const detail = typeof body?.detail === "string" ? body.detail : null;
      const fallback = response.status === 401
        ? "Your session ended. Sign in again, then resend."
        : "Something went wrong on our side. Please try again.";
      throw new Error(detail || fallback);
    }
    return body;
  }

  function init() {
    const overlay = document.getElementById("report-modal");
    const trigger = document.querySelector("[data-report-open]");
    if (!overlay || !trigger || overlay.dataset.ready) return;
    overlay.dataset.ready = "1";

    const $ = (sel) => overlay.querySelector(sel);
    const $$ = (sel) => [...overlay.querySelectorAll(sel)];
    const form = $('[data-rp-pane="new"]');
    const stage = $(".rp-stage");
    const tabs = $$("[data-rp-tab]");
    const inkEl = $(".rp-tab-ink");
    const cats = $(".rp-cats");
    const subject = $("#rp-subject");
    const desc = $("#rp-desc");
    const meter = $(".rp-meter");
    const meterFill = $("[data-rp-meter]");
    const chars = $("[data-rp-chars]");
    const errorEl = $("[data-rp-error]");
    const submit = $(".rp-submit");
    const list = $("[data-rp-list]");
    const empty = $("[data-rp-empty]");
    const count = $("[data-rp-count]");
    const pageLabel = $("[data-rp-page]");
    const categoryIcons = Object.fromEntries(
      $$(".rp-cat input").map((input) => [input.value, input.nextElementSibling.querySelector(".rp-cat-icon").innerHTML]),
    );

    $$(".rp-rise").forEach((el, i) => el.style.setProperty("--i", i));

    let activePane = "new";
    let historyLoaded = false;
    let lastFocus = null;

    /* ---------- open / close ---------- */
    function open(origin = trigger) {
      if (!overlay.hidden && overlay.classList.contains("is-open")) return;
      lastFocus = document.activeElement;
      const rect = origin.getBoundingClientRect();
      const ox = origin === trigger ? rect.left + 30 : rect.left + rect.width / 2;
      overlay.style.setProperty("--ox", `${ox}px`);
      overlay.style.setProperty("--oy", `${rect.top + rect.height / 2}px`);
      pageLabel.textContent = VIEW_NAMES[currentView] || "Dashboard";
      overlay.classList.remove("is-closing");
      overlay.hidden = false;
      document.documentElement.style.overflow = "hidden";
      trigger.setAttribute("aria-expanded", "true");
      void overlay.offsetWidth; // start the reveal from the clipped state
      overlay.classList.add("is-open");
      requestAnimationFrame(moveInk);
      if (activePane === "success") showPane("new", { instant: true });
      setTimeout(() => (overlay.querySelector(".rp-cat input:checked") || overlay.querySelector(".rp-cat input")).focus({ preventScroll: true }), reducedMotion ? 0 : 420);
      if (!historyLoaded) loadHistory({ quiet: true });
    }

    function close() {
      if (overlay.hidden || !overlay.classList.contains("is-open")) return;
      overlay.classList.add("is-closing");
      overlay.classList.remove("is-open");
      trigger.setAttribute("aria-expanded", "false");
      document.documentElement.style.overflow = "";
      const finish = () => {
        if (overlay.classList.contains("is-open")) return;
        overlay.hidden = true;
        overlay.classList.remove("is-closing");
      };
      if (reducedMotion) finish();
      else setTimeout(finish, 560);
      (lastFocus && document.contains(lastFocus) ? lastFocus : trigger).focus({ preventScroll: true });
    }

    trigger.setAttribute("aria-expanded", "false");
    document.addEventListener("click", (event) => {
      const opener = event.target.closest("[data-report-open]");
      if (!opener) return;
      event.preventDefault();
      open(opener);
    });
    overlay.addEventListener("click", (event) => {
      if (event.target.closest("[data-report-close]")) close();
      const go = event.target.closest("[data-rp-go]");
      if (go) showPane(go.dataset.rpGo);
    });
    document.addEventListener("keydown", (event) => {
      if (overlay.hidden) return;
      if (event.key === "Escape") { event.preventDefault(); close(); return; }
      if (event.key !== "Tab") return;
      const focusable = $$("button, input, textarea, [tabindex]:not([tabindex='-1'])")
        .filter((el) => !el.disabled && el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });

    /* ---------- tabs + panes ---------- */
    const ORDER = { new: 0, success: 0, history: 1 };

    function moveInk() {
      const tabName = activePane === "history" ? "history" : "new";
      const tab = tabs.find((t) => t.dataset.rpTab === tabName);
      tabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      inkEl.style.setProperty("--ink-x", `${tab.offsetLeft}px`);
      inkEl.style.setProperty("--ink-w", `${tab.offsetWidth}px`);
    }

    function showPane(name, { instant = false } = {}) {
      if (name === activePane) return;
      const from = $(`[data-rp-pane="${activePane}"]`);
      const to = $(`[data-rp-pane="${name}"]`);
      stage.dataset.dir = ORDER[name] < ORDER[activePane] ? "back" : "forward";
      const startHeight = stage.offsetHeight;
      from.classList.remove("is-active");
      if (!instant && !reducedMotion) {
        from.classList.add("is-leaving");
        setTimeout(() => from.classList.remove("is-leaving"), 320);
      }
      to.classList.add("is-active");
      activePane = name;
      moveInk();
      if (!instant && !reducedMotion) {
        const endHeight = to.offsetHeight;
        stage.style.height = `${startHeight}px`;
        void stage.offsetHeight;
        stage.style.height = `${endHeight}px`;
        setTimeout(() => { stage.style.height = ""; }, 520);
      }
      if (name === "history") loadHistory();
    }

    tabs.forEach((tab) => tab.addEventListener("click", () => {
      showPane(tab.dataset.rpTab === "new" && activePane === "success" ? "new" : tab.dataset.rpTab);
    }));
    tabs.forEach((tab) => tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const next = tabs[(tabs.indexOf(tab) + 1) % tabs.length];
      next.focus();
      next.click();
    }));
    window.addEventListener("resize", () => { if (!overlay.hidden) moveInk(); });

    /* ---------- category cards: tilt + ripple origin ---------- */
    $$(".rp-cat").forEach((cat) => {
      const card = cat.querySelector(".rp-cat-card");
      if (!reducedMotion) {
        cat.addEventListener("pointermove", (event) => {
          const r = card.getBoundingClientRect();
          const x = (event.clientX - r.left) / r.width - 0.5;
          const y = (event.clientY - r.top) / r.height - 0.5;
          card.style.setProperty("--ry", `${x * 14}deg`);
          card.style.setProperty("--rx", `${-y * 14}deg`);
        });
        cat.addEventListener("pointerleave", () => {
          card.style.setProperty("--rx", "0deg");
          card.style.setProperty("--ry", "0deg");
        });
      }
      cat.addEventListener("pointerdown", (event) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${event.clientX - r.left}px`);
        card.style.setProperty("--my", `${event.clientY - r.top}px`);
      });
      cat.querySelector("input").addEventListener("change", () => {
        cats.classList.remove("is-invalid");
        clearError();
      });
    });

    /* ---------- fields ---------- */
    function updateMeter() {
      const length = desc.value.length;
      chars.textContent = length > 999 ? `${Math.floor(length / 100) / 10}k` : String(length);
      meterFill.style.strokeDashoffset = String(METER_LEN * (1 - Math.min(length / DESC_MAX, 1)));
      meter.classList.toggle("is-warm", length > DESC_MAX * 0.9);
    }
    desc.addEventListener("input", () => { updateMeter(); desc.closest(".rp-field").classList.remove("is-invalid"); clearError(); });
    subject.addEventListener("input", () => { subject.closest(".rp-field").classList.remove("is-invalid"); clearError(); });
    updateMeter();

    function clearError() { errorEl.classList.remove("is-shown"); }
    function showError(message) {
      errorEl.textContent = message;
      errorEl.classList.add("is-shown");
      form.classList.remove("rp-shake");
      void form.offsetWidth;
      form.classList.add("rp-shake");
    }

    /* ---------- submit ---------- */
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const category = form.querySelector('input[name="category"]:checked')?.value;
      const subjectText = subject.value.trim();
      let description = desc.value.trim();
      const problems = [];
      if (!category) { cats.classList.add("is-invalid"); problems.push("pick a topic"); }
      if (subjectText.length < 3) { subject.closest(".rp-field").classList.add("is-invalid"); problems.push("add a short summary"); }
      if (description.length < 10) { desc.closest(".rp-field").classList.add("is-invalid"); problems.push("describe what happened (10+ characters)"); }
      if (problems.length) {
        const text = problems.join(", ");
        showError(text.charAt(0).toUpperCase() + text.slice(1) + ".");
        return;
      }
      if (form.elements.context.checked) {
        description = `${description}\n\n— Sent from: ${VIEW_NAMES[currentView] || currentView} page`.slice(0, DESC_MAX);
      }

      submit.classList.add("is-busy");
      submit.disabled = true;
      clearError();
      const started = performance.now();
      try {
        const result = await api("/api/me/reports", {
          method: "POST",
          body: JSON.stringify({ category, subject: subjectText, description }),
        });
        // let the send animation land before switching panes
        const wait = reducedMotion ? 0 : Math.max(0, 750 - (performance.now() - started));
        await new Promise((resolve) => setTimeout(resolve, wait));
        $("[data-rp-ticket]").textContent = `#${String(result.report.id).padStart(4, "0")}`;
        form.reset();
        $$(".rp-field").forEach((field) => field.classList.remove("is-invalid"));
        updateMeter();
        historyLoaded = false;
        showPane("success");
        loadHistory({ quiet: true });
      } catch (error) {
        showError(error.message);
      } finally {
        submit.classList.remove("is-busy");
        submit.disabled = false;
      }
    });

    /* ---------- history ---------- */
    function formatDate(iso) {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return "";
      return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
        + " · " + date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    }

    function renderHistory(reports) {
      list.replaceChildren();
      empty.hidden = reports.length > 0;
      const open = reports.filter((r) => r.status === "pending" || r.status === "in_progress").length;
      count.hidden = open === 0;
      count.textContent = String(open);
      reports.forEach((report, i) => {
        const item = document.createElement("li");
        item.className = "rp-item";
        item.style.setProperty("--i", i);

        const icon = document.createElement("span");
        icon.className = "rp-item-icon";
        icon.innerHTML = categoryIcons[report.category] || categoryIcons.other;

        const main = document.createElement("div");
        main.className = "rp-item-main";
        const title = document.createElement("strong");
        title.textContent = report.subject;
        const meta = document.createElement("small");
        meta.textContent = `#${String(report.id).padStart(4, "0")} · ${CATEGORY_NAMES[report.category] || "Other"} · ${formatDate(report.createdAt)}`;
        main.append(title, meta);

        const status = document.createElement("span");
        status.className = `rp-status rp-status--${report.status}`;
        status.textContent = STATUS_NAMES[report.status] || report.status;

        item.append(icon, main, status);
        list.append(item);
      });
    }

    async function loadHistory({ quiet = false } = {}) {
      if (historyLoaded) return;
      if (!quiet) {
        empty.hidden = true;
        list.innerHTML = '<li class="rp-skel"></li><li class="rp-skel"></li><li class="rp-skel"></li>';
      }
      try {
        const result = await api("/api/me/reports");
        historyLoaded = true;
        renderHistory(result.reports || []);
      } catch (error) {
        if (quiet) return;
        list.replaceChildren();
        empty.hidden = false;
        empty.querySelector("strong").textContent = "Couldn't load your reports";
        empty.querySelector("span").textContent = error.message;
      }
    }

    /* ---------- one-time hint so people notice the tab ---------- */
    let hinted = false;
    try { hinted = localStorage.getItem("skinwise.report_hint") === "1"; } catch { /* ignore */ }
    if (!hinted && !reducedMotion) {
      setTimeout(() => {
        trigger.classList.add("is-peek");
        setTimeout(() => trigger.classList.remove("is-peek"), 2600);
        try { localStorage.setItem("skinwise.report_hint", "1"); } catch { /* ignore */ }
      }, 2600);
    }

    window.skinwiseReport = { open, close };
  }

  document.addEventListener("skinwise:ready", init);
  if (document.readyState !== "loading") init();
  else document.addEventListener("DOMContentLoaded", init);
})();
