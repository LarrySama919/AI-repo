/* Skinwise shared dashboard layer (admin + moderator).
   Adds: confirm dialogs with undo, account menu, notifications (admin),
   product detail panel, logout step, empty states and status animations.
   Loads after admin.js / moderator.js and builds on their markup. */
(() => {
  // Where "Switch to user account" goes. Change to your real user dashboard path.
  const USER_DASHBOARD_URL = "../User/dashboard.html";

  const $ = (selector, root = document) => root.querySelector(selector);
  const app = $("#app");
  if (!app) return;
  const role = app.dataset.profileRole === "moderator" ? "moderator" : "admin";
  const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const icon = (name, extra = "") => `<svg class="ico ${extra}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function notify(message) {
    const toast = $("#toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.remove("show"), 2800);
  }

  /* ---------- Mount shared markup ---------- */
  document.body.insertAdjacentHTML("beforeend", `
    <dialog class="detail-dialog confirm-dialog" id="sw-confirm" aria-labelledby="sw-confirm-title">
      <span class="confirm-mark" id="sw-confirm-mark"></span>
      <h2 id="sw-confirm-title"></h2>
      <p class="muted" id="sw-confirm-copy"></p>
      <div class="action-row"><button class="btn-primary" type="button" id="sw-confirm-ok"></button><button class="btn-ghost" type="button" id="sw-confirm-cancel">Cancel</button></div>
    </dialog>
    <div class="undo-toast" id="sw-undo" role="status" aria-live="polite"><span></span><button type="button">Undo</button></div>
    <div class="scrim" id="sw-scrim"></div>
    <aside class="drawer" id="sw-drawer" aria-label="Product details" aria-hidden="true">
      <header class="drawer-head">
        <div><img class="drawer-img" id="sw-drawer-img" alt="" hidden /><span class="eyebrow"><span class="eyebrow-dot"></span> Selected product</span><h2 id="sw-drawer-name"></h2><p class="muted" id="sw-drawer-sub"></p></div>
        <button class="drawer-close" type="button" data-drawer-close aria-label="Close panel">${icon("close")}</button>
      </header>
      <dl class="drawer-facts" id="sw-drawer-facts"></dl>
      <div class="drawer-actions">
        <button class="drawer-action" type="button" data-drawer="edit">${icon("pencil")}<span><strong>Edit product</strong><small>Change name, price, or description</small></span></button>
        <button class="drawer-action" type="button" data-drawer="reviews">${icon("star")}<span><strong>View product reviews</strong><small>See what customers said</small></span></button>
        <button class="drawer-action is-danger" type="button" data-drawer="delete">${icon("trash")}<span><strong>Archive product</strong><small>Removes it from active listings</small></span></button>
      </div>
    </aside>
    <div class="signed-out" id="sw-signout" role="alertdialog" aria-labelledby="sw-signout-title" aria-hidden="true">
      <div class="signed-out-card">
        <span class="confirm-mark is-good">${icon("check")}</span>
        <h2 id="sw-signout-title">You're logged out</h2>
        <p class="muted">Your ${role} session has ended. Thanks for keeping Skinwise safe.</p>
        <button class="btn-primary" type="button" id="sw-signin">Sign in again</button>
      </div>
    </div>`);

  /* ---------- Dialog helpers ---------- */
  async function closeDialog(dialog) {
    if (!dialog.open) return;
    if (reduce()) { dialog.close(); return; }
    dialog.classList.add("is-closing");
    await sleep(190);
    dialog.classList.remove("is-closing");
    dialog.close();
  }

  const confirmDialog = $("#sw-confirm");
  function ask({ title, copy, ok = "Confirm", danger = false, mark = "alert", reasonChoices }) {
    return new Promise((resolve) => {
      $("#sw-confirm-title").textContent = title;
      $("#sw-confirm-copy").textContent = copy;
      $("#sw-confirm-mark").innerHTML = icon(mark);
      $("#sw-confirm-mark").className = `confirm-mark${danger ? "" : " is-good"}`;
      let reasonField = $(".confirm-reason", confirmDialog);
      if (reasonChoices) {
        if (!reasonField) {
          reasonField = document.createElement("label");
          reasonField.className = "form-field confirm-reason";
          reasonField.innerHTML = "<span></span><select required></select>";
          $("#sw-confirm-copy").after(reasonField);
        }
        reasonField.querySelector("span").textContent = reasonChoices.label;
        const select = reasonField.querySelector("select");
        select.replaceChildren(new Option("Choose a reason", ""));
        reasonChoices.options.forEach((reason) => select.add(new Option(reason, reason)));
        reasonField.hidden = false;
      } else if (reasonField) {
        reasonField.hidden = true;
      }
      const okButton = $("#sw-confirm-ok");
      okButton.textContent = ok;
      okButton.classList.toggle("is-danger", danger);
      const reasonSelect = reasonChoices ? reasonField.querySelector("select") : null;
      okButton.disabled = Boolean(reasonSelect);
      const finish = (value) => {
        closeDialog(confirmDialog);
        resolve(value && reasonSelect ? { reason: reasonSelect.value } : value);
      };
      if (reasonSelect) reasonSelect.addEventListener("change", () => { okButton.disabled = !reasonSelect.value; });
      okButton.onclick = () => finish(!reasonSelect || Boolean(reasonSelect.value));
      $("#sw-confirm-cancel").onclick = () => finish(false);
      confirmDialog.oncancel = (event) => { event.preventDefault(); finish(false); };
      confirmDialog.showModal();
      if (reasonSelect) reasonSelect.focus();
      else okButton.focus();
    });
  }

  function undoToast(message, onUndo) {
    const toast = $("#sw-undo");
    toast.querySelector("span").textContent = message;
    toast.classList.add("show");
    clearTimeout(undoToast.timer);
    toast.querySelector("button").onclick = () => { onUndo(); toast.classList.remove("show"); };
    undoToast.timer = setTimeout(() => toast.classList.remove("show"), 6500);
  }

  /* ---------- Confirm before risky actions (with undo) ---------- */
  const COPY = {
    ban: (name) => ({ title: `Suspend ${name}?`, copy: "They will not be able to sign in until you reactivate the account.", ok: "Suspend user" }),
    demote: (name) => ({ title: `Remove moderator role from ${name}?`, copy: "They become a regular user and lose moderation tools.", ok: "Remove role" }),
    delete: (name) => {
      const isAdmin = role === "admin";
      return {
        title: `${isAdmin ? "Remove" : "Archive"} ${name}?`,
        copy: `The product will be removed from active listings but kept in the database. You can restore it from the ${isAdmin ? "Inactive" : "Archived"} filter.`,
        ok: isAdmin ? "Remove product" : "Archive product"
      };
    },
    "delete-sample-product": (name) => ({ title: `Remove ${name}?`, copy: "This removes the item from the current product view only. It will not change product records stored in the database.", ok: "Remove product" }),
    "remove-review": (name) => ({ title: `Remove ${name}?`, copy: "Remove a review only for a clear platform rule violation. Choose the rule that applies.", ok: "Remove review" }),
    hide: () => ({ title: "Hide this review?", copy: "Only hide a review when it breaks a rule. A low rating or honest criticism is not a reason to hide it. The review will leave the product guide, and you can undo this action.", ok: "Hide review" })
  };

  // admin.js / moderator.js call window.confirm(); we ask first, then let them proceed.
  window.confirm = () => window.__swOk === true;

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action]");
    if (!button || window.__swOk) return;
    const action = button.dataset.action;

    if (action === "logout") {
      event.stopImmediatePropagation();
      closeMenus();
      logout();
      return;
    }
    if (!COPY[action]) return;

    event.stopImmediatePropagation();
    const row = button.closest("tr, .review-entry");
    const name = button.dataset.user || button.dataset.productName
      || row?.querySelector("td strong, .review-head strong")?.textContent || "this record";
    const confirmation = await ask({
      ...COPY[action](name),
      ok: COPY[action](name).ok,
      danger: true,
      reasonChoices: action === "hide" || action === "remove-review" ? {
        label: "Which rule does this review break?",
        options: ["Spam or advertising", "Abusive or discriminatory language", "Private information", "Unrelated to the product or scan", "Other clear rule violation"]
      } : undefined
    });
    if (!confirmation) return;

    closeDrawer();
    const parent = row?.parentNode;
    const next = row?.nextSibling;
    if (action === "hide" || action === "remove-review") button.dataset.moderationReason = confirmation.reason;
    const leaves = role !== "admin" && row && (action === "delete" || action === "hide" || action === "remove-review" || (action === "demote" && $(".view.is-active")?.id === "view-moderators"));
    if (leaves && !reduce()) { row.classList.add("row-leaving"); await sleep(230); }

    window.__swOk = true;
    button.click();
    window.__swOk = false;

    if (!leaves) return;
    if (row.isConnected) { row.classList.remove("row-leaving"); return; }
    if (action === "demote") return;
    undoToast(action === "delete" ? `${name} deleted.` : action === "remove-review" ? `${name} removed.` : `Review hidden: ${confirmation.reason}.`, () => {
      row.classList.remove("row-leaving");
      delete row.dataset.moderationReason;
      parent.insertBefore(row, next && next.parentNode === parent ? next : null);
      row.classList.add("row-in");
      setTimeout(() => row.classList.remove("row-in"), 700);
    });
  }, true);

  /* ---------- Logout and switch account (flowchart: Logout > End) ---------- */
  async function logout() {
    if (!(await ask({ title: "Log out of Skinwise?", copy: "You'll need to sign in again to continue.", ok: "Log out", mark: "logout", danger: true }))) return;
    for (const storage of [sessionStorage, localStorage]) {
      storage.removeItem("skinwise.access_token");
      storage.removeItem("skinwise.user");
    }
    const screen = $("#sw-signout");
    screen.classList.add("show");
    screen.setAttribute("aria-hidden", "false");
    $("#sw-signin").focus();
  }
  $("#sw-signin").addEventListener("click", () => {
    window.location.assign("../login/login.html");
  });

  async function switchAccount() {
    const label = role === "admin" ? "admin" : "moderator";
    if (!(await ask({ title: "Switch to your user account?", copy: `You'll leave the ${label} workspace and open the regular Skinwise dashboard.`, ok: "Switch account", mark: "switch" }))) return;
    window.location.href = USER_DASHBOARD_URL;
  }

  /* ---------- Account menu (Account Setting: Edit profile / Switch / Logout) ---------- */
  const avatarButton = $(".avatar-btn");
  const menus = [];
  function closeMenus(except) {
    menus.forEach(({ wrap, trigger }) => {
      if (wrap === except) return;
      wrap.classList.remove("open");
      trigger.setAttribute("aria-expanded", "false");
    });
  }
  function registerMenu(wrap, trigger, onOpen) {
    menus.push({ wrap, trigger });
    trigger.setAttribute("aria-haspopup", "true");
    trigger.setAttribute("aria-expanded", "false");
    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const opening = !wrap.classList.contains("open");
      closeMenus(wrap);
      wrap.classList.toggle("open", opening);
      trigger.setAttribute("aria-expanded", String(opening));
      if (opening && onOpen) onOpen();
    });
  }

  if (avatarButton) {
    avatarButton.removeAttribute("data-go");
    avatarButton.setAttribute("aria-label", "Open account menu");
    const wrap = document.createElement("div");
    wrap.className = "account";
    avatarButton.before(wrap);
    wrap.append(avatarButton);
    wrap.insertAdjacentHTML("beforeend", `
      <div class="menu account-menu" role="menu">
        <div class="menu-head"><strong id="sw-menu-name"></strong><small id="sw-menu-email"></small></div>
        <button type="button" role="menuitem" data-go="settings">${icon("user-edit")}<span>Edit profile</span></button>
        <button type="button" role="menuitem" data-switch>${icon("switch")}<span>Switch to user account</span></button>
        <hr />
        <button type="button" role="menuitem" class="is-danger" data-action="logout">${icon("logout")}<span>Log out</span></button>
      </div>`);
    registerMenu(wrap, avatarButton, () => {
      $("#sw-menu-name").textContent = $("[data-profile-name]")?.textContent || "";
      $("#sw-menu-email").textContent = $("#profile-form")?.elements.namedItem("email")?.value || "";
    });
    wrap.querySelector("[data-switch]").addEventListener("click", () => { closeMenus(); switchAccount(); });
    wrap.querySelectorAll("[data-go]").forEach((item) => item.addEventListener("click", () => closeMenus()));
  }

  /* ---------- Notifications (admin flowchart: Admin Dashboard > View Notifications) ---------- */
  if (role === "admin") {
    let notices = [];
    const preferenceStorageKey = "skinwise-admin-notification-preferences";
    const defaultPreferences = { reviewReports: true, supportReports: true, issues: true };
    let notificationPreferences = { ...defaultPreferences };
    try {
      const savedPreferences = window.localStorage.getItem(preferenceStorageKey);
      if (savedPreferences) {
        const parsedPreferences = JSON.parse(savedPreferences);
        if (parsedPreferences && typeof parsedPreferences === "object" && !Array.isArray(parsedPreferences)) {
          Object.keys(defaultPreferences).forEach((key) => {
            if (typeof parsedPreferences[key] === "boolean") {
              notificationPreferences[key] = parsedPreferences[key];
            }
          });
        }
      }
    } catch {
      notify("Notification preferences could not be loaded; defaults are being used.");
    }
    const actions = $(".topbar-actions");
    actions.insertAdjacentHTML("afterbegin", `
      <div class="account notif">
        <button class="icon-btn" type="button" id="sw-bell" aria-label="Notifications">${icon("bell")}<b class="badge" id="sw-badge"></b></button>
        <div class="menu notif-menu" role="dialog" aria-label="Notifications">
          <div class="menu-head menu-head-row"><strong>Notifications</strong><button type="button" class="link-btn" id="sw-read-all">Mark all read</button></div>
          <div id="sw-notices"></div>
        </div>
      </div>`);
    const renderNotices = () => {
      const visibleNotices = notices.filter((notice) => notificationPreferences[notice.preference]);
      $("#sw-notices").innerHTML = visibleNotices.length ? visibleNotices.map((n) => `
        <button type="button" class="notice${n.unread ? " is-unread" : ""}" data-go="${n.go}" data-notice="${n.id}">
          <span class="notice-icon">${icon(n.icon)}</span><span><strong>${esc(n.title)}</strong><small>${esc(n.meta)}</small></span>
        </button>`).join("") : `<div class="notification-empty"><strong>No notifications to show</strong><small>There is nothing needing your attention right now.</small></div>`;
      const unread = visibleNotices.filter((n) => n.unread).length;
      const badge = $("#sw-badge");
      badge.textContent = unread ? String(unread) : "";
      badge.hidden = !unread;
      $("#sw-read-all").disabled = !unread;
    };
    document.querySelectorAll("[data-admin-notification]").forEach((input) => {
      const preference = input.dataset.adminNotification;
      if (!(preference in defaultPreferences)) return;
      input.checked = notificationPreferences[preference];
      input.addEventListener("change", () => {
        const previous = notificationPreferences[preference];
        notificationPreferences[preference] = input.checked;
        try {
          window.localStorage.setItem(preferenceStorageKey, JSON.stringify(notificationPreferences));
        } catch {
          notificationPreferences[preference] = previous;
          input.checked = previous;
          notify("Notification preferences could not be saved in this browser.");
          return;
        }
        renderNotices();
        notify(input.checked ? "Notification type enabled." : "Notification type muted.");
      });
    });
    const setNotices = (counts) => {
      notices = [];
      if (counts.reviewReports) notices.push({
        id: "review-reports", preference: "reviewReports", icon: "star",
        title: `${counts.reviewReports} product review reports pending`,
        meta: "Product reviews · from database", go: "reviews", unread: true
      });
      if (counts.issues) notices.push({
        id: "analysis-issues", preference: "issues", icon: "alert",
        title: `${counts.issues} analysis issues need review`,
        meta: "AI analysis · from database", go: "detection-errors", unread: true
      });
      if (counts.supportReports) notices.push({
        id: "support-reports", preference: "supportReports", icon: "flag",
        title: `${counts.supportReports} support reports need attention`,
        meta: "User reports · from database", go: "user-reports", unread: true
      });
      renderNotices();
    };
    window.addEventListener("skinwise-admin-notifications", (event) => setNotices(event.detail || {}));
    setNotices(window.skinwiseAdminNotificationCounts || {});
    const bellWrap = $(".notif");
    registerMenu(bellWrap, $("#sw-bell"));
    $("#sw-notices").addEventListener("click", (event) => {
      const item = event.target.closest("[data-notice]");
      if (!item) return;
      notices.find((n) => n.id === item.dataset.notice).unread = false;
      renderNotices();
      closeMenus();
    });
    $("#sw-read-all").addEventListener("click", () => { notices.forEach((n) => { n.unread = false; }); renderNotices(); });
  }

  document.addEventListener("click", (event) => { if (!event.target.closest(".account")) closeMenus(); });

  /* ---------- Product detail panel (flowchart: Select Product > Edit / Reviews / Delete) ---------- */
  const drawer = $("#sw-drawer");
  const scrim = $("#sw-scrim");
  let drawerRow = null;
  let drawerOpener = null;

  function openDrawer(row, opener) {
    drawerRow = row;
    drawerOpener = opener || null;
    const cells = row.children;
    const name = row.querySelector("td strong")?.textContent || "Product";
    const img = row.querySelector(".product-img");
    $("#sw-drawer-img").hidden = !img;
    if (img) $("#sw-drawer-img").src = img.src;
    $("#sw-drawer-name").textContent = name;
    $("#sw-drawer-sub").textContent = cells[1]?.querySelector("small")?.textContent || "";
    const status = cells[6]?.querySelector(".pill");
    $("#sw-drawer-facts").innerHTML = `
      <div><dt>Description</dt><dd>${esc(cells[2]?.textContent || "—")}</dd></div>
      <div><dt>Category</dt><dd>${esc(cells[3]?.textContent || "—")}</dd></div>
      <div><dt>Price</dt><dd>${esc(cells[4]?.textContent || "—")}</dd></div>
      <div><dt>Reviews</dt><dd>${esc(cells[5]?.textContent || "—")}</dd></div>
      <div><dt>Status</dt><dd><span class="${esc(status?.className || "pill")}">${esc(status?.textContent || "—")}</span></dd></div>`;
    drawer.classList.add("open");
    scrim.classList.add("show");
    drawer.setAttribute("aria-hidden", "false");
    drawer.querySelector("[data-drawer-close]").focus();
  }
  function closeDrawer() {
    if (!drawer.classList.contains("open")) return;
    drawer.classList.remove("open");
    scrim.classList.remove("show");
    drawer.setAttribute("aria-hidden", "true");
    drawerOpener?.focus?.();
  }

  document.addEventListener("click", (event) => {
    const select = event.target.closest('[data-action="select-product"]');
    if (select) { const row = select.closest("tr"); if (row) openDrawer(row, select); return; }
    const row = event.target.closest("#view-products tbody tr");
    if (row && !event.target.closest("button, a, input, select")) row.querySelector('[data-action="select-product"]')?.click();
    if (event.target.closest("[data-drawer-close]") || event.target === scrim) closeDrawer();

    const choice = event.target.closest("[data-drawer]");
    if (!choice || !drawerRow) return;
    const target = drawerRow;
    const name = target.querySelector("td strong")?.textContent || "this product";
    if (choice.dataset.drawer === "edit") { closeDrawer(); target.querySelector('[data-action="edit"]')?.click(); }
    if (choice.dataset.drawer === "delete") target.querySelector('[data-action="delete"]')?.click();
    if (choice.dataset.drawer === "reviews") {
      closeDrawer();
      $('.side-item[data-view="reviews"]')?.click();
      const search = $("#global-search");
      search.value = name;
      search.dispatchEvent(new Event("input", { bubbles: true }));
      notify(`Showing reviews for ${name}.`);
    }
  });

  /* ---------- Search also filters review cards (admin) ---------- */
  $("#global-search")?.addEventListener("input", (event) => {
    const query = event.target.value.trim().toLowerCase();
    $(".view.is-active")?.querySelectorAll(".review-entry").forEach((card) => { card.hidden = !!query && !card.textContent.toLowerCase().includes(query); });
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest("[data-view], [data-go]")) return;
    setTimeout(() => { if (!$("#global-search")?.value) document.querySelectorAll(".review-entry[hidden]").forEach((card) => { card.hidden = false; }); });
  });

  /* ---------- Empty states + status-change animation ---------- */
  function syncEmpty() {
    document.querySelectorAll(".table-card, .review-grid").forEach((card) => {
      const items = [...card.querySelectorAll(card.classList.contains("review-grid") ? ".review-entry" : "tbody tr")];
      const none = !items.some((item) => !item.hidden);
      let empty = card.querySelector(":scope > .table-empty");
      if (none && !empty) {
        card.insertAdjacentHTML("beforeend", `<div class="table-empty">${icon("search")}<strong></strong><span></span></div>`);
        empty = card.querySelector(":scope > .table-empty");
      }
      if (!empty) return;
      empty.hidden = !none;
      if (empty.dataset.preserveCopy === "true") return;
      empty.querySelector("strong").textContent = items.length ? "Nothing matches" : "Nothing here yet";
      empty.querySelector("span").textContent = items.length ? "Clear the search or change the filter to see more." : "New items will show up here.";
    });
  }
  function flash(pill) {
    if (reduce()) return;
    pill.classList.remove("pill-flash");
    void pill.offsetWidth;
    pill.classList.add("pill-flash");
  }
  let syncFrame;
  const views = $(".views");
  if (views) {
    new MutationObserver((mutations) => {
      const counting = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest(".stat-num");
      if (mutations.every((m) => counting(m.target))) return;
      cancelAnimationFrame(syncFrame);
      syncFrame = requestAnimationFrame(syncEmpty);
      mutations.forEach((m) => {
        if (m.type !== "childList") return;
        const pill = (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest(".pill");
        if (pill) flash(pill);
      });
    }).observe(views, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
  }
  syncEmpty();

  window.Skinwise = { ask, notify, closeDialog, icon };

  /* ---------- Keyboard ---------- */
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    closeMenus();
    if (!$("dialog[open]")) closeDrawer();
  });
})();

/* ---------- Additive glass dashboard presentation ---------- */
(() => {
  const app = document.querySelector('.app[data-profile-role="admin"]');
  if (!app) return;

  const themeToggle = app.querySelector(".glass-theme-toggle");
  const themeKey = "skinwise-dashboard-theme";
  const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
  let savedTheme = null;
  try {
    savedTheme = window.localStorage.getItem(themeKey);
  } catch (error) {
    console.error("Skinwise theme preference could not be read.", error);
  }

  function applyTheme(theme) {
    const dark = theme === "dark";
    app.dataset.theme = dark ? "dark" : "light";
    themeToggle.setAttribute("aria-pressed", String(dark));
    themeToggle.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    themeToggle.title = dark ? "Switch to light mode" : "Switch to dark mode";
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = dark ? "#101b18" : "#e9eee4";
  }

  applyTheme(savedTheme === "light" || savedTheme === "dark"
    ? savedTheme
    : colorScheme.matches ? "dark" : "light");
  themeToggle.addEventListener("click", () => {
    const nextTheme = app.dataset.theme === "dark" ? "light" : "dark";
    try {
      window.localStorage.setItem(themeKey, nextTheme);
      savedTheme = nextTheme;
    } catch (error) {
      console.error("Skinwise theme preference could not be saved.", error);
    }
    applyTheme(nextTheme);
  });
  const onSystemThemeChange = (event) => {
    if (savedTheme !== "light" && savedTheme !== "dark") applyTheme(event.matches ? "dark" : "light");
  };
  if (colorScheme.addEventListener) colorScheme.addEventListener("change", onSystemThemeChange);
  else colorScheme.addListener(onSystemThemeChange);

  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  const overview = app.querySelector("#view-overview");
  if (!overview) return;

  const trendValues = [
    { value: "▲ 12%", className: "glass-trend-up", label: "Illustrative increase of 12 percent" },
    { value: "▼ 4%", className: "glass-trend-down", label: "Illustrative decrease of 4 percent" },
    { value: "▲ 8%", className: "glass-trend-up", label: "Illustrative increase of 8 percent" },
    { value: "▲ 3%", className: "glass-trend-up", label: "Illustrative increase of 3 percent" },
  ];
  const sparklinePaths = [
    "M2 19 L14 16 L25 17 L37 10 L49 13 L61 6 L72 3",
    "M2 4 L14 7 L25 5 L37 13 L49 10 L61 18 L72 20",
    "M2 18 L14 12 L25 15 L37 8 L49 10 L61 5 L72 3",
    "M2 16 L14 17 L25 10 L37 12 L49 7 L61 8 L72 3",
  ];

  function updateStats() {
    overview.querySelectorAll(".stat").forEach((card, index) => {
      const number = card.querySelector(".stat-num");
      if (!number) return;
      const value = number.textContent.trim();
      if (!value || /loading/i.test(value)) return;
      const numeric = Number(value.replace(/[,%s]/g, "").replace(/,/g, ""));
      const noData = value === "—" || value === "-" || numeric === 0;
      let hint = card.querySelector(".glass-no-data");
      let meta = card.querySelector(".glass-stat-meta");

      if (noData) {
        if (!hint) {
          hint = document.createElement("small");
          hint.className = "glass-no-data";
          hint.textContent = "No data yet";
          number.after(hint);
        }
        hint.hidden = false;
        if (meta) meta.hidden = true;
        return;
      }

      if (hint) hint.hidden = true;
      if (!meta) {
        meta = document.createElement("div");
        meta.className = "glass-stat-meta";
        const sparkline = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        sparkline.setAttribute("viewBox", "0 0 74 24");
        sparkline.setAttribute("class", "glass-sparkline");
        sparkline.setAttribute("aria-hidden", "true");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", sparklinePaths[index % sparklinePaths.length]);
        sparkline.append(path);
        const trend = document.createElement("span");
        const trendValue = trendValues[index % trendValues.length];
        trend.className = `glass-trend ${trendValue.className}`;
        trend.textContent = trendValue.value;
        trend.title = trendValue.label;
        trend.setAttribute("aria-label", trendValue.label);
        meta.append(sparkline, trend);
        number.after(meta);
      }
      meta.hidden = false;
    });
  }

  updateStats();
  new MutationObserver(updateStats).observe(overview, {
    subtree: true,
    childList: true,
    characterData: true,
  });

  let chartId = 0;
  const samplePoints = [
    { label: "Mon", value: 18 },
    { label: "Tue", value: 31 },
    { label: "Wed", value: 25 },
    { label: "Thu", value: 48 },
    { label: "Fri", value: 39 },
    { label: "Sat", value: 66 },
    { label: "Sun", value: 57 },
  ];

  function svgNode(name, attributes = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  function renderAreaChart(host) {
    if (host.firstElementChild?.classList.contains("glass-area-chart")) return;
    const bars = Array.from(host.children).filter((child) => child.matches("div"));
    let points = bars.map((bar, index) => {
      const stem = bar.querySelector("i");
      const label = bar.querySelector("small")?.textContent.trim();
      const source = stem?.title || stem?.style.getPropertyValue("--height") || "";
      return {
        label: label || `Day ${index + 1}`,
        value: Number.parseFloat(source.replace(/,/g, "")) || 0,
      };
    });
    const sample = points.length < 2 || points.every((point) => point.value <= 0);
    if (sample) points = samplePoints;

    const maximum = Math.max(...points.map((point) => point.value), 1);
    const left = 44;
    const right = 686;
    const bottom = 194;
    const top = 23;
    const step = points.length > 1 ? (right - left) / (points.length - 1) : 0;
    const mapped = points.map((point, index) => ({
      ...point,
      x: left + step * index,
      y: bottom - (point.value / maximum) * (bottom - top),
    }));
    let linePath = `M ${mapped[0].x} ${mapped[0].y}`;
    for (let index = 0; index < mapped.length - 1; index += 1) {
      const start = mapped[index];
      const end = mapped[index + 1];
      const control = (end.x - start.x) * .42;
      linePath += ` C ${start.x + control} ${start.y}, ${end.x - control} ${end.y}, ${end.x} ${end.y}`;
    }

    chartId += 1;
    const gradientId = `admin-glass-area-${chartId}`;
    const svg = svgNode("svg", {
      class: "glass-area-chart",
      viewBox: "0 0 720 232",
      role: "img",
      "aria-label": `Platform usage area chart. ${sample ? "Sample data." : "Live data."}`,
    });
    const title = svgNode("title");
    title.textContent = `Platform usage ${sample ? "sample" : "live"} data`;
    const defs = svgNode("defs");
    const gradient = svgNode("linearGradient", { id: gradientId, x1: "0", y1: "0", x2: "0", y2: "1" });
    gradient.append(
      svgNode("stop", { offset: "0%", "stop-color": "#318255", "stop-opacity": ".5" }),
      svgNode("stop", { offset: "100%", "stop-color": "#318255", "stop-opacity": "0" }),
    );
    defs.append(gradient);
    const grid = svgNode("g");
    [42, 91, 140, 189].forEach((y) => grid.append(svgNode("line", {
      class: "glass-area-grid", x1: "35", x2: "697", y1: String(y), y2: String(y),
    })));
    const fill = svgNode("path", {
      class: "glass-area-fill",
      d: `${linePath} L ${right} ${bottom} L ${left} ${bottom} Z`,
    });
    fill.style.setProperty("--glass-chart-fill", `url(#${gradientId})`);
    const line = svgNode("path", { class: "glass-area-line", d: linePath });
    const pointGroup = svgNode("g");
    const labelGroup = svgNode("g");
    mapped.forEach((point) => {
      const marker = svgNode("circle", {
        class: "glass-area-point", cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: "5",
      });
      const tooltip = svgNode("title");
      tooltip.textContent = `${point.label}: ${point.value} scans`;
      marker.append(tooltip);
      pointGroup.append(marker);
      const label = svgNode("text", {
        class: "glass-area-label", x: point.x.toFixed(2), y: "222", "text-anchor": "middle",
      });
      label.textContent = point.label;
      labelGroup.append(label);
    });
    svg.append(title, defs, grid, fill, line, pointGroup, labelGroup);
    host.replaceChildren(svg);

    const existingBadge = host.nextElementSibling;
    if (sample) {
      const badge = existingBadge?.classList.contains("glass-chart-sample")
        ? existingBadge
        : document.createElement("span");
      badge.className = "glass-chart-sample";
      badge.textContent = "Sample data";
      badge.setAttribute("aria-label", "Sample data shown because no scan history is available");
      if (badge !== existingBadge) host.after(badge);
    } else if (existingBadge?.classList.contains("glass-chart-sample")) {
      existingBadge.remove();
    }
  }

  app.querySelectorAll("#view-overview .chart-bars, #view-usage-reports .chart-bars").forEach((host) => {
    renderAreaChart(host);
    new MutationObserver(() => renderAreaChart(host)).observe(host, { childList: true, subtree: true });
  });

  const attentionList = app.querySelector("#view-overview .attention-list");
  if (attentionList) {
    const attentionItems = Array.from(attentionList.children);
    const emptyItem = document.createElement("li");
    emptyItem.className = "glass-empty-state";
    emptyItem.hidden = true;
    emptyItem.innerHTML = '<span class="glass-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><path d="M8 12h8"></path></svg></span><span>Everything is clear. No items need attention.</span>';
    attentionList.append(emptyItem);

    function attentionLoadFailed() {
      return /could not|failed|unavailable|error/i.test(
        overview.querySelector(".date-stamp b")?.textContent || ""
      );
    }

    function updateAttention() {
      if (attentionLoadFailed()) {
        attentionItems.forEach((item) => { item.hidden = true; });
        if (!emptyItem.classList.contains("glass-error-state")) {
          emptyItem.classList.add("glass-error-state");
          emptyItem.innerHTML = '<span class="glass-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3 22 21H2z"></path><path d="M12 9v5m0 3h.01"></path></svg></span><span>Attention items could not be loaded. Check your connection and try again.</span>';
        }
        emptyItem.hidden = false;
        return;
      }
      if (emptyItem.classList.contains("glass-error-state")) {
        emptyItem.classList.remove("glass-error-state");
        emptyItem.innerHTML = '<span class="glass-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><path d="M8 12h8"></path></svg></span><span>Everything is clear. No items need attention.</span>';
      }
      if (attentionItems.some((item) => /loading/i.test(item.textContent))) return;
      const counts = attentionItems.map((item) => Number(
        (item.textContent.match(/\b(\d[\d,]*)\b/) || [])[1]?.replace(/,/g, "") || 0
      ));
      const hasItems = counts.some((value) => value > 0);
      attentionItems.forEach((item) => { item.hidden = !hasItems; });
      emptyItem.hidden = hasItems;
    }

    function updateDonut() {
      if (attentionLoadFailed()) {
        attentionList.parentElement.querySelector(":scope > .glass-donut-panel")?.remove();
        return;
      }
      if (attentionItems.some((item) => /loading/i.test(item.textContent))) return;
      renderDonut(attentionList, attentionItems, ["Reviews", "AI issues", "Support"]);
    }

    const connectionStatus = overview.querySelector(".date-stamp b");
    if (connectionStatus) {
      new MutationObserver(() => {
        updateAttention();
        updateDonut();
      }).observe(connectionStatus, { childList: true, subtree: true, characterData: true });
    }
    updateAttention();
    updateDonut();
    new MutationObserver(() => {
      updateAttention();
      updateDonut();
    }).observe(attentionList, { childList: true, subtree: true, characterData: true });
  }

  function renderDonut(list, items, labels) {
    let panel = list.parentElement.querySelector(":scope > .glass-donut-panel");
    if (!panel) {
      panel = document.createElement("div");
      panel.className = "glass-donut-panel";
      const donut = document.createElement("div");
      donut.className = "glass-donut";
      donut.setAttribute("role", "img");
      const total = document.createElement("strong");
      donut.append(total);
      const legend = document.createElement("ul");
      legend.className = "glass-donut-legend";
      panel.append(donut, legend);
      list.after(panel);
    }

    const donut = panel.querySelector(".glass-donut");
    const totalNode = donut.querySelector("strong");
    const values = items.map((item) => Number(
      (item.textContent.match(/\b(\d[\d,]*)\b/) || [])[1]?.replace(/,/g, "") || 0
    ));
    const total = values.reduce((sum, value) => sum + value, 0);
    const first = total ? values[0] / total * 100 : 0;
    const second = total ? (values[0] + values[1]) / total * 100 : 0;
    donut.style.background = total
      ? `conic-gradient(#318255 0 ${first}%, #c9775c ${first}% ${second}%, #81a99a ${second}% 100%)`
      : "conic-gradient(#aabbb0 0 100%)";
    totalNode.textContent = String(total);
    donut.setAttribute("aria-label", `${total} total items needing attention`);
    const legend = panel.querySelector(".glass-donut-legend");
    legend.replaceChildren();
    items.forEach((item, index) => {
      const entry = document.createElement("li");
      const swatch = document.createElement("i");
      const label = document.createElement("span");
      const amount = document.createElement("b");
      label.textContent = labels[index] || "Other";
      amount.textContent = String(values[index] || 0);
      entry.append(swatch, label, amount);
      legend.append(entry);
    });
  }

  function relativeTimestamp(small) {
    if (small.dataset.glassRelative) return;
    const text = small.textContent;
    const separator = text.indexOf(" · ");
    if (separator < 0) return;
    const dateText = text.slice(separator + 3).trim();
    const date = new Date(dateText);
    if (Number.isNaN(date.getTime())) return;
    const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
    const relative = minutes < 1 ? "just now"
      : minutes < 60 ? `${minutes} min ago`
        : minutes < 1440 ? `${Math.floor(minutes / 60)} hr ago`
          : `${Math.floor(minutes / 1440)} d ago`;
    small.title = dateText;
    small.textContent = `${text.slice(0, separator)} · ${relative}`;
    small.dataset.glassRelative = "true";
  }

  function enhanceActivity() {
    const list = app.querySelector("#view-overview .activity-list");
    if (!list) return;
    list.querySelectorAll(":scope > div").forEach((row) => {
      if (!row.querySelector(".glass-activity-mark")) {
        const mark = document.createElement("span");
        mark.className = "glass-activity-mark";
        mark.setAttribute("aria-hidden", "true");
        mark.innerHTML = '<svg class="ico" viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"></path></svg>';
        row.prepend(mark);
      }
      row.querySelectorAll("small").forEach(relativeTimestamp);
    });
    const empty = list.querySelector("p.muted");
    if (empty && !empty.querySelector(".glass-empty-icon")) {
      empty.classList.add("glass-empty-state");
      empty.insertAdjacentHTML("afterbegin", '<span class="glass-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><path d="M8 12h8"></path></svg></span>');
    }
  }

  const activityList = app.querySelector("#view-overview .activity-list");
  if (activityList) {
    enhanceActivity();
    new MutationObserver(enhanceActivity).observe(activityList, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  function updateTableRows() {
    app.querySelectorAll("#view-users tbody tr, #view-moderators tbody tr").forEach((row) => {
      const cell = row.cells[0];
      const name = cell?.querySelector("strong");
      if (name && !cell.querySelector(".glass-row-avatar")) {
        const initials = name.textContent.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
        const avatar = document.createElement("span");
        avatar.className = "glass-row-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = initials;
        cell.prepend(avatar);
      }
    });
    app.querySelectorAll(".data-table .pill").forEach((pill) => {
      const state = pill.textContent.trim().toLowerCase();
      ["active", "pending", "flagged", "banned"].forEach((name) => {
        pill.classList.toggle(`glass-status-${name}`, state.includes(name));
      });
    });
  }

  updateTableRows();
  app.querySelectorAll(".data-table tbody").forEach((body) => {
    new MutationObserver(updateTableRows).observe(body, { childList: true, subtree: true });
  });

  app.querySelectorAll(".table-card tbody").forEach((body) => {
    if (body.children.length) return;
    const columns = body.closest("table")?.tHead?.rows[0]?.cells.length || 4;
    const skeletonRows = [];
    for (let rowIndex = 0; rowIndex < 3; rowIndex += 1) {
      const row = document.createElement("tr");
      row.className = "glass-skeleton-row";
      row.setAttribute("aria-hidden", "true");
      for (let cellIndex = 0; cellIndex < columns; cellIndex += 1) {
        const cell = document.createElement("td");
        const line = document.createElement("span");
        line.className = "glass-skeleton-line";
        cell.append(line);
        row.append(cell);
      }
      skeletonRows.push(row);
    }
    const removeSkeletons = () => {
      skeletonRows.forEach((row) => row.remove());
    };
    const observer = new MutationObserver(() => {
      if (Array.from(body.children).some((row) => !row.classList.contains("glass-skeleton-row"))) {
        removeSkeletons();
        observer.disconnect();
      }
    });
    observer.observe(body, { childList: true });
    body.append(...skeletonRows);
    window.setTimeout(() => {
      removeSkeletons();
      observer.disconnect();
    }, 2400);
  });
})();