/* Skinwise Admin dashboard enhancements.
   Adds: confirmation dialogs, account menu, notifications,
   product detail panel, logout step, empty states and status animations.
   Loads after admin.js and builds on its markup. */
(() => {
  // Where "Switch to user account" goes. Change to your real user dashboard path.
  const USER_DASHBOARD_URL = "../User/dashboard.html";

  const $ = (selector, root = document) => root.querySelector(selector);
  const app = $("#app");
  if (!app) return;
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
      <div class="action-row"><button class="btn-primary btn-flow" type="button" id="sw-confirm-ok"></button><button class="btn-ghost" type="button" id="sw-confirm-cancel">Cancel</button></div>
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
        <p class="muted">Your admin session has ended. Thanks for keeping Skinwise safe.</p>
        <button class="btn-primary btn-flow" type="button" id="sw-signin">Sign in again</button>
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

  /* ---------- Confirm before risky actions ---------- */
  const COPY = {
    suspend: (name) => ({ title: `Suspend ${name}?`, copy: "They will not be able to sign in until you reactivate the account.", ok: "Suspend user" }),
    ban: (name) => ({ title: `Ban ${name}?`, copy: "They will not be able to sign in, and the account stays blocked until an admin unbans it. Use this for serious or repeated rule violations.", ok: "Ban user" }),
    delete: (name) => {
      return {
        title: `Remove ${name}?`,
        copy: "The product will be removed from active listings but kept in the database. You can restore it from the Inactive filter.",
        ok: "Remove product"
      };
    },
    "delete-product-category": (name) => ({ title: `Delete ${name}?`, copy: "Products in this category will be archived and removed from the User Product Guide. Their review history will be retained.", ok: "Delete category" }),
    "hide-review": (name) => ({ title: `Moderate review by ${name}`, copy: "Hide a review only for a clear platform rule violation. A low rating or honest criticism is not a reason. Hiding it also resolves any open user reports on it.", ok: "Hide review" }),
    "restore-review": (name) => ({ title: `Restore review by ${name}?`, copy: "The review returns to the status it had before it was hidden and shows in the Product Guide again.", ok: "Restore review", danger: false }),
    hide: () => ({ title: "Hide this review?", copy: "Only hide a review when it breaks a rule. A low rating or honest criticism is not a reason to hide it. Administrators can restore a hidden review later.", ok: "Hide review" })
  };

  // admin.js calls window.confirm(); we ask first, then let it proceed.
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
    const name = button.dataset.categoryName || button.dataset.user || button.dataset.productName
      || row?.querySelector("td strong, .review-head strong")?.textContent || "this record";
    const confirmation = await ask({
      ...COPY[action](name),
      ok: COPY[action](name).ok,
      danger: COPY[action](name).danger !== false,
      reasonChoices: action === "hide" || action === "hide-review" ? {
        label: "Which rule does this review break?",
        options: ["Spam or advertising", "Abusive or discriminatory language", "Private information", "Unrelated to the product or scan", "Other clear rule violation"]
      } : undefined
    });
    if (!confirmation) return;

    closeDrawer();
    if (action === "hide" || action === "hide-review") button.dataset.moderationReason = confirmation.reason;

    window.__swOk = true;
    button.click();
    window.__swOk = false;
  }, true);

  /* ---------- Logout and switch account (flowchart: Logout > End) ---------- */
  async function logout() {
    if (!(await ask({ title: "Log out of Skinwise?", copy: "You'll need to sign in again to continue.", ok: "Log out", mark: "logout", danger: true }))) return;
    await window.skinwiseSession.logout();
  }
  $("#sw-signin").addEventListener("click", () => {
    window.location.assign("../login/login.html");
  });

  async function switchAccount() {
    if (!(await ask({ title: "Switch to your user account?", copy: "You'll leave the admin workspace and open the regular Skinwise dashboard.", ok: "Switch account", mark: "switch" }))) return;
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
  if (app.dataset.profileRole === "admin") {
    let notices = [];
    let supportNotifications = [];
    let overviewCounts = {};
    let notificationError = "";
    let notificationPoll = null;
    let notificationRequestActive = false;
    let notificationsLoaded = false;
    const preferenceStorageKey = "skinwise-admin-notification-preferences";
    const dismissedStorageKey = "skinwise-admin-dismissed-notifications";
    const defaultPreferences = { reviewReports: true, supportReports: true };
    let notificationPreferences = { ...defaultPreferences };
    let dismissedNoticeIds = new Set();
    let clearedNoticeIds = [];
    let clearedNoticeTimer = null;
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
    try {
      const savedDismissedIds = JSON.parse(window.localStorage.getItem(dismissedStorageKey) || "[]");
      if (Array.isArray(savedDismissedIds)) {
        dismissedNoticeIds = new Set(savedDismissedIds.filter((id) => typeof id === "string").slice(-100));
      }
    } catch {
      notify("Dismissed notifications could not be loaded in this browser.");
    }
    const actions = $(".topbar-actions");
    const notificationMarkup = `
      <div class="account notif notification-wrap">
        <button class="icon-btn notification-trigger" type="button" id="sw-bell" aria-label="Notifications" aria-controls="sw-notification-panel">
          ${icon("bell")}<b class="notification-count badge" id="sw-badge" hidden></b>
        </button>
        <section class="notification-panel admin-notification-panel" id="sw-notification-panel" role="dialog" aria-label="Notifications">
          <div class="notification-panel-head">
            <div class="notification-panel-title">
              <strong>The bell says...</strong>
              <small>Here’s what’s new for you.</small>
            </div>
            <div class="notification-head-actions">
              <button type="button" class="notification-mark-read" id="sw-read-all">Mark all read</button>
              <button type="button" class="notification-clear-all" id="sw-clear-all" aria-label="Clear all notifications">
                ${icon("trash")}<span>Clear all</span>
              </button>
            </div>
          </div>
          <div class="notification-list" id="sw-notices"></div>
        </section>
      </div>`;
    const themeToggle = actions.querySelector(".theme-toggle");
    if (themeToggle) themeToggle.insertAdjacentHTML("afterend", notificationMarkup);
    else actions.insertAdjacentHTML("afterbegin", notificationMarkup);
    const renderNotices = () => {
      const visibleNotices = notices.filter((notice) =>
        notificationPreferences[notice.preference] && !dismissedNoticeIds.has(notice.id)
      );
      const noticeMarkup = visibleNotices.length ? visibleNotices.map((n) => `
        <div class="user-notification-row" data-notification-row="${esc(n.id)}">
          <button type="button" class="user-notification${n.unread ? " is-unread" : ""}" data-go="${esc(n.go)}" data-notice="${esc(n.id)}">
            <span class="user-notification-icon">${icon(n.icon)}</span>
            <span class="user-notification-copy">
              <strong>${esc(n.title)}</strong>
              <small class="user-notification-message">${esc(n.description || n.message || "")}</small>
              <small class="user-notification-meta">${esc(n.meta || "Admin notification")}</small>
            </span>
          </button>
          <button type="button" class="user-notification-dismiss" data-notice-dismiss="${esc(n.id)}" aria-label="Clear notification: ${esc(n.title)}" title="Clear">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
          </button>
        </div>`).join("") : clearedNoticeIds.length ? `
          <div class="notification-empty is-cleared">
            <p>Cleared ${clearedNoticeIds.length} notification${clearedNoticeIds.length === 1 ? "" : "s"}.</p>
            <button type="button" class="notification-undo" data-notice-undo>Undo</button>
          </div>` : `<div class="notification-empty"><strong>No notifications to show</strong><small>There is nothing needing your attention right now.</small></div>`;
      $("#sw-notices").innerHTML = `${noticeMarkup}${notificationError
        ? `<small class="admin-notification-error" role="status">${esc(notificationError)}</small>` : ""}`;
      const unread = visibleNotices.filter((n) => n.unread).length;
      const badge = $("#sw-badge");
      const trigger = $("#sw-bell");
      badge.textContent = unread ? String(unread) : "";
      badge.hidden = !unread;
      trigger.classList.toggle("has-unread", unread > 0);
      trigger.setAttribute("aria-label", unread ? `Notifications, ${unread} unread` : "Notifications");
      $("#sw-read-all").disabled = !unread;
      $("#sw-clear-all").disabled = !visibleNotices.length;
    };
    const persistDismissedNoticeIds = (ids) => {
      try {
        window.localStorage.setItem(dismissedStorageKey, JSON.stringify([...ids].slice(-100)));
        return true;
      } catch {
        notify("Dismissed notifications could not be saved in this browser.");
        return false;
      }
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
      overviewCounts = counts || {};
      const overviewNotices = [];
      if (overviewCounts.reviewReports) overviewNotices.push({
        id: `review-reports-${overviewCounts.reviewReports}`, preference: "reviewReports", icon: "review-flag",
        title: `${overviewCounts.reviewReports} product review reports pending`,
        description: "Review reported product feedback that needs attention.",
        meta: "Product reviews · from database", go: "reviews", unread: true
      });
      if (overviewCounts.supportReports && !supportNotifications.length) overviewNotices.push({
        id: `support-reports-${overviewCounts.supportReports}`, preference: "supportReports", icon: "flag",
        title: `${overviewCounts.supportReports} support reports need attention`,
        description: "Open user reports to review requests for help.",
        meta: "User reports · from database", go: "user-reports", unread: true
      });
      notices = [...supportNotifications, ...overviewNotices];
      renderNotices();
    };
    window.addEventListener("skinwise-admin-notifications", (event) => setNotices(event.detail || {}));
    setNotices(window.skinwiseAdminNotificationCounts || {});

    const refreshDatabaseNotifications = async () => {
      const adminApi = window.skinwiseAdmin?.adminApi;
      if (!adminApi || notificationRequestActive) return;
      notificationRequestActive = true;
      try {
        const response = await adminApi("/api/admin/notifications");
        const data = await response.json();
        if (!Array.isArray(data.notifications)) throw new Error("The notification response was invalid.");
        const previousUnread = new Set(supportNotifications.filter((item) => item.unread).map((item) => item.id));
        supportNotifications = data.notifications.map((item) => {
          const createdAt = item.created_at ? new Date(item.created_at) : null;
          return {
            id: `support-${item.notification_id}`,
            notificationId: item.notification_id,
            preference: "supportReports",
            icon: "flag",
            title: item.title,
            description: item.message,
            meta: `User report · ${createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt.toLocaleString() : "Recently"}`,
            go: "user-reports",
            unread: !Boolean(item.is_read),
          };
        });
        notificationError = "";
        setNotices(overviewCounts);
        const newUnread = supportNotifications.filter((item) => item.unread && !previousUnread.has(item.id));
        if (notificationsLoaded && newUnread.length && notificationPreferences.supportReports) {
          notify(`${newUnread.length} new user report${newUnread.length === 1 ? "" : "s"} received.`);
        }
        notificationsLoaded = true;
      } catch (error) {
        notificationError = error.message || "Notifications could not be refreshed.";
        renderNotices();
      } finally {
        notificationRequestActive = false;
      }
    };
    const startNotificationPolling = () => {
      if (!window.skinwiseAdmin?.adminApi || notificationPoll) return;
      refreshDatabaseNotifications();
      notificationPoll = window.setInterval(() => {
        if (!document.hidden) refreshDatabaseNotifications();
      }, 30000);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshDatabaseNotifications();
      });
    };
    startNotificationPolling();
    document.addEventListener("skinwise:admin-ready", startNotificationPolling, { once: true });

    const bellWrap = $(".notif");
    registerMenu(bellWrap, $("#sw-bell"));
    $("#sw-bell").setAttribute("aria-haspopup", "dialog");
    $("#sw-notices").addEventListener("click", async (event) => {
      if (event.target.closest("[data-notice-undo]")) {
        const nextDismissedIds = new Set(dismissedNoticeIds);
        clearedNoticeIds.forEach((id) => nextDismissedIds.delete(id));
        if (!persistDismissedNoticeIds(nextDismissedIds)) return;
        dismissedNoticeIds = nextDismissedIds;
        clearedNoticeIds = [];
        clearTimeout(clearedNoticeTimer);
        renderNotices();
        $("#sw-clear-all").focus({ preventScroll: true });
        return;
      }
      const dismissButton = event.target.closest("[data-notice-dismiss]");
      if (dismissButton) {
        const row = dismissButton.closest("[data-notification-row]");
        if (!row || row.classList.contains("is-leaving")) return;
        const notice = notices.find((n) => n.id === dismissButton.dataset.noticeDismiss);
        if (!notice) return;
        const nextRow = row.nextElementSibling || row.previousElementSibling;
        const nextNoticeId = nextRow?.dataset.notificationRow;
        const nextDismissedIds = new Set(dismissedNoticeIds);
        nextDismissedIds.add(notice.id);
        if (!persistDismissedNoticeIds(nextDismissedIds)) return;
        dismissedNoticeIds = nextDismissedIds;
        clearedNoticeIds = [];
        clearTimeout(clearedNoticeTimer);
        renderNotices();
        const nextItem = [...$("#sw-notices").querySelectorAll("[data-notice]")]
          .find((candidate) => candidate.dataset.notice === nextNoticeId);
        (nextItem || $("#sw-bell")).focus({ preventScroll: true });
        return;
      }
      const item = event.target.closest("[data-notice]");
      if (!item) return;
      const notice = notices.find((n) => n.id === item.dataset.notice);
      if (!notice) return;
      if (notice.notificationId && notice.unread) {
        try {
          await window.skinwiseAdmin.adminApi(
            `/api/admin/notifications/${notice.notificationId}/read`,
            { method: "PATCH" },
          );
        } catch (error) {
          notify(error.message || "The notification could not be marked read.");
          return;
        }
      }
      notice.unread = false;
      renderNotices();
      closeMenus();
    });
    $("#sw-clear-all").addEventListener("click", () => {
      const clearButton = $("#sw-clear-all");
      const visibleIds = notices
        .filter((notice) => notificationPreferences[notice.preference] && !dismissedNoticeIds.has(notice.id))
        .map((notice) => notice.id);
      if (!visibleIds.length) return;
      const nextDismissedIds = new Set(dismissedNoticeIds);
      visibleIds.forEach((id) => nextDismissedIds.add(id));
      if (!persistDismissedNoticeIds(nextDismissedIds)) return;
      dismissedNoticeIds = nextDismissedIds;
      clearedNoticeIds = visibleIds;
      clearButton.classList.add("is-sweeping");
      renderNotices();
      $("#sw-notices [data-notice-undo]")?.focus({ preventScroll: true });
      window.setTimeout(() => clearButton.classList.remove("is-sweeping"), 520);
      clearTimeout(clearedNoticeTimer);
      clearedNoticeTimer = window.setTimeout(() => {
        clearedNoticeIds = [];
        renderNotices();
      }, 8000);
    });
    $("#sw-read-all").addEventListener("click", async () => {
      if (supportNotifications.some((notice) => notice.unread)) {
        try {
          await window.skinwiseAdmin.adminApi("/api/admin/notifications/read-all", { method: "PATCH" });
        } catch (error) {
          notify(error.message || "Notifications could not be marked read.");
          return;
        }
      }
      notices.forEach((notice) => { notice.unread = false; });
      supportNotifications.forEach((notice) => { notice.unread = false; });
      renderNotices();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !bellWrap.classList.contains("open")) return;
      closeMenus();
      $("#sw-bell").focus();
    });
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

  const overview = app.querySelector("#view-overview");
  if (!overview) return;

  function updateStats() {
    overview.querySelectorAll(".stat").forEach((card) => {
      const number = card.querySelector(".stat-num");
      if (!number) return;
      const value = number.textContent.trim();
      if (!value || /loading/i.test(value)) return;
      const noData = value === "—" || value === "-";
      let hint = card.querySelector(".glass-no-data");
      if (!noData) {
        if (hint) hint.hidden = true;
        return;
      }
      if (!hint) {
        hint = document.createElement("small");
        hint.className = "glass-no-data";
        hint.textContent = "No data yet";
        number.after(hint);
      }
      hint.hidden = false;
    });
  }

  updateStats();
  new MutationObserver(updateStats).observe(overview, {
    subtree: true,
    childList: true,
    characterData: true,
  });

  let chartId = 0;

  function svgNode(name, attributes = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  function renderAreaChart(host) {
    if (host.firstElementChild?.matches(".glass-area-chart, .glass-chart-empty")) return;
    const bars = Array.from(host.children).filter((child) => child.matches("div"));
    const points = bars.map((bar, index) => {
      const stem = bar.querySelector("i");
      const label = bar.querySelector("small")?.textContent.trim();
      const source = stem?.title || stem?.style.getPropertyValue("--height") || "";
      return {
        label: label || `Day ${index + 1}`,
        value: Number.parseFloat(source.replace(/,/g, "")) || 0,
      };
    });
    if (points.length < 2) return;
    if (points.every((point) => point.value <= 0)) {
      const empty = document.createElement("p");
      empty.className = "glass-chart-empty";
      empty.setAttribute("role", "status");
      empty.textContent = "No scan activity recorded in the last 7 days.";
      host.replaceChildren(empty);
      return;
    }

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
      "aria-label": "Platform usage area chart from saved scan records.",
    });
    const title = svgNode("title");
    title.textContent = "Platform usage from saved scan records";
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
      renderDonut(attentionList, attentionItems, ["Reviews", "Support"]);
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
    app.querySelectorAll("#view-users tbody tr").forEach((row) => {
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
