(async () => {
  if (!await window.skinwiseSession.open("admin")) return;
  const authStorage = sessionStorage.getItem("skinwise.access_token") ? sessionStorage : localStorage;
  const accessToken = authStorage.getItem("skinwise.access_token");
  const adminApiBase = (window.SKINWISE_ADMIN_API_BASE
    || window.location.origin).replace(/\/+$/, "");
  let signedInUser = null;
  try {
    signedInUser = JSON.parse(authStorage.getItem("skinwise.user") || "null");
  } catch {
    signedInUser = null;
  }
  if (!accessToken || signedInUser?.role !== "admin") {
    authStorage.removeItem("skinwise.access_token");
    authStorage.removeItem("skinwise.user");
    window.location.replace("../login/login.html");
    return;
  }

  const app = document.querySelector("#app");
  const sidebar = document.querySelector("#sidebar");
  const toastEl = document.querySelector("#toast");
  const dialog = document.querySelector("#detail-dialog");
  const issueWorkflowDialog = document.querySelector("#issue-workflow-dialog");
  const issueWorkflowForm = document.querySelector("#issue-workflow-form");
  const productDetailsDialog = document.querySelector("#product-details-dialog");
  const productDialog = document.querySelector("#product-dialog");
  const productCategoryDialog = document.querySelector("#product-category-dialog");
  const productForm = document.querySelector("#product-form");
  const productFormError = document.querySelector("#product-form-error");
  const productCategoryForm = document.querySelector("#product-category-form");
  const productCategoryFormError = document.querySelector("#product-category-form-error");
  let editingProductRow = null;
  let toastTimer;
  let reviewPage = 1;
  let reviewTotalPages = 1;
  let reviewPageSize = 10;
  let logRecords = [];
  let logPage = 1;
  let logSearchQuery = "";
  let aiSampleActive = false;
  let savedScanRecords = null;
  let savedIssueRecords = null;
  let overviewResponseData = null;
  let analysisSummaryData = null;
  let aiSampleIssueStatus = "open";
  let aiSampleIssueNote = "";
  const closedIssueStatuses = new Set(["reviewed", "resolved"]);
  const logPageSize = 10;

  async function adminApi(path, options = {}) {
    const requestController = options.signal ? null : new AbortController();
    const requestTimeout = requestController
      ? window.setTimeout(() => requestController.abort(), 20000)
      : null;
    let response;
    try {
      response = await fetch(`${adminApiBase}${path}`, {
        ...options,
        ...(requestController ? { signal: requestController.signal } : {}),
        headers: {
          Accept: "application/json",
          ...(options.headers || {}),
          Authorization: `Bearer ${accessToken}`,
        },
      });
    } catch (error) {
      if (requestController && requestController.signal.aborted) {
        throw new Error("The admin request timed out. Check the connection and try again.");
      }
      throw error;
    } finally {
      if (requestTimeout !== null) window.clearTimeout(requestTimeout);
    }
    if (response.status === 401 || response.status === 403) {
      authStorage.removeItem("skinwise.access_token");
      authStorage.removeItem("skinwise.user");
      window.location.replace("../login/login.html");
      throw new Error("Your admin session has ended. Please sign in again.");
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.detail || "The admin request could not be completed.");
    }
    return response;
  }

  async function adminJson(path, method, data) {
    const response = await adminApi(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    return response.status === 204 ? null : response.json();
  }

  const numberFormat = new Intl.NumberFormat();
  const aiDemoCompletedAt = new Date();
  const aiDemoCreatedAt = new Date(aiDemoCompletedAt.getTime() - 2400);
  const aiDemoScan = {
    analysis_id: "900001",
    analysis_type: "lesion",
    status: "completed",
    model_version: "sample-v1",
    error_code: null,
    error_message: null,
    guidance_text: "Sample informational result for checking the admin workflow. Not a medical diagnosis.",
    created_at: aiDemoCreatedAt.toISOString(),
    completed_at: aiDemoCompletedAt.toISOString(),
    user_name: "Sample User",
  };

  const aiDemoIssue = {
    issue_type: "image",
    target_id: "900002",
    analysis_id: aiDemoScan.analysis_id,
    user_name: aiDemoScan.user_name,
    issue: "Image quality check failed",
    details: "The first upload failed its quality check; the user retried and completed the scan.",
    detected_at: aiDemoCreatedAt.toISOString(),
    severity: "Medium",
    review_status: "open",
    sample: true,
  };

  function getSampleAnalysisSummary() {
    return {
      summary: {
        total: 1,
        completed: 1,
        failed: 0,
        in_progress: 0,
        average_seconds: 2.4,
      },
      images: { total: 2, passed: 1, failed: 1 },
      latest: aiDemoScan,
      processing_trend: [{
        activity_date: aiDemoCompletedAt.toISOString().slice(0, 10),
        average_seconds: 2.4,
      }],
    };
  }

  function renderAnalysisSummaryWithSample(data) {
    analysisSummaryData = data;
    const showSample = aiSampleActive && Number(data.summary.total) === 0;
    renderAnalysisSummary(showSample ? getSampleAnalysisSummary() : data);
  }

  function renderAIReviewQueue(issues) {
    const displayIssues = aiSampleActive && issues.length === 0
      ? [{
        ...aiDemoIssue,
        review_status: aiSampleIssueStatus,
        review_note: aiSampleIssueNote,
      }]
      : issues;
    renderTable("#view-detection-errors tbody", displayIssues, createIssueRow, "No analysis issues found.");
    updateAIReviewCount();
    if (aiSampleActive && issues.length === 0) {
      document.querySelector("#view-detection-errors .table-toolbar .muted").textContent =
        "Use the sample to try each follow-up state and add an admin note. Sample changes reset on refresh.";
    }
  }

  const demoProducts = [
    {
      product_id: "demo-hydra",
      product_name: "Hydra Barrier Cream",
      description: "Ceramide-rich cream for dry, compromised barriers.",
      category: "Moisturizer",
      price: 24,
      currency: "USD",
      review_count: 1284,
      rating: 4.8,
      demo_emoji: "🧴",
    },
    {
      product_id: "demo-spf",
      product_name: "Mineral SPF 50",
      description: "Lightweight daily sunscreen, no white cast.",
      category: "Sunscreen",
      price: 18.5,
      currency: "USD",
      review_count: 2041,
      rating: 4.9,
      demo_emoji: "☀️",
    },
    {
      product_id: "demo-cleanser",
      product_name: "Gentle Gel Cleanser",
      description: "pH-balanced cleanser for sensitive skin.",
      category: "Cleanser",
      price: 14,
      currency: "USD",
      review_count: 876,
      rating: 4.6,
      demo_emoji: "🫧",
    },
    {
      product_id: "demo-calm",
      product_name: "Calm Soothing Gel",
      description: "Centella gel for irritated or rash-prone areas.",
      category: "Treatment",
      price: 16,
      currency: "USD",
      review_count: 654,
      rating: 4.7,
      demo_emoji: "🌿",
    },
  ].map((product) => ({ ...product, is_demo: true, is_active: true }));
  let currentAdminUserId = Number(signedInUser.user_id || signedInUser.id || 0);
  const productCategoryStorageKey = `skinwise.admin.productCategories.${currentAdminUserId || "default"}`;
  let selectedProductCategory = null;
  let productCategoryItems = [];
  let productCatalogItems = [];
  const cardPages = { users: 1, moderators: 1, products: 1 };
  const cardPagination = {
    users: {
      grid: "#user-management-grid",
      controls: "#user-management-pagination",
      card: ".management-profile-card",
      pageSize: 8,
      itemLabel: "accounts",
      emptyLabel: "No accounts match your search or filter.",
    },
    moderators: {
      grid: "#moderator-management-grid",
      controls: "#moderator-management-pagination",
      card: ".management-profile-card",
      pageSize: 8,
      itemLabel: "moderators",
      emptyLabel: "No moderators match your search.",
    },
    products: {
      grid: "#product-card-grid",
      controls: "#product-card-pagination",
      card: ".product-category-card, .product-card",
      pageSize: 10,
      itemLabel: "products",
      emptyLabel: "No products match your search or filter.",
    },
  };

  function formatDate(value, includeTime = false) {
    if (!value) return "—";
    const parsed = new Date(value.endsWith("Z") ? value : `${value}Z`);
    if (Number.isNaN(parsed.getTime())) return value;
    return new Intl.DateTimeFormat(undefined, includeTime
      ? { dateStyle: "medium", timeStyle: "short" }
      : { dateStyle: "medium" }).format(parsed);
  }

  function setStats(view, values, labels) {
    const cards = document.querySelectorAll(`#view-${view} .stat`);
    cards.forEach((card, index) => {
      const number = card.querySelector(".stat-num");
      const label = card.querySelector("p");
      if (number && values[index] !== undefined) number.textContent = values[index];
      if (label && labels[index]) label.textContent = labels[index];
      const sub = card.querySelector(".stat-sub");
      if (sub) sub.hidden = true;
    });
  }

  function setUsageReportsDescription(description) {
    const element = document.querySelector("#view-usage-reports .card .muted");
    if (element) element.textContent = description;
  }

  function addTextCell(row, value, { strong = false, secondary = "" } = {}) {
    const cell = document.createElement("td");
    const content = strong ? document.createElement("strong") : document.createElement("span");
    content.textContent = value == null || value === "" ? "—" : String(value);
    cell.append(content);
    if (secondary) {
      const small = document.createElement("small");
      small.textContent = secondary;
      cell.append(small);
    }
    row.append(cell);
    return cell;
  }

  function addPill(cell, label, tone = "soft", extraClass = "") {
    const pill = document.createElement("span");
    pill.className = `pill pill-${tone}${extraClass ? ` ${extraClass}` : ""}`;
    pill.textContent = label;
    cell.append(pill);
    return pill;
  }

  function addAction(cell, label, action, values = {}) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "table-action";
    if (action === "ban") button.classList.add("btn-flow", "btn-flow-danger");
    else if (action === "promote" || action === "demote") button.classList.add("btn-flow");
    button.dataset.action = action;
    Object.entries(values).forEach(([key, value]) => {
      if (value !== undefined && value !== null) button.dataset[key] = String(value);
    });
    button.textContent = label;
    cell.append(button);
    return button;
  }

  function createEmptyState(title, message, className = "") {
    const empty = document.createElement("div");
    empty.className = `table-empty${className ? ` ${className}` : ""}`;
    if (className.includes("review-empty-state")) empty.dataset.preserveCopy = "true";
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.classList.add("ico");
    icon.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#i-search");
    icon.append(use);
    const heading = document.createElement("strong");
    heading.textContent = title;
    const detail = document.createElement("span");
    detail.textContent = message;
    empty.append(icon, heading, detail);
    return empty;
  }

  function renderTable(selector, records, makeRow, emptyLabel, error) {
    const body = document.querySelector(selector);
    if (!body) return;
    body.replaceChildren();
    if (error || !records.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = body.closest("table").tHead.rows[0].cells.length;
      cell.className = error ? "table-load-error" : "table-empty-cell";
      if (error) {
        cell.textContent = error;
      } else {
        const title = emptyLabel.replace(/\s+found\.?$/i, " yet");
        const detail = selector === "#review-report-rows"
          ? "There are no customer review reports to review right now."
          : "New records will appear here when they are available.";
        cell.append(createEmptyState(title, detail));
      }
      row.append(cell);
      body.append(row);
      return;
    }
    records.forEach((record) => body.append(makeRow(record)));
    const filter = body.closest(".table-card")?.querySelector(".table-filter");
    if (filter && filter.value !== "all") {
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function statusLabel(status) {
    return ({
      active: "Active",
      suspended: "Suspended",
      pending: "Pending",
      processing: "Processing",
      completed: "Complete",
      failed: "Failed",
      in_progress: "In progress",
      investigating: "Investigating",
      waiting_user: "Waiting for user",
      escalated: "Escalated",
      resolved: "Resolved",
      dismissed: "Dismissed",
      open: "Open",
      reviewed: "Reviewed (legacy)",
    })[status] || status;
  }

  function statusTone(status) {
    if (["active", "completed", "resolved", "reviewed"].includes(status)) return "good";
    if (["suspended", "failed", "pending", "in_progress", "open", "escalated"].includes(status)) return "warn";
    return "soft";
  }

  function logActionLabel(log) {
    if (log.source === "login") {
      return log.result === "success" ? "Successful sign-in" : "Sign-in failed";
    }
    return ({
      admin_profile_updated: "Updated admin profile",
      moderator_profile_updated: "Updated moderator profile",
      product_created: "Added a product",
      product_updated: "Updated a product",
      user_updated: "Updated a user account",
      user_suspended: "Suspended a user account",
      user_reactivated: "Reactivated a user account",
      product_review_hidden: "Hid a product review",
      product_review_restored: "Restored a product review",
      admin_issue_status: "Updated AI issue follow-up",
      review_report_status_changed: "Updated a review report",
      support_report_status_changed: "Updated a support report",
    })[log.action] || String(log.action || "System event").replaceAll("_", " ");
  }

  function logFailureReason(reason) {
    const reasons = {
      invalid_credentials: "Email or password was incorrect",
      invalid_otp: "Verification code was incorrect",
      expired_otp: "Verification code expired",
      account_suspended: "Account is suspended",
      locked_invalid_credentials: "Too many incorrect email or password attempts",
      locked_invalid_otp: "Too many incorrect verification codes",
    };
    return reasons[reason] || String(reason || "Sign-in was unsuccessful").replaceAll("_", " ");
  }

  function logDetailEntries(details) {
    if (typeof details === "string") {
      try {
        details = JSON.parse(details);
      } catch {
        return details ? [["Details", details]] : [];
      }
    }
    if (!details || typeof details !== "object" || Array.isArray(details)) return [];
    const labels = {
      account_status: "Account status",
      category: "Category",
      currency: "Currency",
      description: "Description",
      email: "Email",
      full_name: "Name",
      image_path: "Product image",
      ingredients: "Ingredients",
      is_active: "Product availability",
      price: "Price",
      product_name: "Product name",
      previous_status: "Previous status",
      reason: "Reason",
      restored_status: "Restored status",
      role: "Role",
      status: "Status",
    };
    return Object.entries(details).map(([key, value]) => {
      let displayValue = value;
      if (key === "description" || key === "ingredients") {
        displayValue = "Updated";
      } else if (key === "image_path") {
        displayValue = value ? "Updated" : "Removed";
      } else if (key === "is_active") {
        displayValue = value ? "Available" : "Hidden";
      } else if (typeof value === "boolean") {
        displayValue = value ? "Yes" : "No";
      } else if (typeof value === "string") {
        displayValue = value.replaceAll("_", " ");
      } else if (value && typeof value === "object") {
        displayValue = JSON.stringify(value);
      }
      displayValue = String(displayValue ?? "—");
      if (displayValue.length > 100) displayValue = `${displayValue.slice(0, 97)}…`;
      const label = labels[key] || key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
      return [label, displayValue];
    });
  }

  function safeImageUrl(value) {
    if (!value) return "";
    try {
      const url = new URL(value, window.location.href);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }

  function splitProductDescription(value) {
    const description = String(value || "");
    const match = /(?:^|\n\n)Suitable for skin concerns: ([^\n]*)$/.exec(description);
    if (!match) return { description, skinConditions: "" };
    return {
      description: description.slice(0, match.index).trimEnd(),
      skinConditions: match[1].trim(),
    };
  }

  function formatProductPrice(price, currency = "USD") {
    if (price == null || price === "") return "—";
    return new Intl.NumberFormat(undefined, { style: "currency", currency })
      .format(Number(price));
  }

  function combineProductDescription(description, skinConditions) {
    const parts = [description.trim(), skinConditions.trim()
      ? `Suitable for skin concerns: ${skinConditions.trim()}`
      : ""].filter(Boolean);
    return parts.length ? parts.join("\n\n") : null;
  }

  function createUserRow(user) {
    const row = document.createElement("tr");
    row.dataset.userId = user.user_id;
    row.dataset.status = user.account_status;
    row.dataset.role = user.role;
    row.dataset.details = `${user.full_name} · ${user.email} · ${numberFormat.format(user.scan_count)} scans · Joined ${formatDate(user.created_at)}`;
    addTextCell(row, user.full_name, { strong: true, secondary: user.email });
    addTextCell(row, formatDate(user.created_at));
    addTextCell(row, numberFormat.format(user.scan_count));
    addTextCell(row, user.role === "admin" ? "Administrator" : user.role === "moderator" ? "Moderator" : "User");
    const status = document.createElement("td");
    addPill(status, statusLabel(user.account_status), statusTone(user.account_status));
    row.append(status);
    const actions = document.createElement("td");
    if (user.role !== "admin" && user.user_id !== currentAdminUserId) {
      addAction(actions, user.account_status === "suspended" ? "Reactivate" : "Suspend",
        user.account_status === "suspended" ? "unban" : "ban");
      addAction(actions, user.role === "moderator" ? "Remove moderator" : "Promote",
        user.role === "moderator" ? "demote" : "promote");
    }
    row.append(actions);
    return row;
  }

  function createModeratorRow(moderator) {
    const row = document.createElement("tr");
    row.dataset.userId = moderator.user_id;
    row.dataset.role = "moderator";
    row.dataset.status = moderator.account_status;
    row.dataset.details = `${moderator.full_name} · ${moderator.email} · ${numberFormat.format(moderator.reviews_handled)} moderation actions`;
    addTextCell(row, moderator.full_name, { strong: true, secondary: moderator.email });
    addTextCell(row, formatDate(moderator.created_at));
    addTextCell(row, numberFormat.format(moderator.reviews_handled));
    const status = document.createElement("td");
    addPill(status, statusLabel(moderator.account_status), statusTone(moderator.account_status));
    row.append(status);
    const actions = document.createElement("td");
    if (moderator.user_id !== currentAdminUserId) {
      addAction(actions, "Remove moderator", "demote");
    }
    row.append(actions);
    return row;
  }

  function findUserRow(userId) {
    return [...document.querySelectorAll("#view-users tbody tr")]
      .find((row) => row.dataset.userId === String(userId)) || null;
  }

  function findModeratorRow(userId) {
    return [...document.querySelectorAll("#view-moderators tbody tr")]
      .find((row) => row.dataset.userId === String(userId)) || null;
  }

  function createManagementCard(row, kind) {
    const identity = row.cells[0];
    const name = identity.querySelector("strong")?.textContent || "Unknown account";
    const email = identity.querySelector("small")?.textContent || "";
    const role = row.dataset.role === "admin" ? "Administrator"
      : row.dataset.role === "moderator" ? "Moderator" : "User";
    const status = row.dataset.status === "active" ? "Active" : "Suspended";
    const card = document.createElement("article");
    card.className = "management-profile-card";
    card.dataset.userId = row.dataset.userId;
    card.dataset.filtered = String(row.hidden);
    card.setAttribute("role", "listitem");

    const header = document.createElement("div");
    header.className = "management-profile-header";
    const statusBadge = document.createElement("span");
    statusBadge.className = `management-profile-status ${row.dataset.status === "active" ? "is-active" : "is-suspended"}`;
    statusBadge.textContent = status;
    const roleBadge = document.createElement("span");
    roleBadge.className = "management-profile-role";
    roleBadge.textContent = role;
    header.append(statusBadge, roleBadge);

    const avatar = document.createElement("span");
    avatar.className = "management-profile-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = name.trim().split(/\s+/).slice(0, 2)
      .map((part) => part.charAt(0)).join("").toUpperCase() || "?";

    const identityBlock = document.createElement("div");
    identityBlock.className = "management-profile-identity";
    const title = document.createElement("h3");
    title.textContent = name;
    const emailText = document.createElement("p");
    emailText.className = "management-profile-email";
    emailText.textContent = email;
    identityBlock.append(title);
    identityBlock.append(emailText);

    const metrics = document.createElement("div");
    metrics.className = "management-profile-metrics";
    const addMetric = (label, value) => {
      const metric = document.createElement("div");
      const metricLabel = document.createElement("span");
      metricLabel.textContent = label;
      const metricValue = document.createElement("strong");
      metricValue.textContent = value || "—";
      metric.append(metricLabel, metricValue);
      metrics.append(metric);
    };
    addMetric("Joined", row.cells[1].textContent);
    addMetric(kind === "moderator" ? "Reviews handled" : "Scans", row.cells[2].textContent);

    const actions = document.createElement("div");
    actions.className = "management-profile-actions";
    const addCardAction = (label, action, className) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `management-profile-action ${className}`;
      if (action === "ban") button.classList.add("btn-flow", "btn-flow-danger");
      else if (action === "promote" || action === "demote") button.classList.add("btn-flow");
      button.dataset.action = action;
      button.dataset.userId = row.dataset.userId;
      button.dataset.user = name;
      button.dataset.details = row.dataset.details;
      button.textContent = label;
      actions.append(button);
    };
    if (kind === "user" && row.dataset.role !== "admin" && row.dataset.userId !== String(currentAdminUserId)) {
      addCardAction(
        row.dataset.status === "suspended" ? "Reactivate" : "Suspend",
        row.dataset.status === "suspended" ? "unban" : "ban",
        "is-secondary",
      );
      addCardAction(
        row.dataset.role === "moderator" ? "Remove moderator" : "Promote",
        row.dataset.role === "moderator" ? "demote" : "promote",
        "is-secondary",
      );
    } else if (kind === "moderator" && row.dataset.userId !== String(currentAdminUserId)) {
      addCardAction(
        row.dataset.status === "suspended" ? "Reactivate" : "Suspend",
        row.dataset.status === "suspended" ? "unban" : "ban",
        "is-secondary",
      );
      addCardAction("Demote", "demote", "is-secondary");
    }
    card.append(header, avatar, identityBlock, metrics, actions);
    return card;
  }

  function renderCardPagination(key) {
    const config = cardPagination[key];
    const grid = document.querySelector(config.grid);
    const controls = document.querySelector(config.controls);
    const cards = [...grid.querySelectorAll(config.card)];
    controls.replaceChildren();
    if (!cards.length) return;

    const matchingCards = cards.filter((card) => card.dataset.filtered !== "true");
    let filteredEmpty = grid.querySelector("[data-card-filter-empty]");
    if (matchingCards.length === 0) {
      if (!filteredEmpty) {
        filteredEmpty = document.createElement("div");
        filteredEmpty.className = "card-filter-empty";
        filteredEmpty.dataset.cardFilterEmpty = "true";
        filteredEmpty.setAttribute("role", "status");
        grid.append(filteredEmpty);
      }
      filteredEmpty.textContent = key === "products" && selectedProductCategory === null
        ? "No categories match your search or filter."
        : config.emptyLabel;
      filteredEmpty.hidden = false;
    } else if (filteredEmpty) {
      filteredEmpty.hidden = true;
    }

    const pageCount = Math.max(1, Math.ceil(matchingCards.length / config.pageSize));
    cardPages[key] = Math.min(Math.max(1, cardPages[key]), pageCount);
    const firstItem = (cardPages[key] - 1) * config.pageSize;
    const lastItem = firstItem + config.pageSize;
    let visibleIndex = 0;
    cards.forEach((card) => {
      const matches = card.dataset.filtered !== "true";
      card.hidden = !matches || visibleIndex < firstItem || visibleIndex >= lastItem;
      if (matches) visibleIndex += 1;
    });

    const previous = document.createElement("button");
    previous.type = "button";
    previous.className = "card-page-button";
    previous.dataset.cardPage = key;
    previous.dataset.pageDelta = "-1";
    previous.textContent = "Previous";
    previous.disabled = cardPages[key] <= 1;
    previous.setAttribute("aria-label", "Previous page");

    const summary = document.createElement("span");
    summary.className = "card-pagination-summary";
    summary.setAttribute("aria-live", "polite");
    const rangeStart = matchingCards.length ? firstItem + 1 : 0;
    const rangeEnd = Math.min(lastItem, matchingCards.length);
    const itemLabel = key === "products" && selectedProductCategory === null
      ? "categories"
      : config.itemLabel;
    summary.textContent = `${rangeStart}-${rangeEnd} of ${matchingCards.length} ${itemLabel} · Page ${cardPages[key]} of ${pageCount}`;

    const next = document.createElement("button");
    next.type = "button";
    next.className = "card-page-button";
    next.dataset.cardPage = key;
    next.dataset.pageDelta = "1";
    next.textContent = "Next";
    next.disabled = cardPages[key] >= pageCount;
    next.setAttribute("aria-label", "Next page");
    controls.append(previous, summary, next);
  }

  function renderManagementCards(gridSelector, bodySelector, viewSelector, kind, error) {
    const grid = document.querySelector(gridSelector);
    grid.replaceChildren();
    const rows = [...document.querySelectorAll(`${bodySelector} > tr[data-user-id]`)];
    if (error || !rows.length) {
      const empty = document.createElement("div");
      empty.className = "management-card-empty";
      empty.textContent = error || (kind === "moderator" ? "No moderator accounts found." : "No user accounts found.");
      grid.append(empty);
      renderCardPagination(kind === "moderator" ? "moderators" : "users");
      return;
    }
    rows.forEach((row) => grid.append(createManagementCard(row, kind)));
    applyManagementFilters(viewSelector);
  }

  function syncManagementCards(viewSelector) {
    const view = document.querySelector(viewSelector);
    const grid = view?.querySelector(".management-card-grid");
    const body = view?.querySelector("tbody");
    if (!grid) return;
    grid.querySelectorAll(".management-profile-card").forEach((card) => {
      const row = [...(body?.querySelectorAll("tr") || [])]
        .find((entry) => entry.dataset.userId === card.dataset.userId);
      card.dataset.filtered = String(!row || row.hidden);
    });
    renderCardPagination(view.id === "view-moderators" ? "moderators" : "users");
  }

  function applyManagementFilters(viewSelector) {
    const view = document.querySelector(viewSelector);
    const filter = view.querySelector(".table-filter")?.value.toLowerCase() || "all";
    const query = document.querySelector("#global-search")?.value.trim().toLowerCase() || "";
    view.querySelectorAll("tbody tr[data-user-id]").forEach((row) => {
      const matchesFilter = filter === "all"
        || row.dataset.status === filter
        || row.dataset.role === filter
        || row.textContent.toLowerCase().includes(filter.replaceAll("_", " "));
      const matchesSearch = !query || row.textContent.toLowerCase().includes(query);
      row.hidden = !matchesFilter || !matchesSearch;
    });
    syncManagementCards(viewSelector);
  }

  function createProductRow(product) {
    const parsedDescription = splitProductDescription(product.description || "");
    const row = document.createElement("tr");
    row.dataset.productId = product.product_id;
    row.dataset.isDemo = String(Boolean(product.is_demo));
    row.dataset.description = parsedDescription.description;
    row.dataset.ingredients = product.ingredients || "";
    row.dataset.skinConditions = parsedDescription.skinConditions;
    row.dataset.imagePath = product.image_path || "";
    row.dataset.brand = product.brand || "";
    row.dataset.category = product.category || "";
    row.dataset.currency = product.currency || "USD";
    row.dataset.price = product.price == null ? "" : String(product.price);
    row.dataset.rating = product.rating == null ? "" : String(product.rating);
    row.dataset.reviewCount = String(product.review_count ?? 0);
    row.dataset.createdAt = product.created_at || "";
    row.dataset.isActive = String(Boolean(product.is_active));
    row.dataset.status = product.is_active ? "active" : "archived";
    const imageCell = document.createElement("td");
    imageCell.className = "product-img-cell";
    const inlineDemoImage = product.is_demo
      && typeof product.demo_image_data === "string"
      && /^data:image\/(?:png|jpeg|webp);base64,/i.test(product.demo_image_data)
      ? product.demo_image_data
      : "";
    const imageUrl = inlineDemoImage || safeImageUrl(product.image_path);
    if (imageUrl) {
      const image = document.createElement("img");
      image.className = "product-img";
      image.src = imageUrl;
      image.alt = product.product_name;
      imageCell.append(image);
    } else if (product.demo_emoji) {
      const emoji = document.createElement("span");
      emoji.className = "product-sample-emoji";
      emoji.setAttribute("aria-hidden", "true");
      emoji.textContent = product.demo_emoji;
      imageCell.append(emoji);
    }
    row.append(imageCell);
    addTextCell(row, product.product_name, {
      strong: true,
      secondary: product.is_demo ? "" : product.brand || `Product #${product.product_id}`,
    });
    const description = document.createElement("td");
    description.className = "product-description-cell";
    description.textContent = parsedDescription.description || "No description provided.";
    if (parsedDescription.skinConditions) {
      const suitability = document.createElement("small");
      suitability.className = "product-skin-label";
      suitability.textContent = `Suitable for: ${parsedDescription.skinConditions}`;
      description.append(suitability);
    }
    row.append(description);
    addTextCell(row, product.category);
    addTextCell(row, formatProductPrice(product.price, product.currency || "USD"));
    addTextCell(row, product.is_demo
      ? `${Number(product.rating).toFixed(1)} ★ · ${numberFormat.format(product.review_count)}`
      : numberFormat.format(product.review_count));
    const status = document.createElement("td");
    addPill(status, product.is_active ? "Active" : "Inactive", product.is_active ? "good" : "soft");
    row.append(status);
    const actions = document.createElement("td");
    if (product.is_demo) {
      addAction(actions, "Edit", "edit");
      const remove = addAction(actions, "Delete", "delete-sample-product");
      remove.classList.add("danger-text");
    } else {
      addAction(actions, "Select", "select-product");
      addAction(actions, "Edit", "edit");
      addAction(actions, product.is_active ? "Remove" : "Restore",
        product.is_active ? "delete" : "restore-product", { productId: product.product_id });
    }
    row.append(actions);
    return row;
  }

  function findProductRow(productId) {
    return [...document.querySelectorAll("#view-products tbody tr")]
      .find((row) => row.dataset.productId === String(productId)) || null;
  }

  function createProductCard(row) {
    const name = row.children[1].querySelector("strong")?.textContent || "Unnamed product";
    const category = row.dataset.category || "Uncategorized";
    const price = formatProductPrice(row.dataset.price, row.dataset.currency);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "product-card";
    card.dataset.action = "product-details";
    card.dataset.productId = row.dataset.productId;
    card.dataset.status = row.dataset.status;
    const isActive = row.dataset.isActive === "true";
    card.setAttribute("aria-label", `View details for ${name}. Status: ${isActive ? "Active" : "Inactive"}`);

    const imagePanel = document.createElement("span");
    imagePanel.className = "product-card-image";
    const productImage = row.querySelector(".product-img");
    const productEmoji = row.querySelector(".product-sample-emoji");
    if (productImage) {
      const image = productImage.cloneNode();
      image.className = "product-card-photo";
      image.alt = "";
      image.loading = "lazy";
      imagePanel.append(image);
    } else if (productEmoji) {
      const emoji = productEmoji.cloneNode(true);
      emoji.className = "product-card-emoji";
      imagePanel.append(emoji);
    } else {
      const placeholder = document.createElement("span");
      placeholder.className = "product-card-placeholder";
      placeholder.textContent = "Photo unavailable";
      imagePanel.append(placeholder);
    }
    const status = document.createElement("span");
    status.className = `product-card-status ${isActive ? "is-active" : "is-inactive"}`;
    status.textContent = isActive ? "Active" : "Inactive";
    imagePanel.append(status);

    const content = document.createElement("span");
    content.className = "product-card-content";
    const title = document.createElement("span");
    title.className = "product-card-name";
    title.textContent = name;
    const categoryLabel = document.createElement("span");
    categoryLabel.className = "product-card-category";
    categoryLabel.textContent = category;
    const priceLabel = document.createElement("span");
    priceLabel.className = "product-card-price";
    priceLabel.textContent = price;
    content.append(title, categoryLabel, priceLabel);
    card.append(imagePanel, content);
    return card;
  }

  function getProductCategoryLabel(row) {
    return row.dataset.category.trim() || "Uncategorized";
  }

  function getProductCategoryKey(category) {
    return String(category || "").trim().toLocaleLowerCase();
  }

  function readStoredProductCategories() {
    const stored = window.localStorage.getItem(productCategoryStorageKey);
    if (stored === null) return [];
    let categoryNames;
    try {
      categoryNames = JSON.parse(stored);
    } catch {
      throw new Error("Saved categories are unreadable. Clear this browser's saved category data and reload.");
    }
    if (!Array.isArray(categoryNames) || categoryNames.some((name) => typeof name !== "string")) {
      throw new Error("Saved categories have an invalid format.");
    }
    const categories = new Map();
    categoryNames.forEach((name) => {
      const category = name.trim();
      const key = getProductCategoryKey(category);
      if (category && !categories.has(key)) categories.set(key, category);
    });
    return [...categories.values()].map((category_name) => ({ category_name }));
  }

  async function loadProductCategories() {
    let legacyCategories = [];
    try {
      legacyCategories = readStoredProductCategories();
    } catch (error) {
      notify(error.message || "Saved categories could not be read.");
    }

    const response = await adminApi("/api/admin/product-categories");
    const data = await response.json();
    if (!legacyCategories.length) return data.categories;

    try {
      const synced = await adminJson("/api/admin/product-categories", "POST", {
        categories: legacyCategories.map((category) => category.category_name),
      });
      window.localStorage.removeItem(productCategoryStorageKey);
      return synced.categories;
    } catch (error) {
      notify(`Some saved categories have not synced yet: ${error.message}`);
      return [...data.categories, ...legacyCategories];
    }
  }

  function createProductCategoryCard(category, products) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "product-category-card";
    card.dataset.action = "open-product-category";
    card.dataset.category = category;
    card.dataset.categoryKey = getProductCategoryKey(category);
    card.dataset.filtered = "false";
    card.setAttribute("aria-label", `${category}, ${products.length} products. View category.`);

    const eyebrow = document.createElement("span");
    eyebrow.className = "product-category-card-eyebrow";
    eyebrow.textContent = "Category";
    const name = document.createElement("span");
    name.className = "product-category-card-name";
    name.textContent = category;
    const count = document.createElement("span");
    count.className = "product-category-card-count";
    count.textContent = `${products.length} ${products.length === 1 ? "product" : "products"}`;
    const link = document.createElement("span");
    link.className = "product-category-card-link";
    link.textContent = "View products";
    card.append(eyebrow, name, count, link);
    return card;
  }

  function updateProductCatalogHeader() {
    const heading = document.querySelector("#product-catalog-heading");
    const copy = document.querySelector("#product-catalog-copy");
    const backButton = document.querySelector(".product-category-back");
    const catalogAction = document.querySelector("#product-catalog-action");
    const catalogActionLabel = document.querySelector("#product-catalog-action-label");
    const lede = document.querySelector("#view-products .view-head .lede");
    const inCategory = selectedProductCategory !== null;

    catalogAction.dataset.action = inCategory ? "add-product" : "add-category";
    catalogActionLabel.textContent = inCategory ? "Add product" : "Add category";
    heading.textContent = inCategory ? selectedProductCategory : "Product categories";
    copy.textContent = inCategory
      ? `Products in the ${selectedProductCategory} category.`
      : "Categories sync automatically across devices.";
    backButton.hidden = !inCategory;
    lede.textContent = inCategory
      ? `Browse and manage ${selectedProductCategory} products.`
      : "Choose a category to browse its products, or add a category.";
    document.querySelector("#product-card-grid").setAttribute(
      "aria-label",
      inCategory ? `${selectedProductCategory} products` : "Product categories",
    );
  }

  function applyProductCardFilters(searchQuery) {
    const grid = document.querySelector("#product-card-grid");
    if (!grid) return;
    const activeView = document.querySelector(".view.is-active");
    const search = searchQuery ?? (activeView?.id === "view-products"
      ? document.querySelector("#global-search")?.value.trim().toLowerCase() || ""
      : "");
    const filter = document.querySelector("#view-products .table-filter").value.toLowerCase();
    const productRows = [...document.querySelectorAll("#view-products tbody tr[data-product-id]")];
    if (selectedProductCategory === null) {
      grid.querySelectorAll(".product-category-card").forEach((card) => {
        const categoryRows = productRows.filter((row) =>
          getProductCategoryKey(getProductCategoryLabel(row)) === card.dataset.categoryKey);
        const matchingRows = categoryRows.filter((row) => {
          const matchesStatus = filter === "all" || row.dataset.status === filter;
          const matchesSearch = !search
            || getProductCategoryLabel(row).toLowerCase().includes(search)
            || row.textContent.toLowerCase().includes(search);
          return matchesStatus && matchesSearch;
        });
        const matchesStatus = filter === "all" || categoryRows.some((row) => row.dataset.status === filter);
        const matchesSearch = !search
          || (card.dataset.category || "").toLowerCase().includes(search)
          || matchingRows.length > 0;
        card.dataset.filtered = String(!matchesStatus || !matchesSearch);
        const count = card.querySelector(".product-category-card-count");
        count.textContent = `${matchingRows.length} ${matchingRows.length === 1 ? "product" : "products"}`;
      });
    } else {
      grid.querySelectorAll(".product-card").forEach((card) => {
        const row = findProductRow(card.dataset.productId);
        const matchesStatus = filter === "all" || card.dataset.status === filter;
        const matchesCategory = row
          && getProductCategoryKey(getProductCategoryLabel(row)) === getProductCategoryKey(selectedProductCategory);
        const matchesSearch = !search || card.textContent.toLowerCase().includes(search);
        card.dataset.filtered = String(!matchesStatus || !matchesCategory || !matchesSearch);
      });
    }
    renderCardPagination("products");
  }

  function renderProductCards(products, error) {
    const grid = document.querySelector("#product-card-grid");
    grid.replaceChildren();
    updateProductCatalogHeader();
    const rows = products
      .map((product) => findProductRow(product.product_id))
      .filter(Boolean);
    if (error) {
      const state = document.createElement("div");
      state.className = "product-card-empty";
      const message = document.createElement("p");
      message.textContent = error;
      state.append(message);
      grid.append(state);
      renderCardPagination("products");
      return;
    }

    if (selectedProductCategory === null) {
      const categories = new Map();
      productCategoryItems.forEach((item) => {
        const category = String(item.category_name || "").trim();
        const key = getProductCategoryKey(category);
        if (category && !categories.has(key)) categories.set(key, { category, products: [] });
      });
      rows.forEach((row) => {
        const category = getProductCategoryLabel(row);
        const key = getProductCategoryKey(category);
        if (!categories.has(key)) categories.set(key, { category, products: [] });
        categories.get(key).products.push(row);
      });
      if (!categories.size) {
        const state = document.createElement("div");
        state.className = "product-card-empty";
        const message = document.createElement("p");
        message.textContent = "No product categories are available yet.";
        state.append(message);
        grid.append(state);
        renderCardPagination("products");
        return;
      }
      [...categories.values()]
        .sort((left, right) => left.category.localeCompare(right.category, undefined, { sensitivity: "base" }))
        .forEach(({ category, products: categoryProducts }) => {
          grid.append(createProductCategoryCard(category, categoryProducts));
        });
    } else {
      const categoryRows = rows.filter((row) =>
        getProductCategoryKey(getProductCategoryLabel(row)) === getProductCategoryKey(selectedProductCategory));
      categoryRows.forEach((row) => grid.append(createProductCard(row)));
      if (!categoryRows.length) {
        const state = document.createElement("div");
        state.className = "product-card-empty";
        const message = document.createElement("p");
        message.textContent = `No products are available in ${selectedProductCategory} yet.`;
        state.append(message);
        grid.append(state);
      }
    }
    applyProductCardFilters();
  }

  function openProductDetails(row) {
    const content = document.querySelector("#product-details-content");
    const actions = document.querySelector("#product-details-actions");
    const name = row.children[1].querySelector("strong")?.textContent || "Product details";
    const imagePanel = document.createElement("div");
    imagePanel.className = "product-details-image";
    const image = row.querySelector(".product-img");
    const emoji = row.querySelector(".product-sample-emoji");
    if (image) {
      const fullImage = image.cloneNode();
      fullImage.className = "product-details-photo";
      fullImage.alt = name;
      imagePanel.append(fullImage);
    } else if (emoji) {
      const fullEmoji = emoji.cloneNode(true);
      fullEmoji.className = "product-details-emoji";
      imagePanel.append(fullEmoji);
    } else {
      const placeholder = document.createElement("span");
      placeholder.className = "product-card-placeholder";
      placeholder.textContent = "No product photo";
      imagePanel.append(placeholder);
    }

    const summary = document.createElement("div");
    summary.className = "product-details-summary";
    const title = document.createElement("h2");
    title.id = "product-details-title";
    title.textContent = name;
    const brand = document.createElement("p");
    brand.className = "muted";
    brand.textContent = row.dataset.brand || "Brand not specified";
    summary.append(title, brand);
    const hero = document.createElement("div");
    hero.className = "product-details-hero";
    hero.append(imagePanel, summary);

    const facts = document.createElement("dl");
    facts.className = "product-details-facts";
    const addFact = (label, value) => {
      const item = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.textContent = value || "—";
      item.append(term, detail);
      facts.append(item);
    };
    addFact("Category", row.dataset.category || "");
    addFact("Price", formatProductPrice(row.dataset.price, row.dataset.currency));
    addFact("Status", row.dataset.isActive === "true" ? "Active" : "Inactive");
    addFact("Reviews", row.dataset.reviewCount);
    if (row.dataset.rating) addFact("Rating", `${row.dataset.rating} / 5`);
    if (row.dataset.createdAt) addFact("Added", formatDate(row.dataset.createdAt));

    const ingredients = document.createElement("div");
    ingredients.className = "product-details-description";
    const ingredientsTitle = document.createElement("h3");
    ingredientsTitle.textContent = "Ingredients";
    const ingredientsText = document.createElement("p");
    ingredientsText.textContent = row.dataset.ingredients || "No ingredients listed.";
    ingredients.append(ingredientsTitle, ingredientsText);

    const description = document.createElement("div");
    description.className = "product-details-description";
    const descriptionTitle = document.createElement("h3");
    descriptionTitle.textContent = "Description";
    const descriptionText = document.createElement("p");
    descriptionText.textContent = row.dataset.description || "No description provided.";
    description.append(descriptionTitle, descriptionText);
    if (row.dataset.skinConditions) {
      const suitable = document.createElement("p");
      const label = document.createElement("strong");
      label.textContent = "Suitable for: ";
      suitable.append(label, document.createTextNode(row.dataset.skinConditions));
      description.append(suitable);
    }
    content.replaceChildren(hero, facts, ingredients, description);

    actions.replaceChildren();
    const addDetailAction = (label, action, className) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.dataset.action = action;
      button.dataset.productId = row.dataset.productId;
      button.dataset.productName = name;
      button.textContent = label;
      actions.append(button);
    };
    addDetailAction("Edit product", "edit", "btn-primary btn-flow");
    if (row.dataset.isDemo === "true") {
      addDetailAction("Remove sample", "delete-sample-product", "btn-ghost danger-text");
    } else {
      addDetailAction(
        row.dataset.isActive === "true" ? "Remove product" : "Restore product",
        row.dataset.isActive === "true" ? "delete" : "restore-product",
        "btn-ghost",
      );
    }
    productDetailsDialog.showModal();
  }

  function createScanRow(scan) {
    const row = document.createElement("tr");
    row.dataset.status = scan.status;
    const scanName = `SC-${scan.analysis_id}`;
    addTextCell(row, scanName, { strong: true });
    addTextCell(row, scan.user_name);
    addTextCell(row, scan.analysis_type === "lesion" ? "Lesion" : "Facial");
    addTextCell(row, formatDate(scan.created_at, true));
    const status = document.createElement("td");
    addPill(status, statusLabel(scan.status), statusTone(scan.status));
    row.append(status);
    const actions = document.createElement("td");
    const description = [
      `Scan ${scanName}`,
      `User: ${scan.user_name}`,
      `Type: ${scan.analysis_type}`,
      `Status: ${scan.status}`,
      scan.model_version ? `Model: ${scan.model_version}` : "",
      scan.error_code ? `Error code: ${scan.error_code}` : "",
      scan.error_message || "",
      scan.guidance_text || "",
    ].filter(Boolean).join(" · ");
    addAction(actions, "View record", "details", { user: scanName, details: description });
    row.append(actions);
    return row;
  }

  function createIssueRow(issue) {
    const row = document.createElement("tr");
    row.dataset.issueType = issue.issue_type;
    row.dataset.targetId = issue.target_id;
    row.dataset.status = issue.review_status;
    row.dataset.sample = String(Boolean(issue.sample));
    addTextCell(row, `ISS-${issue.issue_type === "analysis" ? "A" : "I"}-${issue.target_id}`, { strong: true });
    addTextCell(row, `SC-${issue.analysis_id}`);
    addTextCell(row, issue.issue, { secondary: issue.details || "" });
    addTextCell(row, formatDate(issue.detected_at, true));
    const severity = document.createElement("td");
    addPill(severity, issue.severity, issue.severity === "High" ? "warn" : "soft");
    row.append(severity);
    const status = document.createElement("td");
    addPill(status, statusLabel(issue.review_status), statusTone(issue.review_status), "issue-status");
    status.querySelector(".issue-status").dataset.status = issue.review_status;
    if (issue.review_note) {
      const note = document.createElement("small");
      note.textContent = `Latest note: ${issue.review_note}`;
      status.append(note);
    }
    row.append(status);
    const actions = document.createElement("td");
    const issueId = `ISS-${issue.issue_type === "analysis" ? "A" : "I"}-${issue.target_id}`;
    const inspectionDetails = [
      `Issue: ${issue.issue}`,
      `Related scan: SC-${issue.analysis_id}`,
      `User: ${issue.user_name || "Unavailable"}`,
      `Detected: ${formatDate(issue.detected_at, true)}`,
      `Severity: ${issue.severity}`,
      `Current status: ${statusLabel(issue.review_status)}`,
      `Details: ${issue.details || "No additional technical details were provided."}`,
      issue.sample
        ? "Suggested follow-up: the user retried and the related scan completed. Verify the record, then set Resolved with a note if no further action is needed."
        : issue.issue_type === "image"
          ? "Suggested follow-up: if a new photo is needed, contact the user through your usual support channel and set Waiting for user. This dashboard does not send a message."
          : "Suggested follow-up: record the technical symptoms and set Escalated if engineering help is needed. This dashboard cannot retry the analysis.",
      issue.review_note ? `Latest admin note: ${issue.review_note}` : "",
      "This is operational monitoring, not a medical diagnosis.",
    ].join("\n");
    addAction(actions, "Inspect", "details", { user: issueId, details: inspectionDetails });
    addAction(actions, "Update follow-up", "issue-follow-up", {
      issueType: issue.issue_type,
      targetId: issue.target_id,
      issueName: issueId,
      status: issue.review_status,
      note: issue.review_note || "",
      sample: issue.sample ? "true" : undefined,
    });
    row.append(actions);
    return row;
  }

  function createReportRow(report) {
    const row = document.createElement("tr");
    row.dataset.reportId = report.report_id;
    row.dataset.reportStatus = report.status;
    row.dataset.status = report.status;
    const publicId = `UR-${report.report_id}`;
    addTextCell(row, publicId, { strong: true, secondary: report.subject });
    addTextCell(row, report.reporter_name);
    addTextCell(row, report.category);
    addTextCell(row, formatDate(report.created_at, true));
    const status = document.createElement("td");
    addPill(status, statusLabel(report.status), statusTone(report.status));
    row.append(status);
    const actions = document.createElement("td");
    const isOpen = ["pending", "in_progress"].includes(report.status);
    addAction(actions, isOpen ? "Mark resolved" : "Reopen", "resolve");
    addAction(actions, "Details", "details", { user: publicId });
    row.append(actions);
    row.dataset.details = report.description;
    return row;
  }

  function createLogRow(log) {
    const row = document.createElement("tr");
    addTextCell(row, formatDate(log.created_at, true));
    const identity = [log.actor_email, log.actor_role]
      .filter(Boolean)
      .map((value) => value === "admin" ? "Administrator" : value === "moderator" ? "Moderator" : value)
      .join(" · ");
    addTextCell(row, log.actor_name || "Unknown account", { strong: true, secondary: identity });

    const eventCell = document.createElement("td");
    eventCell.className = "log-event-cell";
    const eventTitle = document.createElement("strong");
    eventTitle.textContent = logActionLabel(log);
    eventCell.append(eventTitle);
    if (log.source === "login") {
      const reason = document.createElement("small");
      reason.textContent = log.result === "failure"
        ? `Why: ${logFailureReason(log.failure_reason)}`
        : "Password and verification code accepted";
      eventCell.append(reason);
    } else {
      const entries = logDetailEntries(log.details);
      if (entries.length) {
        const preview = document.createElement("small");
        preview.className = "log-change-preview";
        preview.textContent = entries.slice(0, 2).map(([label, value]) => `${label}: ${value}`).join(" · ");
        eventCell.append(preview);
        if (entries.length > 2) {
          const disclosure = document.createElement("details");
          disclosure.className = "log-change-details";
          const summary = document.createElement("summary");
          summary.textContent = `View all ${entries.length} changes`;
          const list = document.createElement("ul");
          entries.forEach(([label, value]) => {
            const item = document.createElement("li");
            const field = document.createElement("strong");
            field.textContent = `${label}: `;
            item.append(field, document.createTextNode(value));
            list.append(item);
          });
          disclosure.append(summary, list);
          eventCell.append(disclosure);
        }
      }
    }
    row.append(eventCell);

    const targetLabels = {
      analysis_issue: "Analysis issue",
      image_issue: "Image issue",
      login: "Sign-in",
      product: "Product",
      product_review: "Product review",
      review_report: "Review report",
      support_report: "Support report",
      user: "User account",
    };
    const targetType = targetLabels[log.target_type] || log.target_type;
    addTextCell(row, targetType
      ? `${targetType}${log.target_id ? ` #${log.target_id}` : ""}`
      : "Platform");
    const result = document.createElement("td");
    const isLogin = log.source === "login";
    const succeeded = isLogin ? log.result === "success" : true;
    addPill(result, isLogin ? (succeeded ? "Success" : "Failed") : "Saved", succeeded ? "good" : "warn");
    row.append(result);
    return row;
  }

  function renderActivity(logs) {
    const list = document.querySelector("#view-overview .activity-list");
    list.replaceChildren();
    if (!logs.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No administrative activity has been recorded yet.";
      list.append(empty);
      return;
    }
    logs.forEach((log) => {
      const item = document.createElement("div");
      const text = document.createElement("span");
      text.innerHTML = '<strong></strong><small></small>';
      text.querySelector("strong").textContent = logActionLabel(log);
      text.querySelector("small").textContent = `${log.actor_name} · ${formatDate(log.created_at, true)}`;
      const badge = document.createElement("span");
      badge.className = "pill pill-good";
      badge.textContent = "Recorded";
      item.append(text, badge);
      list.append(item);
    });
  }

  function renderBarChart(selector, activity, unit = " scans") {
    const chart = document.querySelector(selector);
    if (!chart) return;
    const totals = new Map(activity.map((item) => [
      String(item.activity_date).slice(0, 10),
      Number(item.total ?? item.average_seconds),
    ]));
    const points = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = new Date();
      day.setUTCHours(12, 0, 0, 0);
      day.setUTCDate(day.getUTCDate() - offset);
      const iso = day.toISOString().slice(0, 10);
      points.push({ date: iso, total: totals.get(iso) || 0 });
    }
    const max = Math.max(1, ...points.map((point) => point.total));
    chart.replaceChildren();
    points.forEach((point) => {
      const bar = document.createElement("div");
      const stem = document.createElement("i");
      const height = point.total ? Math.max(4, point.total / max * 100) : 0;
      stem.style.setProperty("--height", `${height}%`);
      stem.title = `${point.total}${unit}`;
      const label = document.createElement("small");
      label.textContent = new Intl.DateTimeFormat(undefined, { weekday: "short" })
        .format(new Date(`${point.date}T12:00:00Z`));
      bar.append(stem, label);
      chart.append(bar);
    });
  }

  function renderOverview(data) {
    overviewResponseData = data;
    const users = data.users;
    const products = data.products;
    const scans = data.scans;
    const attempted = Number(scans.completed_scans) + Number(scans.failed_scans);
    const completion = attempted ? `${(Number(scans.completed_scans) / attempted * 100).toFixed(1)}%` : "—";
    setStats("overview", [
      numberFormat.format(users.total_users),
      numberFormat.format(users.moderators),
      numberFormat.format(products.active_products),
      numberFormat.format(scans.scans_this_month),
      completion,
    ], ["Registered users", "Moderators", "Active products", "Scans this month", "Analysis completion"]);
    setStats("users", [
      numberFormat.format(users.total_users),
      numberFormat.format(users.active_users),
      numberFormat.format(users.suspended_users),
    ], ["Total users", "Active", "Suspended"]);
    setStats("ai-overview", [
      numberFormat.format(scans.scans_this_month),
      numberFormat.format(data.open_issues),
      scans.average_processing_seconds == null ? "—" : `${Number(scans.average_processing_seconds).toFixed(1)}s`,
      completion,
    ], ["Scans this month", "Open issues", "Avg. processing", "Completion rate"]);
    setStats("usage-reports", [
      numberFormat.format(scans.scans_this_month),
      numberFormat.format(data.monthly_active_users),
      Number(scans.scans_last_month) > 0
        ? `${((Number(scans.scans_this_month) - Number(scans.scans_last_month)) / Number(scans.scans_last_month) * 100).toFixed(1)}%`
        : "—",
      scans.average_processing_seconds == null ? "—" : `${Number(scans.average_processing_seconds).toFixed(1)}s`,
    ], ["Scans this month", "Active users · 30 days", "Change vs. last month", "Avg. analysis time"]);
    renderBarChart("#view-overview .chart-bars", data.weekly_scans);
    renderBarChart("#view-usage-reports .chart-bars", data.weekly_scans);
    renderActivity(data.recent_activity);
    const attentionItems = document.querySelectorAll("#view-overview .attention-list li:not(.glass-empty-state)");
    const attention = [
      [`${data.pending_review_reports} review reports`, "User-submitted reports awaiting review"],
      [`${data.open_issues} analysis issues`, "Failed scans or image-quality checks not yet reviewed"],
      [`${data.pending_reports} support reports`, "Pending or in-progress support cases"],
    ];
    attentionItems.forEach((item, index) => {
      if (!attention[index]) return;
      item.querySelector("strong").textContent = attention[index][0];
      item.querySelector("small").textContent = attention[index][1];
    });
    setOverviewLoading(false);
    document.querySelector("#view-ai-overview .date-stamp").firstChild.textContent = "AI ANALYSIS DATA ";
    document.querySelector("#view-ai-overview .date-stamp b").textContent = "Connected";
    document.querySelector("#ai-review-count").textContent = String(data.open_issues);
    renderAIReviewFocus(data.open_issues);
    window.skinwiseAdminNotificationCounts = {
      reviewReports: Number(data.pending_review_reports),
      issues: Number(data.open_issues),
      supportReports: Number(data.pending_reports),
    };
    window.dispatchEvent(new CustomEvent("skinwise-admin-notifications", {
      detail: window.skinwiseAdminNotificationCounts,
    }));
    if (savedIssueRecords !== null) updateAIReviewCount();
  }

  function renderAnalysisSummary(data) {
    const summary = data.summary;
    const total = Number(summary.total);
    const completed = Number(summary.completed);
    const failed = Number(summary.failed);
    const inProgress = Number(summary.in_progress);
    const completionRate = total ? completed / total * 100 : 0;
    const failureRate = total ? failed / total * 100 : 0;
    const progressRate = total ? inProgress / total * 100 : 0;
    const attempted = completed + failed;
    const successRate = attempted ? completed / attempted * 100 : 0;
    const average = summary.average_seconds == null ? "—" : `${Number(summary.average_seconds).toFixed(1)}s`;

    setStats("analysis-results", [
      numberFormat.format(total),
      total ? `${completionRate.toFixed(1)}%` : "—",
      average,
      numberFormat.format(failed),
    ], ["Scans", "Completion rate", "Avg. processing", "Failed"]);
    setStats("ai-performance", [
      total ? `${completionRate.toFixed(1)}%` : "—",
      average,
      total ? `${successRate.toFixed(1)}%` : "—",
      total ? `${failureRate.toFixed(1)}%` : "—",
    ], ["Completion rate", "Avg. processing", "Success rate", "Failure rate"]);

    const outcomeRows = document.querySelectorAll("#view-analysis-results .outcome-list > div");
    const outcomes = [
      ["Completed analyses", completionRate],
      ["Failed analyses", failureRate],
      ["Pending or processing", progressRate],
    ];
    outcomeRows.forEach((row, index) => {
      row.querySelector("span").textContent = outcomes[index][0];
      row.querySelector("b").textContent = total ? `${outcomes[index][1].toFixed(1)}%` : "—";
      row.querySelector("em").style.width = `${Math.min(100, outcomes[index][1])}%`;
    });

    const latestCard = document.querySelector("#view-analysis-results .admin-grid .card:nth-child(2)");
    const latestTitle = latestCard.querySelector(".card-head p");
    const latestStatus = latestCard.querySelector(".card-head .pill");
    const latestPreview = latestCard.querySelector(".result-preview");
    if (data.latest) {
      latestTitle.textContent = `SC-${data.latest.analysis_id} · ${data.latest.analysis_type}`;
      latestStatus.textContent = "Complete";
      latestStatus.className = "pill pill-good";
      latestPreview.textContent = data.latest.guidance_text || "Completed analysis";
    } else {
      latestTitle.textContent = "No completed analysis is available.";
      latestStatus.textContent = "No data";
      latestStatus.className = "pill pill-soft";
      latestPreview.textContent = "No analysis results yet.";
    }

    const imageHealth = data.images.total
      ? `${numberFormat.format(data.images.passed)} passed · ${numberFormat.format(data.images.failed)} failed`
      : "No image checks recorded";
    const healthRows = document.querySelectorAll("#view-ai-performance .health-list > div");
    if (healthRows[0]) {
      healthRows[0].querySelector("span").lastChild.textContent = " Saved analysis records";
      healthRows[0].querySelector("strong").textContent = numberFormat.format(total);
    }
    if (healthRows[1]) healthRows[1].querySelector("strong").textContent = imageHealth;
    if (healthRows[2]) healthRows[2].querySelector("strong").textContent = "Connected";
    if (healthRows[3]) healthRows[3].remove();
    document.querySelector("#view-ai-performance .card-head h3").textContent = "Database-backed data";
    document.querySelector("#view-ai-performance .card-head p").textContent =
      "Records available from the configured database";
    document.querySelector("#view-ai-performance .date-stamp").lastElementChild.innerHTML =
      '<i class="status-dot"></i> Based on saved analyses';
    const trendHeading = document.querySelector("#view-ai-performance .chart-bars")
      .closest(".card").querySelector("h3");
    trendHeading.textContent = "Average processing time";
    renderBarChart("#view-ai-performance .chart-bars", data.processing_trend, "s");
  }

  function setOverviewLoading(isLoading) {
    const overview = document.querySelector("#view-overview");
    overview.classList.toggle("overview-loading", isLoading);
    overview.setAttribute("aria-busy", String(isLoading));
    overview.querySelector(".admin-stats").setAttribute("aria-busy", String(isLoading));
    overview.querySelector(".attention-list").setAttribute("aria-busy", String(isLoading));
    overview.querySelectorAll(
      ".admin-stats .overview-skeleton-number, .attention-list .overview-skeleton-attention-title, .attention-list .overview-skeleton-attention-detail",
    ).forEach((element) => {
      element.classList.toggle("overview-skeleton", isLoading);
    });
  }

  const pageLoadingCounts = new WeakMap();

  function beginPageLoading(viewOrSelector) {
    const view = typeof viewOrSelector === "string"
      ? document.querySelector(viewOrSelector)
      : viewOrSelector;
    if (!view || view.id === "view-overview") return () => {};

    const count = pageLoadingCounts.get(view) || 0;
    pageLoadingCounts.set(view, count + 1);
    if (count === 0) {
      const skeleton = document.querySelector("#admin-page-skeleton-template").content.cloneNode(true);
      view.prepend(skeleton);
      view.classList.add("admin-page-loading");
      view.setAttribute("aria-busy", "true");
    }

    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      const remaining = (pageLoadingCounts.get(view) || 1) - 1;
      if (remaining > 0) {
        pageLoadingCounts.set(view, remaining);
        return;
      }
      pageLoadingCounts.delete(view);
      view.querySelector(":scope > .admin-page-skeleton")?.remove();
      view.classList.remove("admin-page-loading");
      view.setAttribute("aria-busy", "false");
    };
  }

  async function loadOverview() {
    const finishAIOverviewLoading = beginPageLoading("#view-ai-overview");
    const requestController = new AbortController();
    const requestTimeout = window.setTimeout(() => requestController.abort(), 20000);
    setOverviewLoading(true);
    try {
      const response = await adminApi("/api/admin/overview", { signal: requestController.signal });
      const data = await response.json();
      renderOverview(data);
    } catch (error) {
      overviewResponseData = null;
      setOverviewLoading(false);
      document.querySelectorAll("#view-overview .stat-num").forEach((number) => {
        number.textContent = "—";
      });
      document.querySelectorAll("#view-overview .attention-list li:not(.glass-empty-state)").forEach((item) => {
        item.querySelector("strong").textContent = "Data unavailable";
        item.querySelector("small").textContent = "Could not load this information.";
      });
      document.querySelectorAll("#view-ai-overview .stat-num").forEach((number) => {
        number.textContent = "—";
      });
      document.querySelector("#ai-review-summary").textContent = "AI summary unavailable";
      document.querySelector("#view-ai-overview .date-stamp b").textContent = "Data unavailable";
    } finally {
      window.clearTimeout(requestTimeout);
      finishAIOverviewLoading();
    }
  }

  async function loadProducts() {
    const finishLoading = beginPageLoading("#view-products");
    try {
      const response = await adminApi("/api/admin/products");
      const data = await response.json();
      try {
        productCategoryItems = await loadProductCategories();
      } catch (error) {
        productCategoryItems = [];
        notify(error.message || "Saved categories could not be loaded.");
      }
      const products = [...data.products, ...demoProducts];
      productCatalogItems = products;
      renderTable("#view-products tbody", products, createProductRow, "No products found.");
      renderProductCards(products);
    } catch (error) {
      productCategoryItems = [];
      productCatalogItems = [];
      renderTable("#view-products tbody", [], createProductRow, "", error.message || "Products could not be loaded.");
      renderProductCards([], error.message || "Products could not be loaded.");
    } finally {
      finishLoading();
    }
  }

  async function loadUsers() {
    return loadAdminView("/api/admin/users", (data) => {
      renderTable("#view-users tbody", data.users, createUserRow, "No user accounts found.");
      renderManagementCards("#user-management-grid", "#view-users tbody", "#view-users", "user");
    }, "#view-users tbody", (error) => {
      renderManagementCards("#user-management-grid", "#view-users tbody", "#view-users", "user", error);
    });
  }

  async function loadModerators() {
    return loadAdminView("/api/admin/moderators", (data) => {
      renderTable("#view-moderators tbody", data.moderators, createModeratorRow, "No moderators found.");
      renderManagementCards("#moderator-management-grid", "#view-moderators tbody", "#view-moderators", "moderator");
    }, "#view-moderators tbody", (error) => {
      renderManagementCards("#moderator-management-grid", "#view-moderators tbody", "#view-moderators", "moderator", error);
    });
  }

  async function loadIssues() {
    return loadAdminView("/api/admin/issues", (data) => {
      savedIssueRecords = data.issues;
      renderAIReviewQueue(savedIssueRecords);
    }, "#view-detection-errors tbody", null, ["#view-ai-overview"]);
  }

  async function loadReports() {
    return loadAdminView("/api/admin/support-reports", (data) => renderTable(
      "#view-user-reports tbody", data.reports, createReportRow, "No support reports found."
    ), "#view-user-reports tbody");
  }

  async function loadReviewReports() {
    return loadAdminView("/api/admin/review-reports", (data) => {
      renderTable("#review-report-rows", data.reports, createReviewReportRow, "No reported reviews found.");
      const pending = data.reports.filter((report) => report.status === "pending").length;
      document.querySelector("#review-report-total").textContent =
        `${pending} pending · ${data.reports.length} total`;
      document.querySelector("#review-report-tab-count").textContent = String(data.reports.length);
    }, "#review-report-rows");
  }

  async function loadLogs() {
    return loadAdminView("/api/admin/logs", (data) => {
      logRecords = Array.isArray(data.logs) ? data.logs : [];
      logPage = 1;
      renderLogs();
    }, "#view-logs tbody", () => {
      logRecords = [];
      logPage = 1;
      renderLogPagination(0);
    });
  }

  function filteredLogRecords() {
    const query = logSearchQuery.trim().toLowerCase();
    return logRecords.filter((log) => {
      if (!query) return true;
      const details = logDetailEntries(log.details).flat().join(" ");
      return [
        log.actor_name,
        log.actor_email,
        log.actor_role,
        logActionLabel(log),
        logFailureReason(log.failure_reason),
        log.target_type,
        log.target_id,
        details,
      ].join(" ").toLowerCase().includes(query);
    });
  }

  function renderLogs() {
    const records = filteredLogRecords();
    const pageCount = Math.max(1, Math.ceil(records.length / logPageSize));
    logPage = Math.min(Math.max(1, logPage), pageCount);
    const start = (logPage - 1) * logPageSize;
    renderTable(
      "#view-logs tbody",
      records.slice(start, start + logPageSize),
      createLogRow,
      logSearchQuery ? "No events match your search." : "No sign-ins or staff activity have been recorded yet."
    );
    renderLogPagination(records.length);
  }

  function renderLogPagination(total) {
    const pageCount = Math.max(1, Math.ceil(total / logPageSize));
    logPage = Math.min(Math.max(1, logPage), pageCount);
    const start = total ? (logPage - 1) * logPageSize + 1 : 0;
    const end = Math.min(logPage * logPageSize, total);
    document.querySelector("#log-page-summary").textContent =
      `${start}-${end} of ${total} events · Page ${logPage} of ${pageCount}`;
    document.querySelector("#log-prev-page").disabled = logPage <= 1;
    document.querySelector("#log-next-page").disabled = logPage >= pageCount || total === 0;

    const pageButtons = document.querySelector("#log-page-buttons");
    pageButtons.replaceChildren();
    let visiblePages;
    if (pageCount <= 7) {
      visiblePages = Array.from({ length: pageCount }, (_, index) => index + 1);
    } else if (logPage <= 4) {
      visiblePages = [1, 2, 3, 4, 5, "ellipsis", pageCount];
    } else if (logPage >= pageCount - 3) {
      visiblePages = [1, "ellipsis", ...Array.from({ length: 5 }, (_, index) => pageCount - 4 + index)];
    } else {
      visiblePages = [1, "ellipsis", logPage - 1, logPage, logPage + 1, "ellipsis", pageCount];
    }

    visiblePages.forEach((page) => {
      if (page === "ellipsis") {
        const ellipsis = document.createElement("span");
        ellipsis.className = "log-page-ellipsis";
        ellipsis.textContent = "…";
        ellipsis.setAttribute("aria-hidden", "true");
        pageButtons.append(ellipsis);
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "log-page-button";
      button.dataset.logPage = String(page);
      button.textContent = String(page);
      button.setAttribute("aria-label", `Page ${page}`);
      if (page === logPage) button.setAttribute("aria-current", "page");
      pageButtons.append(button);
    });
  }

  document.querySelector("#log-prev-page").addEventListener("click", () => {
    if (logPage > 1) {
      logPage -= 1;
      renderLogs();
    }
  });
  document.querySelector("#log-next-page").addEventListener("click", () => {
    const total = filteredLogRecords().length;
    if (logPage < Math.ceil(total / logPageSize)) {
      logPage += 1;
      renderLogs();
    }
  });
  document.querySelector("#log-page-buttons").addEventListener("click", (event) => {
    const button = event.target.closest("[data-log-page]");
    if (!button) return;
    const page = Number(button.dataset.logPage);
    const pageCount = Math.max(1, Math.ceil(filteredLogRecords().length / logPageSize));
    if (page >= 1 && page <= pageCount && page !== logPage) {
      logPage = page;
      renderLogs();
    }
  });

  async function loadAdminView(path, render, errorSelector, onError, additionalLoadingViews = []) {
    const targetView = document.querySelector(errorSelector)?.closest(".view");
    const loadingViews = [targetView, ...additionalLoadingViews
      .map((selector) => document.querySelector(selector)?.closest(".view"))]
      .filter((view, index, views) => view && views.indexOf(view) === index);
    const finishLoading = loadingViews.map((view) => beginPageLoading(view));
    try {
      const response = await adminApi(path);
      render(await response.json());
    } catch (error) {
      const message = error.message || "Data could not be loaded.";
      if (onError) onError(message);
      const target = document.querySelector(errorSelector);
      if (target?.tagName === "TBODY") {
        renderTable(errorSelector, [], () => null, "", message);
        if (errorSelector === "#review-report-rows") {
          document.querySelector("#review-report-total").textContent = "Unavailable";
          document.querySelector("#review-report-tab-count").textContent = "—";
        }
      } else if (target) {
        target.textContent = error.message || "Data could not be loaded.";
      }
    } finally {
      finishLoading.forEach((finish) => finish());
    }
  }

  async function loadAdminData() {
    document.querySelectorAll(".view tbody").forEach((body) => body.replaceChildren());
    document.querySelectorAll(".stat-num").forEach((number) => { number.textContent = "—"; });
    document.querySelectorAll(".chart-bars").forEach((chart) => chart.replaceChildren());
    document.querySelectorAll("#view-analysis-results .outcome-list b").forEach((value) => { value.textContent = "—"; });
    document.querySelectorAll("#view-analysis-results .outcome-list em").forEach((bar) => { bar.style.width = "0%"; });
    document.querySelector("#view-ai-overview .date-stamp").firstChild.textContent = "AI ANALYSIS DATA ";
    document.querySelector("#view-ai-overview .date-stamp b").textContent = "Loading";
    document.querySelector("#view-ai-performance .date-stamp b").textContent = "Loading analysis data";
    document.querySelector("#view-analysis-results .result-preview").textContent = "Loading saved results…";
    document.querySelectorAll("#view-ai-performance .health-list strong").forEach((item) => { item.textContent = "Loading"; });
    document.querySelector("#view-products .lede").textContent =
      "Manage product records stored in the database. Archiving keeps historical reviews intact.";
    document.querySelector("#view-moderators .table-card .muted").textContent =
      "Role changes are saved in the database and recorded in the system log.";
    document.querySelector("#view-moderators th:nth-child(2)").textContent = "Joined";
    document.querySelector("#view-ai-overview .lede").textContent =
      "Monitor saved scans, follow up on flagged issues, and review overall system performance.";
    document.querySelector("#view-ai-performance .lede").textContent =
      "Review saved analysis completion rates, processing times, and image-quality checks.";
    document.querySelector("#view-user-reports .lede").textContent =
      "Review account, privacy, product, or other support reports submitted by users.";
    setUsageReportsDescription("Scan submissions from the database · last 7 days.");
    await Promise.all([
      loadOverview(),
      loadUsers(),
      loadModerators(),
      loadProducts(),
      loadAdminView("/api/admin/scan-records", (data) => {
        savedScanRecords = data.scans;
        aiSampleActive = savedScanRecords.length === 0;
        renderTable(
          "#view-scan-records tbody",
          aiSampleActive ? [aiDemoScan] : data.scans,
          createScanRow,
          "No scan records found."
        );
        if (savedIssueRecords !== null) renderAIReviewQueue(savedIssueRecords);
        if (overviewResponseData) renderOverview(overviewResponseData);
        if (analysisSummaryData) renderAnalysisSummaryWithSample(analysisSummaryData);
      }, "#view-scan-records tbody"),
      loadIssues(),
      loadReports(),
      loadReviewReports(),
      loadLogs(),
      loadAdminView(
        "/api/admin/analysis-summary",
        renderAnalysisSummaryWithSample,
        "#view-analysis-results .result-preview",
        null,
        ["#view-ai-performance"],
      ),
      loadProfile(),
    ]);
  }

  function notify(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2800);
  }

  function renderProductReviews(reviews) {
    const list = document.querySelector("#product-review-list");
    list.replaceChildren();
    if (!reviews.length) {
      const hasReviewFilters = document.querySelector("#review-date-from").value
        || document.querySelector("#review-date-to").value
        || document.querySelector("#review-visibility").value !== "public";
      const emptyMessage = hasReviewFilters
        ? "Try clearing or widening your filters to see more reviews."
        : "Customer reviews will appear here after they are submitted.";
      const empty = createEmptyState("No matching product reviews", emptyMessage, "review-empty-state");
      list.append(empty);
      return;
    }

    reviews.forEach((review) => {
      const entry = document.createElement("article");
      entry.className = "review-entry";
      entry.dataset.reviewId = String(review.review_id);

      const head = document.createElement("div");
      head.className = "review-head";
      const avatar = document.createElement("span");
      avatar.className = "avatar avatar-sm";
      avatar.textContent = review.reviewer_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
      const identity = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = review.reviewer_name;
      const timestamp = new Date(review.created_at.endsWith("Z") ? review.created_at : `${review.created_at}Z`);
      const dateText = Number.isNaN(timestamp.getTime())
        ? review.created_at
        : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
      const product = document.createElement("small");
      product.textContent = `${review.product_name} · ${dateText}`;
      identity.append(name, product);
      const stars = document.createElement("span");
      stars.className = "review-stars";
      stars.setAttribute("aria-label", `${review.rating} out of 5 stars`);
      stars.textContent = `${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}`;
      head.append(avatar, identity, stars);
      if (review.status === "hidden") {
        const hidden = document.createElement("span");
        hidden.className = "pill pill-soft";
        hidden.textContent = "Hidden";
        head.append(hidden);
      }

      const copy = document.createElement("p");
      copy.textContent = review.review_text || "No written comment.";
      const actions = document.createElement("div");
      actions.className = "action-row";
      const details = document.createElement("button");
      details.type = "button";
      details.className = "table-action";
      details.dataset.action = "details";
      details.dataset.user = `Review by ${review.reviewer_name}`;
      details.textContent = "View details";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "table-action danger-text";
      remove.dataset.action = review.status === "hidden" ? "restore-review" : "remove-review";
      remove.dataset.reviewId = String(review.review_id);
      remove.textContent = review.status === "hidden" ? "Restore" : "Remove";
      if (review.status !== "hidden") remove.classList.add("danger-text");
      actions.append(details, remove);
      entry.append(head, copy, actions);
      list.append(entry);
    });
  }

  function setupReviewReportQueue() {
    const reportPanel = document.querySelector("#reported-reviews-panel");
    const card = document.createElement("section");
    card.className = "review-report-queue";
    card.id = "review-report-queue";
    const toolbar = document.createElement("div");
    toolbar.className = "table-toolbar";
    const heading = document.createElement("div");
    heading.innerHTML = "<h3>Reported reviews</h3><p class=\"muted\">Resolve valid reports or dismiss reports that do not identify a rule violation.</p>";
    const total = document.createElement("span");
    total.id = "review-report-total";
    total.className = "pill pill-soft";
    total.textContent = "Loading reports…";
    toolbar.append(heading, total);
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table");
    table.className = "data-table";
    table.innerHTML = "<thead><tr><th>Report</th><th>Review</th><th>Reporter</th><th>Reason</th><th>Received</th><th>Status</th><th>Action</th></tr></thead><tbody id=\"review-report-rows\"></tbody>";
    wrap.append(table);
    card.append(toolbar, wrap);
    reportPanel.append(card);
  }

  function setReviewMode(mode) {
    const showReports = mode === "reports";
    document.querySelector("#reported-reviews-panel").hidden = !showReports;
    document.querySelector("#product-reviews-panel").hidden = showReports;
    document.querySelectorAll("[data-review-mode]").forEach((button) => {
      const active = button.dataset.reviewMode === mode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  document.querySelectorAll("[data-review-mode]").forEach((button) => {
    button.addEventListener("click", () => setReviewMode(button.dataset.reviewMode));
  });

  function createReviewReportRow(report) {
    const row = document.createElement("tr");
    row.dataset.reviewReportId = report.report_id;
    row.dataset.status = report.status;
    addTextCell(row, `RR-${report.report_id}`, { strong: true, secondary: report.product_name });
    addTextCell(row, report.review_text || "No written comment.", {
      strong: false,
      secondary: `${report.reviewer_name} · ${report.rating}/5`,
    });
    addTextCell(row, report.reporter_name);
    addTextCell(row, report.reason, { secondary: report.details || "" });
    addTextCell(row, formatDate(report.created_at, true));
    const status = document.createElement("td");
    addPill(status, statusLabel(report.status), statusTone(report.status));
    row.append(status);
    const actions = document.createElement("td");
    if (report.status === "pending") {
      addAction(actions, "Resolve", "review-report-resolve", { reviewReportId: report.report_id });
      addAction(actions, "Dismiss", "review-report-dismiss", { reviewReportId: report.report_id });
    } else {
      addAction(actions, "Reopen", "review-report-reopen", { reviewReportId: report.report_id });
    }
    row.append(actions);
    return row;
  }

  async function loadProductReviews() {
    const finishLoading = beginPageLoading("#view-reviews");
    const message = document.querySelector("#review-report-message");
    try {
      const params = new URLSearchParams({
        page: String(reviewPage),
        page_size: String(reviewPageSize),
      });
      const dateFrom = document.querySelector("#review-date-from").value;
      const dateTo = document.querySelector("#review-date-to").value;
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      params.set("status", document.querySelector("#review-visibility").value);
      message.textContent = "Loading reviews…";
      message.classList.remove("is-error");

      const response = await adminApi(`/api/admin/product-reviews?${params}`);
      const result = await response.json();
      if (reviewPage > result.total_pages) {
        reviewPage = result.total_pages;
        return loadProductReviews();
      }
      reviewTotalPages = result.total_pages;
      renderProductReviews(result.reviews);
      document.querySelector("#review-total").textContent = `${result.total} ${result.total === 1 ? "review" : "reviews"}`;
      document.querySelector("#review-page-summary").textContent =
        `Page ${result.page} of ${result.total_pages} · ${result.total} total`;
      document.querySelector("#review-prev-page").disabled = result.page <= 1;
      document.querySelector("#review-next-page").disabled = result.page >= result.total_pages;
      message.textContent = "";
    } catch (error) {
      message.textContent = error.message || "Product reviews could not be loaded.";
      message.classList.add("is-error");
    } finally {
      finishLoading();
    }
  }

  document.querySelector("#review-apply-filters").addEventListener("click", () => {
    const dateFrom = document.querySelector("#review-date-from").value;
    const dateTo = document.querySelector("#review-date-to").value;
    if (dateFrom && dateTo && dateFrom > dateTo) {
      const message = document.querySelector("#review-report-message");
      message.textContent = "From date must be on or before the to date.";
      message.classList.add("is-error");
      return;
    }
    reviewPage = 1;
    reviewPageSize = Number(document.querySelector("#review-page-size").value);
    loadProductReviews();
  });
  document.querySelector("#review-clear-filters").addEventListener("click", () => {
    document.querySelector("#review-date-from").value = "";
    document.querySelector("#review-date-to").value = "";
    document.querySelector("#review-page-size").value = "10";
    document.querySelector("#review-visibility").value = "public";
    reviewPage = 1;
    reviewPageSize = 10;
    loadProductReviews();
  });
  document.querySelector("#review-prev-page").addEventListener("click", () => {
    if (reviewPage > 1) {
      reviewPage -= 1;
      loadProductReviews();
    }
  });
  document.querySelector("#review-next-page").addEventListener("click", () => {
    if (reviewPage < reviewTotalPages) {
      reviewPage += 1;
      loadProductReviews();
    }
  });

  function updateAIReviewCount() {
    const queueOpenIssues = [...document.querySelectorAll("#view-detection-errors .issue-status")]
      .filter((status) => !closedIssueStatuses.has(status.dataset.status)).length;
    const openBadge = document.querySelector("#detection-open-count");
    if (openBadge) {
      openBadge.textContent = `${queueOpenIssues} open`;
      openBadge.className = `pill ${queueOpenIssues ? "pill-warn" : "pill-good"}`;
    }

    if (!overviewResponseData) return;
    const liveOpenIssues = Number(overviewResponseData.open_issues);
    document.querySelector("#ai-review-count").textContent = String(liveOpenIssues);
    renderAIReviewFocus(liveOpenIssues);
  }

  function renderAIReviewFocus(openIssues) {
    const hasOpenIssues = Number(openIssues) > 0;
    const focusCard = document.querySelector(".ai-issue-focus");
    const focusIcon = focusCard.querySelector(".ai-issue-focus-mark use");
    focusCard.dataset.state = hasOpenIssues ? "attention" : "clear";
    focusIcon.setAttribute("href", hasOpenIssues ? "#i-alert" : "#i-check");
    document.querySelector("#ai-review-summary").textContent = hasOpenIssues
      ? `${openIssues} ${openIssues === 1 ? "issue needs" : "issues need"} follow-up`
      : "All clear";
    document.querySelector("#ai-review-summary-copy").textContent = hasOpenIssues
      ? "Inspect saved failures in the issue queue, update their follow-up status, and record an admin note."
      : "No open issue records currently need Admin follow-up.";
  }

  const profileForm = document.querySelector("#profile-form");
  const defaultProfile = {
    name: signedInUser.full_name || "Skinwise Admin",
    email: signedInUser.email || "admin@skinwise.example",
    photo: ""
  };
  const profileStorageKey = "skinwise-admin-profile";
  const profilePhotoPreferenceKey = "skinwise-admin-save-profile-photo";
  let currentProfile = { ...defaultProfile };
  let profilePhotoData = "";
  let profilePhotoReader = null;
  const profilePhotoInput = profileForm.elements.namedItem("photo");
  const removeProfilePhotoButton = document.querySelector("[data-profile-remove-photo]");
  const profilePhotoStorageInput = document.querySelector("#profile-photo-storage");
  let storeProfilePhotoOnDevice = true;

  function normalizeProfile(savedProfile) {
    if (!savedProfile || typeof savedProfile !== "object" || Array.isArray(savedProfile)) return { ...defaultProfile };
    const photo = typeof savedProfile.photo === "string"
      && savedProfile.photo.length <= 1400000
      && /^data:image\/(?:png|jpeg|webp);base64,/i.test(savedProfile.photo)
      ? savedProfile.photo
      : "";
    return {
      name: defaultProfile.name,
      email: defaultProfile.email,
      photo
    };
  }

  function renderProfilePhoto(photo) {
    document.querySelectorAll("[data-profile-photo]").forEach((image) => {
      image.hidden = !photo;
      if (photo) image.src = photo;
      else image.removeAttribute("src");
    });
    removeProfilePhotoButton.hidden = !photo;
  }

  async function loadProfile() {
    const finishLoading = beginPageLoading("#view-settings");
    try {
      const response = await adminApi("/api/admin/me");
      const profile = await response.json();
      currentAdminUserId = Number(profile.user_id);
      signedInUser = { ...signedInUser, ...profile };
      authStorage.setItem("skinwise.user", JSON.stringify(signedInUser));
      currentProfile = {
        ...currentProfile,
        name: profile.full_name,
        email: profile.email,
      };
      renderProfile(currentProfile);
    } catch (error) {
      notify(error.message || "Your admin profile could not be loaded.");
    } finally {
      finishLoading();
    }
  }

  function renderProfile(profile) {
    profileForm.elements.namedItem("name").value = profile.name;
    profileForm.elements.namedItem("email").value = profile.email;
    document.querySelectorAll("[data-profile-name]").forEach((element) => {
      element.textContent = profile.name;
    });
    const nameParts = profile.name.trim().split(/\s+/).filter(Boolean);
    const initialsParts = nameParts[0]?.toLowerCase() === "skinwise" ? nameParts.slice(1) : nameParts;
    const initials = profile.name === defaultProfile.name
      ? "AD"
      : initialsParts.slice(0, 2).map((part) => Array.from(part)[0].toUpperCase()).join("") || "AD";
    document.querySelectorAll("[data-profile-avatar]").forEach((element) => {
      element.querySelector("[data-profile-initials]").textContent = initials;
    });
    profilePhotoData = profile.photo;
    profilePhotoStorageInput.checked = storeProfilePhotoOnDevice;
    renderProfilePhoto(profilePhotoData);
  }

  try {
    storeProfilePhotoOnDevice = window.localStorage.getItem(profilePhotoPreferenceKey) !== "false";
    const savedProfile = window.localStorage.getItem(profileStorageKey);
    if (savedProfile && storeProfilePhotoOnDevice) currentProfile = normalizeProfile(JSON.parse(savedProfile));
  } catch {
    notify("Saved profile could not be loaded. The default profile is shown.");
  }
  renderProfile(currentProfile);

  profilePhotoStorageInput.addEventListener("change", () => {
    const previous = storeProfilePhotoOnDevice;
    storeProfilePhotoOnDevice = profilePhotoStorageInput.checked;
    try {
      window.localStorage.setItem(profilePhotoPreferenceKey, String(storeProfilePhotoOnDevice));
      if (!storeProfilePhotoOnDevice) {
        window.localStorage.removeItem(profileStorageKey);
      }
    } catch {
      storeProfilePhotoOnDevice = previous;
      profilePhotoStorageInput.checked = previous;
      notify("The profile photo privacy preference could not be saved in this browser.");
      return;
    }
    notify(storeProfilePhotoOnDevice
      ? "The profile photo will be remembered here when you save your profile."
      : "The saved profile photo was removed from this browser.");
  });

  profilePhotoInput.addEventListener("change", () => {
    if (profilePhotoReader) {
      const previousReader = profilePhotoReader;
      profilePhotoReader = null;
      previousReader.abort();
    }
    const file = profilePhotoInput.files[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      profilePhotoInput.value = "";
      notify("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > 1024 * 1024) {
      profilePhotoInput.value = "";
      notify("Choose an image smaller than 1 MB.");
      return;
    }

    const reader = new FileReader();
    profilePhotoReader = reader;
    reader.addEventListener("load", () => {
      if (profilePhotoReader !== reader) return;
      profilePhotoReader = null;
      if (typeof reader.result !== "string") {
        notify("The selected photo could not be read. Choose another image.");
        return;
      }
      profilePhotoData = reader.result;
      renderProfilePhoto(profilePhotoData);
      notify("Photo selected. Save your profile to keep it.");
    });
    reader.addEventListener("error", () => {
      if (profilePhotoReader !== reader) return;
      profilePhotoReader = null;
      notify("The selected photo could not be read. Choose another image.");
    });
    reader.readAsDataURL(file);
  });

  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!profileForm.reportValidity()) return;
    if (profilePhotoReader) {
      notify("Wait for the profile photo to finish loading, then save again.");
      return;
    }
    const formData = new FormData(profileForm);
    const updatedProfile = {
      name: String(formData.get("name") || "").trim(),
      email: String(formData.get("email") || "").trim(),
      photo: profilePhotoData
    };
    if (!updatedProfile.name) {
      profileForm.elements.namedItem("name").focus();
      notify("Enter a name before saving your profile.");
      return;
    }

    try {
      const profile = await adminJson("/api/admin/me", "PATCH", {
        full_name: updatedProfile.name,
        email: updatedProfile.email,
      });
      currentProfile = { ...updatedProfile, name: profile.full_name, email: profile.email };
      signedInUser = { ...signedInUser, ...profile };
      authStorage.setItem("skinwise.user", JSON.stringify(signedInUser));
      try {
        if (storeProfilePhotoOnDevice) {
          window.localStorage.setItem(profileStorageKey, JSON.stringify({ photo: currentProfile.photo }));
        } else {
          window.localStorage.removeItem(profileStorageKey);
        }
      } catch {
        notify("Profile saved to the database, but the photo preference could not be applied.");
        renderProfile(currentProfile);
        return;
      }
      renderProfile(currentProfile);
      notify(storeProfilePhotoOnDevice
        ? "Name and email saved to your account. The profile photo is stored in this browser."
        : "Name and email saved to your account. The profile photo is not stored in this browser.");
    } catch (error) {
      notify(error.message || "The admin profile could not be saved.");
    }
  });
  removeProfilePhotoButton.addEventListener("click", () => {
    if (profilePhotoReader) {
      const reader = profilePhotoReader;
      profilePhotoReader = null;
      reader.abort();
    }
    profilePhotoInput.value = "";
    profilePhotoData = "";
    renderProfilePhoto("");
    notify("Photo removed. Save your profile to keep the change.");
  });
  document.querySelector("[data-profile-reset]").addEventListener("click", () => {
    if (profilePhotoReader) {
      const reader = profilePhotoReader;
      profilePhotoReader = null;
      reader.abort();
    }
    profilePhotoInput.value = "";
    renderProfile(currentProfile);
    notify("Unsaved profile changes discarded.");
  });

  function animateCounters(view) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    view.querySelectorAll(".stat-num").forEach((counter) => {
      if (counter.dataset.countAnimated) return;
      const finalText = counter.textContent.trim();
      const match = finalText.match(/^([+-]?)([\d,]+)(\.\d+)?(%|s)?$/);
      if (!match) return;

      const decimals = match[3] ? match[3].length - 1 : 0;
      const target = Number(`${match[1]}${match[2].replace(/,/g, "")}${match[3] || ""}`);
      const sign = target < 0 ? "-" : match[1] === "+" ? "+" : "";
      const magnitude = Math.abs(target);
      const startedAt = performance.now();
      counter.dataset.countAnimated = "true";

      function tick(now) {
        const progress = Math.min((now - startedAt) / 700, 1);
        const eased = 1 - (1 - progress) ** 3;
        const current = magnitude * eased;
        const formatted = new Intl.NumberFormat(undefined, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals
        }).format(current);
        counter.textContent = `${sign}${formatted}${match[4] || ""}`;
        if (progress < 1) window.requestAnimationFrame(tick);
      }

      window.requestAnimationFrame(tick);
    });
  }

  function closeAnimatedDialog(target) {
    if (!target.open || target.classList.contains("is-closing")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      target.close();
      return;
    }

    function finishClose(event) {
      if (event.target !== target || event.animationName !== "dialog-out") return;
      target.removeEventListener("animationend", finishClose);
      target.classList.remove("is-closing");
      target.close();
    }

    target.addEventListener("animationend", finishClose);
    target.classList.add("is-closing");
  }

  function showProductFormError(message) {
    productFormError.textContent = message;
    productFormError.classList.remove("is-visible");
    if (!message) return;
    void productFormError.offsetWidth;
    productFormError.classList.add("is-visible");
  }

  function openView(name) {
    const view = document.querySelector(`#view-${name}`)
      || [...document.querySelectorAll("[data-dashboard-view]")].find((item) => item.dataset.dashboardView === name);
    if (!view) return;
    document.querySelectorAll(".view").forEach((item) => item.classList.toggle("is-active", item === view));
    document.querySelectorAll(".side-item[data-view]").forEach((item) => item.classList.toggle("is-active", item.dataset.view === name));
    const globalSearch = document.querySelector("#global-search");
    if (globalSearch) globalSearch.value = "";
    document.querySelectorAll(`#view-${name} tbody tr`).forEach((row) => row.hidden = false);
    if (view.id === "view-users") {
      cardPages.users = 1;
      applyManagementFilters("#view-users");
    } else if (view.id === "view-moderators") {
      cardPages.moderators = 1;
      applyManagementFilters("#view-moderators");
    } else if (view.id === "view-products") {
      selectedProductCategory = null;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
    }
    history.replaceState(null, "", `#${name}`);
    sidebar.classList.remove("open");
    animateCounters(view);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) window.scrollTo(0, 0);
    else window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function addProductDescriptionColumn() {
    const table = document.querySelector("#view-products .data-table");
    const header = [...table.tHead.rows[0].cells].find((cell) => cell.textContent.trim() === "Product");
    const descriptionHeader = document.createElement("th");
    descriptionHeader.scope = "col";
    descriptionHeader.textContent = "Description";
    header.after(descriptionHeader);
    Array.from(table.tBodies[0].rows).forEach((row) => {
      const descriptionCell = row.insertCell(2);
      descriptionCell.className = "product-description-cell";
      const parsedDescription = splitProductDescription(row.dataset.description || "");
      row.dataset.description = parsedDescription.description;
      row.dataset.skinConditions = parsedDescription.skinConditions;
      descriptionCell.textContent = parsedDescription.description || "No description provided.";
      if (parsedDescription.skinConditions) {
        const suitability = document.createElement("small");
        suitability.className = "product-skin-label";
        suitability.textContent = `Suitable for: ${parsedDescription.skinConditions}`;
        descriptionCell.append(suitability);
      }
    });
  }

  document.querySelectorAll(".side-item[data-view]").forEach((button) => button.addEventListener("click", () => openView(button.dataset.view)));
  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-go]");
    if (target) openView(target.dataset.go);
  });

  const collapseButton = document.querySelector("#collapse-btn");
  const setSidebarCollapsed = (collapsed) => {
    app.classList.toggle("collapsed", collapsed);
    collapseButton.setAttribute("aria-expanded", String(!collapsed));
    collapseButton.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    collapseButton.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
  };
  collapseButton.addEventListener("click", () => {
    setSidebarCollapsed(!app.classList.contains("collapsed"));
  });
  document.querySelector("#menu-toggle").addEventListener("click", () => sidebar.classList.toggle("open"));
  document.querySelector("#global-search")?.addEventListener("input", (event) => {
    const query = event.target.value.trim().toLowerCase();
    const activeView = document.querySelector(".view.is-active");
    if (activeView.id === "view-users") {
      cardPages.users = 1;
      applyManagementFilters("#view-users");
    } else if (activeView.id === "view-moderators") {
      cardPages.moderators = 1;
      applyManagementFilters("#view-moderators");
    } else if (activeView.id === "view-logs") {
      logSearchQuery = query;
      logPage = 1;
      renderLogs();
    } else {
      activeView.querySelectorAll("tbody tr").forEach((row) => row.hidden = !row.textContent.toLowerCase().includes(query));
      if (activeView.id === "view-products") {
        cardPages.products = 1;
        applyProductCardFilters(query);
      }
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches(".table-filter")) {
      const filter = event.target.value.toLowerCase();
      const view = event.target.closest(".view");
      if (view?.id === "view-users") {
        cardPages.users = 1;
        applyManagementFilters("#view-users");
        return;
      }
      if (view?.id === "view-moderators") {
        cardPages.moderators = 1;
        applyManagementFilters("#view-moderators");
        return;
      }
      event.target.closest(".table-card").querySelectorAll("tbody tr").forEach((row) => {
        row.hidden = filter !== "all"
          && row.dataset.status !== filter
          && row.dataset.role !== filter
          && !row.textContent.toLowerCase().includes(filter.replaceAll("_", " "));
      });
      if (view?.id === "view-products") {
        cardPages.products = 1;
        applyProductCardFilters();
      }
    }
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-card-page]");
    if (!button || !(button.dataset.cardPage in cardPagination)) return;
    const key = button.dataset.cardPage;
    cardPages[key] += Number(button.dataset.pageDelta);
    renderCardPagination(key);
  });

  /*
  const datasets = {
    HAM10000: {
      name: "HAM10000 Skin Lesions", records: "10,015", format: "Images + CSV", status: "Passed",
      note: "94% of the expected information is present. No important file-structure issues were found.", progress: 94,
      purpose: "Example skin images and labels used to evaluate skin-analysis tools.",
      contents: "Skin lesion images and a spreadsheet describing each image."
    },
    Sephora: {
      name: "Sephora Products & Reviews", records: "8,642", format: "CSV", status: "Passed",
      note: "97% of the expected information is present. Product and review fields are available.", progress: 97,
      purpose: "Product and customer feedback examples used for catalog insights.",
      contents: "Product details, ratings, and written customer reviews."
    },
    "Amazon Beauty": {
      name: "Amazon Beauty Reviews", records: "12,500", format: "JSONL", status: "Pending",
      note: "This collection has not been checked yet. Select Check files to review its structure.", progress: 0,
      purpose: "Beauty product feedback examples used for review insights.",
      contents: "One product-review record per line, including ratings and written feedback."
    }
  };
  function selectDataset(item) {
    document.querySelectorAll(".dataset-item").forEach((entry) => entry.classList.toggle("is-selected", entry === item));
    const dataset = datasets[item.dataset.dataset];
    if (!dataset) return;
    document.querySelector("#dataset-name").textContent = dataset.name;
    document.querySelector("#dataset-records").textContent = dataset.records;
    document.querySelector("#dataset-format").textContent = dataset.format;
    document.querySelector("#dataset-status").textContent = dataset.status;
    document.querySelector("#dataset-note").textContent = dataset.note;
    document.querySelector("#dataset-purpose").textContent = dataset.purpose;
    document.querySelector("#dataset-contents").textContent = dataset.contents;
    document.querySelector(".dataset-detail .progress-track span").style.width = `${dataset.progress}%`;
    const detail = document.querySelector(".dataset-detail");
    detail.classList.remove("is-changing");
    void detail.offsetWidth;
    detail.classList.add("is-changing");
  }
  document.querySelectorAll(".dataset-item").forEach((item) => item.addEventListener("click", () => {
    selectDataset(item);
  }));
  */

  const productImageUrl = productForm.querySelector('[name="imageUrl"]');
  const productImageFile = productForm.querySelector('[name="imageFile"]');
  const productCategoryField = productForm.querySelector("#product-category-field");
  const productCategorySelect = productForm.querySelector('[name="category"]');
  const productCategoryName = productCategoryForm.querySelector('[name="categoryName"]');
  let productImagePreviewObjectUrl = "";

  function releaseProductImagePreview() {
    if (!productImagePreviewObjectUrl) return;
    URL.revokeObjectURL(productImagePreviewObjectUrl);
    productImagePreviewObjectUrl = "";
  }

  function showProductImage(source) {
    const preview = document.querySelector("#product-image-preview");
    const inlineImage = /^data:image\/(?:jpeg|png|webp);base64,/i.test(source) ? source : "";
    const safeSource = source.startsWith("blob:") ? source : inlineImage || safeImageUrl(source);
    preview.hidden = !safeSource;
    if (safeSource) preview.querySelector("img").src = safeSource;
    else preview.querySelector("img").removeAttribute("src");
  }

  function readProductImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("The selected photo could not be read."));
      }, { once: true });
      reader.addEventListener("error", () => reject(new Error("The selected photo could not be read.")), { once: true });
      reader.readAsDataURL(file);
    });
  }

  function openProductForm(row) {
    editingProductRow = row;
    productForm.reset();
    showProductFormError("");
    document.querySelector("#product-dialog-title").textContent = row ? "Edit product" : "Add a product";
    document.querySelector("#product-dialog-copy").textContent = row
      ? "Select the correct category; saving moves this product there."
      : `This product will be added to ${selectedProductCategory}.`;
    productCategoryField.hidden = !row;
    productCategorySelect.required = Boolean(row);
    productCategorySelect.replaceChildren();
    if (row) {
      const currentCategory = getProductCategoryLabel(row);
      const categories = new Map();
      productCategoryItems.forEach((item) => {
        const category = String(item.category_name || "").trim();
        const key = getProductCategoryKey(category);
        if (category && !categories.has(key)) categories.set(key, category);
      });
      productCatalogItems.forEach((product) => {
        const category = String(product.category || "").trim() || "Uncategorized";
        const key = getProductCategoryKey(category);
        if (!categories.has(key)) categories.set(key, category);
      });
      categories.set(getProductCategoryKey(currentCategory), currentCategory);
      [...categories.values()]
        .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }))
        .forEach((category) => {
          const option = document.createElement("option");
          option.value = category;
          option.textContent = category;
          productCategorySelect.append(option);
        });
      productCategorySelect.value = currentCategory;
    }
    productForm.querySelector('[name="name"]').value = row?.children[1].querySelector("strong")?.textContent || "";
    productForm.querySelector('[name="description"]').value = row?.dataset.description || "";
    productForm.querySelector('[name="ingredients"]').value = row?.dataset.ingredients || "";
    productForm.querySelector('[name="price"]').value = row?.dataset.price || "";
    productForm.querySelector('[name="skinConditions"]').value = row?.dataset.skinConditions || "";
    productForm.querySelector('[name="status"]').value = row?.dataset.isActive === "true" ? "active" : "inactive";
    productForm.querySelector('[name="status"]').closest(".form-field").hidden = !row;
    productImageUrl.value = row?.dataset.imagePath || "";
    const demoProduct = row?.dataset.isDemo === "true"
      ? demoProducts.find((product) => String(product.product_id) === row.dataset.productId)
      : null;
    releaseProductImagePreview();
    showProductImage(demoProduct?.demo_image_data || productImageUrl.value);
    productDialog.showModal();
  }

  function showProductCategoryFormError(message) {
    productCategoryFormError.textContent = message;
    productCategoryFormError.classList.remove("is-visible");
    if (!message) return;
    void productCategoryFormError.offsetWidth;
    productCategoryFormError.classList.add("is-visible");
  }

  function openProductCategoryForm() {
    productCategoryForm.reset();
    showProductCategoryFormError("");
    productCategoryDialog.showModal();
    productCategoryName.focus();
  }

  addProductDescriptionColumn();

  document.querySelector("#view-products .table-toolbar p.muted").textContent =
    "Products available in the catalog.";
  document.querySelector("#view-scan-records .table-toolbar p.muted").textContent =
    "Latest scan records saved in the database.";
  document.querySelector("#view-detection-errors .table-toolbar p.muted").textContent =
    "Failed analyses and rejected image-quality checks from the database.";
  document.querySelector("#view-logs .table-toolbar p.muted").textContent =
    "Administrative actions recorded in the database.";
  setUsageReportsDescription("Scan submissions from the database · last 7 days.");
  document.querySelector("#view-ai-overview .date-stamp").firstChild.textContent = "AI ANALYSIS DATA ";
  const userSuspendedOption = document.querySelector('#view-users .table-filter option[value="banned"]');
  if (userSuspendedOption) {
    userSuspendedOption.value = "suspended";
    userSuspendedOption.textContent = "Suspended";
  }
  const productFilter = document.querySelector("#view-products .table-filter");
  productFilter.replaceChildren();
  [["all", "All products"], ["active", "Active"], ["archived", "Inactive"]].forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    productFilter.append(option);
  });
  const scanFilter = document.querySelector("#view-scan-records .table-filter");
  scanFilter.replaceChildren();
  [["all", "All scans"], ["completed", "Completed"], ["processing", "Processing"], ["pending", "Pending"], ["failed", "Failed"]]
    .forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      scanFilter.append(option);
    });
  const reportFilter = document.querySelector("#view-user-reports .table-filter");
  reportFilter.replaceChildren();
  [["all", "All reports"], ["pending", "Pending"], ["in_progress", "In progress"], ["resolved", "Resolved"], ["dismissed", "Dismissed"]]
    .forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      reportFilter.append(option);
    });
  productImageUrl.addEventListener("input", () => {
    productImageFile.value = "";
    releaseProductImagePreview();
    showProductImage(productImageUrl.value);
  });
  productImageFile.addEventListener("change", () => {
    releaseProductImagePreview();
    const file = productImageFile.files[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      productImageFile.value = "";
      notify("Choose a JPG, PNG, or WebP product photo.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      productImageFile.value = "";
      notify("Choose a product photo that is 5 MB or smaller.");
      return;
    }
    productImageUrl.value = "";
    productImagePreviewObjectUrl = URL.createObjectURL(file);
    showProductImage(productImagePreviewObjectUrl);
  });
  productForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    showProductFormError("");
    if (!editingProductRow && selectedProductCategory === null) {
      showProductFormError("Select a category before adding a product.");
      return;
    }
    if (!productForm.checkValidity()) {
      const invalidField = productForm.querySelector(":invalid");
      const label = invalidField?.closest(".form-field")?.childNodes[0]?.textContent.trim() || "required field";
      showProductFormError(`Please check the ${label.toLowerCase()} field.`);
      productForm.reportValidity();
      return;
    }
    if (!productImageFile.files[0] && productImageUrl.value) {
      try {
        const imageUrl = new URL(productImageUrl.value, window.location.origin);
        const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(productImageUrl.value);
        const isHttpUrl = /^https?:\/\//i.test(productImageUrl.value)
          && (imageUrl.protocol === "http:" || imageUrl.protocol === "https:");
        const isRelativePath = !hasScheme && !productImageUrl.value.startsWith("//");
        if (!isHttpUrl && !isRelativePath) throw new Error("Unsupported image link");
      } catch {
        showProductFormError("Choose a photo or enter an http or https image link.");
        return;
      }
    }

    const values = Object.fromEntries(new FormData(productForm).entries());
    const wasNewProduct = !editingProductRow;
    const productId = editingProductRow?.dataset.productId;
    const payload = {
      product_name: String(values.name).trim(),
      description: combineProductDescription(String(values.description), String(values.skinConditions)),
      ingredients: String(values.ingredients).trim() || null,
      price: values.price === "" ? null : Number(values.price),
      image_path: productImageUrl.value.trim() || null,
    };
    if (wasNewProduct) payload.category = selectedProductCategory;
    else {
      const selectedCategory = productCategorySelect.value;
      if (getProductCategoryKey(selectedCategory) !== getProductCategoryKey(getProductCategoryLabel(editingProductRow))) {
        payload.category = selectedCategory;
      }
    }
    if (editingProductRow) {
      payload.currency = editingProductRow.dataset.currency || "USD";
      payload.is_active = values.status === "active";
    }
    const submitButton = productForm.querySelector('[type="submit"]');
    submitButton.disabled = true;
    try {
      if (editingProductRow?.dataset.isDemo === "true") {
        const demoProduct = demoProducts.find((product) => String(product.product_id) === productId);
        if (!demoProduct) throw new Error("This product is no longer available.");
        if (productImageFile.files[0]) {
          payload.demo_image_data = await readProductImage(productImageFile.files[0]);
          payload.image_path = null;
        } else if (productImageUrl.value.trim()) {
          payload.demo_image_data = "";
        } else {
          payload.demo_image_data = demoProduct.demo_image_data || "";
        }
        Object.assign(demoProduct, payload);
        if (payload.category) selectedProductCategory = payload.category;
        closeAnimatedDialog(productDialog);
        if (productDetailsDialog.open) productDetailsDialog.close();
        await loadProducts();
        notify("Product updated for this dashboard session.");
        return;
      }
      if (productImageFile.files[0]) {
        const imageForm = new FormData();
        imageForm.append("file", productImageFile.files[0]);
        const uploaded = await adminApi("/api/admin/product-images", {
          method: "POST",
          body: imageForm,
        });
        payload.image_path = (await uploaded.json()).image_path;
      }
      await adminJson(
        wasNewProduct ? "/api/admin/products" : `/api/admin/products/${encodeURIComponent(productId)}`,
        wasNewProduct ? "POST" : "PATCH",
        payload,
      );
      if (!wasNewProduct && payload.category) selectedProductCategory = payload.category;
      closeAnimatedDialog(productDialog);
      if (productDetailsDialog.open) productDetailsDialog.close();
      await loadProducts();
      await loadOverview();
      notify(wasNewProduct ? "Product saved to the database." : "Product updated in the database.");
    } catch (error) {
      showProductFormError(error.message || "The product could not be saved.");
    } finally {
      submitButton.disabled = false;
    }
  });
  productCategoryForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    showProductCategoryFormError("");
    if (!productCategoryForm.checkValidity()) {
      productCategoryForm.reportValidity();
      return;
    }
    const categoryName = productCategoryName.value.trim();
    if (!categoryName) {
      showProductCategoryFormError("Enter a category name.");
      productCategoryName.focus();
      return;
    }
    const submitButton = productCategoryForm.querySelector('[type="submit"]');
    submitButton.disabled = true;
    try {
      const categoryKey = getProductCategoryKey(categoryName);
      const categoryExists = productCategoryItems.some((category) =>
        getProductCategoryKey(category.category_name) === categoryKey)
        || productCatalogItems.some((product) =>
          getProductCategoryKey(String(product.category || "Uncategorized")) === categoryKey);
      if (categoryExists) {
        showProductCategoryFormError("That category already exists.");
        productCategoryName.focus();
        return;
      }
      const data = await adminJson("/api/admin/product-categories", "POST", {
        categories: [categoryName],
      });
      productCategoryItems = data.categories;
      selectedProductCategory = null;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
      closeAnimatedDialog(productCategoryDialog);
      notify(`${categoryName} category saved and synced across devices.`);
    } catch (error) {
      showProductCategoryFormError(error.message || "The category could not be saved.");
    } finally {
      submitButton.disabled = false;
    }
  });
  document.querySelectorAll("[data-close-product]").forEach((button) => button.addEventListener("click", () => closeAnimatedDialog(productDialog)));
  document.querySelectorAll("[data-close-product-category]").forEach((button) => button.addEventListener("click", () => closeAnimatedDialog(productCategoryDialog)));
  document.querySelectorAll("[data-close-product-details]").forEach((button) => button.addEventListener("click", () => closeAnimatedDialog(productDetailsDialog)));
  document.querySelectorAll("[data-close-issue-workflow]").forEach((button) => {
    button.addEventListener("click", () => closeAnimatedDialog(issueWorkflowDialog));
  });
  [dialog, issueWorkflowDialog, productDialog, productDetailsDialog, productCategoryDialog].forEach((target) => target.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeAnimatedDialog(target);
  }));
  issueWorkflowDialog.addEventListener("close", () => {
    issueWorkflowForm.reset();
    document.querySelector("#issue-workflow-error").hidden = true;
  });
  issueWorkflowForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.querySelector("#issue-workflow-status").value;
    const note = document.querySelector("#issue-workflow-note").value.trim();
    const error = document.querySelector("#issue-workflow-error");
    const submitButton = issueWorkflowForm.querySelector('button[type="submit"]');
    error.hidden = true;
    if (!note) {
      error.textContent = "Add a note describing the follow-up before saving.";
      error.hidden = false;
      return;
    }

    submitButton.disabled = true;
    try {
      if (issueWorkflowForm.dataset.sample === "true") {
        aiSampleIssueStatus = status;
        aiSampleIssueNote = note;
        renderAIReviewQueue(savedIssueRecords || []);
        closeAnimatedDialog(issueWorkflowDialog);
        notify("Sample follow-up saved locally. It resets when you refresh.");
        return;
      }

      await adminJson(
        `/api/admin/issues/${encodeURIComponent(issueWorkflowForm.dataset.issueType)}/${encodeURIComponent(issueWorkflowForm.dataset.targetId)}`,
        "PATCH",
        { status, note },
      );
      await Promise.all([loadIssues(), loadOverview()]);
      closeAnimatedDialog(issueWorkflowDialog);
      notify(`Follow-up saved as ${statusLabel(status)}.`);
    } catch (requestError) {
      error.textContent = requestError.message || "The follow-up could not be saved.";
      error.hidden = false;
    } finally {
      submitButton.disabled = false;
    }
  });
  productDialog.addEventListener("close", () => {
    productForm.reset();
    releaseProductImagePreview();
    showProductImage("");
    editingProductRow = null;
  });
  productCategoryDialog.addEventListener("close", () => {
    productCategoryForm.reset();
    showProductCategoryFormError("");
  });

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    const row = button.closest("tr, .review-entry")
      || (button.dataset.userId ? findUserRow(button.dataset.userId) || findModeratorRow(button.dataset.userId) : null)
      || findProductRow(button.dataset.productId);
    const name = button.dataset.user || button.dataset.productName
      || row?.querySelector("td strong, .review-head strong")?.textContent || "this record";

    if (action === "product-details") {
      if (row) openProductDetails(row);
      return;
    }
    if (action === "open-product-category") {
      selectedProductCategory = button.dataset.category;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
      return;
    }
    if (action === "back-product-categories") {
      selectedProductCategory = null;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
      return;
    }
    if (action === "details") {
      document.querySelector("#dialog-title").textContent = name;
      document.querySelector("#dialog-copy").textContent = row?.closest("#view-reviews")
        ? "This is a user-submitted product review. Users can publish reviews directly; administrators only inspect and remove content that violates platform rules."
        : button.dataset.details || row?.dataset.details || "No additional details are available for this record.";
      dialog.showModal();
      return;
    }
    if (action === "issue-follow-up" && row?.closest("#view-detection-errors")) {
      const issueType = button.dataset.issueType;
      document.querySelector("#issue-workflow-title").textContent = `Follow up: ${button.dataset.issueName}`;
      document.querySelector("#issue-workflow-record").value = button.dataset.issueName;
      document.querySelector("#issue-workflow-status").value = button.dataset.status || "open";
      document.querySelector("#issue-workflow-note").value = button.dataset.note || "";
      document.querySelector("#issue-workflow-guidance").textContent = issueType === "image"
        ? "Check the image-quality reason. If a new photo is needed, contact the user through your usual support channel, then record Waiting for user. No message is sent by this dashboard."
        : "Check the failure reason. Record what you investigated, and use Escalated if technical support is needed. This dashboard cannot retry the analysis.";
      issueWorkflowForm.dataset.issueType = issueType;
      issueWorkflowForm.dataset.targetId = button.dataset.targetId;
      issueWorkflowForm.dataset.sample = button.dataset.sample || "false";
      document.querySelector("#issue-workflow-error").hidden = true;
      issueWorkflowDialog.showModal();
      return;
    }
    if (action === "ban" || action === "demote" || action === "delete" || action === "hide" || action === "remove-review") {
      const prompt = action === "ban" ? "Suspend this user?" : action === "demote" ? "Remove this moderator role?" : action === "delete" ? "Remove this product from active listings? You can restore it later." : action === "remove-review" ? "Remove this review from public listings?" : "Hide this review?";
      if (!window.confirm(prompt)) return;
    }
    if (action === "ban" || action === "unban") {
      try {
        await adminJson(`/api/admin/users/${encodeURIComponent(row.dataset.userId)}`, "PATCH", {
          account_status: action === "ban" ? "suspended" : "active",
        });
        await Promise.all([loadUsers(), loadModerators(), loadOverview()]);
        notify(`${name} ${action === "ban" ? "suspended" : "reactivated"} in the database.`);
      } catch (error) {
        notify(error.message || "The account status could not be changed.");
      }
      return;
    }
    if (action === "promote" || action === "demote") {
      try {
        await adminJson(`/api/admin/users/${encodeURIComponent(row.dataset.userId)}`, "PATCH", {
          role: action === "promote" ? "moderator" : "user",
        });
        await Promise.all([loadUsers(), loadModerators(), loadOverview()]);
        notify(`${name} ${action === "promote" ? "promoted to moderator" : "demoted to user"} in the database.`);
      } catch (error) {
        notify(error.message || "The user role could not be changed.");
      }
      return;
    }
    if (action.startsWith("review-report-")) {
      const status = action === "review-report-resolve" ? "resolved"
        : action === "review-report-dismiss" ? "dismissed" : "pending";
      try {
        await adminJson(
          `/api/admin/review-reports/${encodeURIComponent(button.dataset.reviewReportId)}`,
          "PATCH",
          { status },
        );
        await Promise.all([loadReviewReports(), loadOverview()]);
        notify(status === "pending"
          ? "Product review report reopened."
          : `Product review report ${status}.`);
      } catch (error) {
        notify(error.message || "The product review report could not be updated.");
      }
      return;
    }
    if (action === "select-product") {
      document.querySelectorAll("#view-products tbody tr").forEach((entry) => entry.classList.toggle("selected-row", entry === row));
      notify(`${name} selected.`);
      return;
    }
    if (action === "delete-sample-product") {
      const demoIndex = demoProducts.findIndex((product) => String(product.product_id) === row?.dataset.productId);
      if (demoIndex === -1) {
        notify("This product is no longer available.");
        return;
      }
      demoProducts.splice(demoIndex, 1);
      if (productDetailsDialog.open) productDetailsDialog.close();
      await loadProducts();
      notify(`${name} removed from this dashboard session.`);
      return;
    }
    if (action === "remove-review") {
      try {
        await adminJson(`/api/admin/product-reviews/${encodeURIComponent(button.dataset.reviewId)}/hide`, "POST", {
          reason: button.dataset.moderationReason,
        });
        reviewPageSize = Number(document.querySelector("#review-page-size").value);
        notify("Review removed from public listings.");
        await loadProductReviews();
        await loadOverview();
      } catch (error) {
        notify(error.message || "The review could not be removed.");
      }
      return;
    }
    if (action === "restore-review") {
      try {
        await adminApi(`/api/admin/product-reviews/${encodeURIComponent(button.dataset.reviewId)}/restore`, {
          method: "POST",
        });
        notify("Review restored to its previous status.");
        await loadProductReviews();
        await loadOverview();
      } catch (error) {
        notify(error.message || "The review could not be restored.");
      }
      return;
    }
    if (action === "delete" || action === "restore-product") {
      try {
        await adminJson(`/api/admin/products/${encodeURIComponent(row.dataset.productId)}`, "PATCH", {
          is_active: action === "restore-product",
        });
        if (productDetailsDialog.open) productDetailsDialog.close();
        await Promise.all([loadProducts(), loadOverview()]);
        notify(action === "delete" ? "Product removed from active listings." : "Product restored to active listings.");
      } catch (error) {
        notify(error.message || "The product status could not be changed.");
      }
      return;
    }
    if (action === "resolve" && row?.closest("#view-user-reports")) {
      const isOpen = ["pending", "in_progress"].includes(row.dataset.reportStatus);
      const status = isOpen ? "resolved" : "pending";
      try {
        await adminJson(`/api/admin/support-reports/${encodeURIComponent(row.dataset.reportId)}`, "PATCH", { status });
        await Promise.all([loadReports(), loadOverview()]);
        notify(status === "resolved" ? "Report marked resolved." : "Report reopened.");
      } catch (error) {
        notify(error.message || "The report status could not be changed.");
      }
      return;
    }
    /*
    if (action === "validate") {
      document.querySelector("#dataset-status").textContent = "Passed";
      document.querySelector("#dataset-note").textContent = "File check complete. Required information and file structure passed in this demo.";
      const selectedDataset = document.querySelector(".dataset-item.is-selected");
      if (selectedDataset) {
        const dataset = datasets[selectedDataset.dataset.dataset];
        dataset.status = "Passed";
        dataset.note = document.querySelector("#dataset-note").textContent;
        dataset.progress = 100;
        document.querySelector(".dataset-detail .progress-track span").style.width = "100%";
        selectedDataset.querySelector(".pill").textContent = "Validated";
        selectedDataset.querySelector(".pill").className = "pill pill-good";
      }
      notify("File check completed in this demo.");
      return;
    }
    */
    if (action === "edit") {
      if (row) {
        if (productDetailsDialog.open) productDetailsDialog.close();
        openProductForm(row);
      }
      return;
    }
    if (action === "add-category") {
      openProductCategoryForm();
      return;
    }
    if (action === "add-product") {
      openProductForm(null);
      return;
    }
    /*
    if (action === "add-dataset") {
      const name = window.prompt("Dataset name:");
      if (name === null || !name.trim()) return;
      const records = window.prompt("Number of records:", "0");
      if (records === null || !/^\d+$/.test(records.trim())) {
        if (records !== null) notify("Enter a valid record count.");
        return;
      }
      const format = window.prompt("Dataset format:", "CSV");
      if (format === null || !format.trim()) return;
      const datasetId = `dataset-${Date.now()}`;
      datasets[datasetId] = {
        name: name.trim(),
        records: Number(records).toLocaleString(),
        format: format.trim(),
        status: "Pending",
        note: "This collection has not been checked yet. Select Check files to review its structure.",
        purpose: "A new collection of examples added for review.",
        contents: `The dataset contains ${Number(records).toLocaleString()} examples in ${format.trim()} format.`,
        progress: 0
      };
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dataset-item";
      item.dataset.dataset = datasetId;
      item.innerHTML = '<span class="dataset-symbol"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3v6h6" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></span><span><strong></strong><small></small></span><span class="pill pill-warn">Needs validation</span>';
      item.querySelector("strong").textContent = name.trim();
      item.querySelector("small").textContent = `${Number(records).toLocaleString()} records · Added just now`;
      item.classList.add("dataset-item-entering");
      item.addEventListener("animationend", () => item.classList.remove("dataset-item-entering"), { once: true });
      item.addEventListener("click", () => selectDataset(item));
      document.querySelector(".dataset-list").append(item);
      selectDataset(item);
      notify("Dataset added to this demo list.");
      return;
    }
    */
    /*
    if (action === "manage-dataset") {
      const selectedDataset = document.querySelector(".dataset-item.is-selected");
      const dataset = selectedDataset && datasets[selectedDataset.dataset.dataset];
      document.querySelector("#dialog-title").textContent = "How dataset management works";
      document.querySelector("#dialog-copy").textContent = dataset
        ? `${dataset.name} contains ${dataset.records} examples in ${dataset.format} format. ${dataset.purpose} Select Check files to confirm that the collection has the expected information. In this demo, validation only updates the status shown here; it does not edit files or train the AI.`
        : "Select a dataset to learn how it is used and checked.";
      dialog.showModal();
      return;
    }
    */
    if (action === "export") {
      const activeView = document.querySelector(".view.is-active");
      const table = activeView.querySelector("table");
      if (!table) {
        notify("No tabular data is available to export in this view.");
        return;
      }
      const rows = activeView.id === "view-logs"
        ? [table.tHead.rows[0], ...logRecords.map((record) => createLogRow(record))]
        : [...table.rows];
      const csv = rows.map((tr) => [...tr.cells].map((cell) => `"${cell.innerText.replace(/"/g, '""').replace(/\s+/g, " ").trim()}"`).join(",")).join("\r\n");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      link.download = `${document.querySelector(".view.is-active").dataset.title.toLowerCase().replace(/\s+/g, "-")}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
      notify("CSV export downloaded.");
      return;
    }
    if (action === "logout") {
      window.skinwiseSession.logout();
    }
  });

  document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => closeAnimatedDialog(dialog)));
  const initialView = location.hash.slice(1);
  const hasInitialView = document.getElementById(`view-${initialView}`)
    || [...document.querySelectorAll("[data-dashboard-view]")].some((item) => item.dataset.dashboardView === initialView);
  if (initialView && hasInitialView) openView(initialView);
  else animateCounters(document.querySelector(".view.is-active"));
  setupReviewReportQueue();
  loadAdminData();
  loadProductReviews();
})();