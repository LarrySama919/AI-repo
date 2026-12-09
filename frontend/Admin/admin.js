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
  const toastTitle = document.querySelector("#toast-title");
  const toastMessage = document.querySelector("#toast-message");
  const toastCloseButton = document.querySelector("#toast-close");
  const dialog = document.querySelector("#detail-dialog");
  const scanDetailDialog = document.querySelector("#scan-detail-dialog");
  // The AI analysis pages are commented out in dashboard.html; skip their setup and data loads while hidden.
  const aiAnalysisEnabled = Boolean(document.querySelector("#view-ai-overview"));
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
  const reviewPageSize = 10;
  let scanPage = 1;
  const scanPageSize = 10;
  let scanSearchQuery = "";
  let scanHistoryRecords = [];
  let scanDetailRequest = 0;
  let logRecords = [];
  let logPage = 1;
  let logSearchQuery = "";
  let logDateFrom = "";
  let logDateTo = "";
  let logActivityFilter = "all";
  let savedScanRecords = null;
  let savedIssueRecords = null;
  let savedReportRecords = null;
  let aiDemoRecords = null;
  let demoSupportReport = null;
  let demoProductReviews = null;
  let overviewResponseData = null;
  let selectedAIResolution = null;
  let aiResolutionDraft = null;
  let aiResolutionSaved = false;
  const closedIssueStatuses = new Set(["reviewed", "resolved"]);
  const primaryLogCategoryActions = new Set([
    "product_created",
    "product_updated",
    "product_deleted",
    "product_archived",
    "user_updated",
    "user_suspended",
    "user_reactivated",
    "product_review_hidden",
    "product_review_restored",
    "review_report_status_changed",
    "support_report_status_changed",
  ]);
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
  const analysisTypeLabels = {
    facial: "Facial skin",
    lesion: "Skin mark",
    hair: "Hair & scalp",
    nail: "Nail",
    skincare: "Facial skin",
    condition: "Skin mark",
  };
  function createAIDemoRecords() {
    const now = Date.now();
    const successStartedAt = new Date(now - 10 * 60 * 1000);
    const successCompletedAt = new Date(successStartedAt.getTime() + 4200);

    return {
      scans: [
        {
          analysis_id: "SUCCESS-001",
          user_name: "Demo User",
          analysis_type: "facial",
          created_at: successStartedAt.toISOString(),
          completed_at: successCompletedAt.toISOString(),
          status: "completed",
          demo: true,
        },
      ],
      issues: [
        {
          issue_type: "analysis",
          target_id: "SUCCESS-001",
          analysis_id: "SUCCESS-001",
          issue: "Demo follow-up — test resolution controls (not a real issue)",
          details: "Synthetic browser-only example linked to a successful scan. It does not indicate a real failure.",
          detected_at: successCompletedAt.toISOString(),
          severity: "Low",
          review_status: "open",
          review_note: "",
          user_name: "Demo User",
          demo: true,
        },
      ],
    };
  }

  function createDemoSupportReport() {
    return {
      report_id: "001",
      reporter_name: "Demo User",
      category: "Account access",
      subject: "Browser-only demo report",
      description: "Synthetic example for testing the Admin report review controls. This was not submitted by a real user and is not saved to the database.",
      status: "pending",
      created_at: new Date().toISOString(),
      demo: true,
    };
  }

  function createDemoProductReviews() {
    const now = Date.now();
    return [
      {
        review_id: "demo-review-001",
        reviewer_name: "Avery Morgan",
        product_name: "Hydra Barrier Cream",
        created_at: new Date(now).toISOString(),
        rating: 5,
        status: "public",
        review_text: "The texture feels lightweight, absorbs quickly, and leaves my skin comfortable.",
        demo: true,
      },
      {
        review_id: "demo-review-002",
        reviewer_name: "Sofia Patel",
        product_name: "Mineral SPF 50",
        created_at: new Date(now - 86400000).toISOString(),
        rating: 4,
        status: "public",
        review_text: "Easy to apply and comfortable to wear through the day. I would like a slightly smaller bottle for travel.",
        demo: true,
      },
      {
        review_id: "demo-review-003",
        reviewer_name: "Jordan Kim",
        product_name: "Gentle Gel Cleanser",
        created_at: new Date(now - 2 * 86400000).toISOString(),
        rating: 4,
        status: "public",
        review_text: "It rinses clean without leaving my skin feeling tight. The simple scent is a plus.",
        demo: true,
      },
    ];
  }

  function renderAIReviewQueue(issues, emptyLabel = "No analysis issues found.") {
    renderTable("#view-detection-errors tbody", issues, createIssueRow, emptyLabel);
    updateAIReviewCount();
  }

  const demoProducts = [
    {
      product_id: "demo-hydra",
      product_name: "Hydra Barrier Cream",
      description: "Ceramide-rich cream for dry, compromised barriers.",
      category: "Moisturizer",
      review_count: 1284,
      rating: 4.8,
      demo_emoji: "🧴",
    },
    {
      product_id: "demo-spf",
      product_name: "Mineral SPF 50",
      description: "Lightweight daily sunscreen, no white cast.",
      category: "Sunscreen",
      review_count: 2041,
      rating: 4.9,
      demo_emoji: "☀️",
    },
    {
      product_id: "demo-cleanser",
      product_name: "Gentle Gel Cleanser",
      description: "pH-balanced cleanser for sensitive skin.",
      category: "Cleanser",
      review_count: 876,
      rating: 4.6,
      demo_emoji: "🫧",
    },
    {
      product_id: "demo-calm",
      product_name: "Calm Soothing Gel",
      description: "Centella gel for irritated or rash-prone areas.",
      category: "Treatment",
      review_count: 654,
      rating: 4.7,
      demo_emoji: "🌿",
    },
  ].map((product) => ({ ...product, is_demo: true, is_active: true }));
  let currentAdminUserId = Number(signedInUser.user_id || signedInUser.id || 0);
  const productCategoryStorageKey = `skinwise.admin.productCategories.${currentAdminUserId || "default"}`;
  const productAreas = [
    { id: "facial_skin", label: "Facial skin", description: "Cleanser, exfoliant, toner, and sun care." },
    { id: "skin_mark", label: "Skin mark", description: "Product types for spots and dark marks." },
    { id: "hair_scalp", label: "Hair & scalp", description: "Shampoo and scalp-specific product types." },
    { id: "nail", label: "Nail", description: "Nail and cuticle product types." },
  ];
  const productAreaCategoryNames = {
    facial_skin: [
      "cleanser", "cleansers", "exfoliant", "eye care", "face wash & cleansers",
      "moisturizer", "serum", "spf", "sun care", "sun cream", "suncream", "sunscreen",
      "toner", "treatment",
    ],
    skin_mark: [
      "dark spot care", "dark spot treatment", "hyperpigmentation care",
      "hyperpigmentation treatment", "skin mark care", "skin mark treatment",
      "skin marks", "spot care", "spot treatment",
    ],
    hair_scalp: [
      "conditioner", "hair care", "hair conditioner", "hair exfoliant", "hair serum",
      "hair treatment", "scalp care", "scalp exfoliant", "shampoo",
    ],
    nail: [
      "cuticle care", "cuticle exfoliant", "nail care", "nail exfoliant", "nail treatment",
    ],
  };
  let selectedProductArea = null;
  let selectedProductCategory = null;
  let productCategoryItems = [];
  let productCatalogItems = [];
  const cardPages = { users: 1, products: 1 };
  const cardPagination = {
    users: {
      grid: "#user-management-grid",
      controls: "#user-management-pagination",
      card: ".management-profile-card",
      pageSize: 8,
      itemLabel: "accounts",
      emptyLabel: "No accounts match your search or filter.",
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
      banned: "Banned",
      pending: "Pending",
      processing: "Processing",
      completed: "Complete",
      failed: "Failed",
      submitted: "Submitted",
      quality_rejected: "Quality rejected",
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
    if (["suspended", "banned", "failed", "pending", "processing", "in_progress", "open", "escalated"].includes(status)) return "warn";
    return "soft";
  }

  function logDetailsObject(details) {
    if (typeof details === "string") {
      try {
        details = JSON.parse(details);
      } catch {
        return null;
      }
    }
    return details && typeof details === "object" && !Array.isArray(details) ? details : null;
  }

  function logActionLabel(log) {
    if (log.source === "login") {
      return log.result === "success" ? "Successful sign-in" : "Sign-in failed";
    }
    if (log.action === "product_updated") {
      const details = logDetailsObject(log.details);
      if (details?.is_active === false) return "Archived a product";
      if (details?.is_active === true) return "Restored a product";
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
      doctor_created: "Added a dermatologist listing",
      doctor_updated: "Updated a dermatologist listing",
      doctor_deleted: "Removed a dermatologist listing",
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
      description: "Description",
      email: "Email",
      full_name: "Name",
      image_path: "Product image",
      ingredients: "Ingredients",
      is_active: "Product availability",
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

    row.dataset.details = `${user.full_name} · ${user.email} · ${numberFormat.format(user.scan_count)} scans · Joined ${formatDate(user.created_at)}`;
    addTextCell(row, user.full_name, { strong: true, secondary: user.email });
    addTextCell(row, formatDate(user.created_at));
    addTextCell(row, numberFormat.format(user.scan_count));
    addTextCell(row, "User");
    const status = document.createElement("td");
    addPill(status, statusLabel(user.account_status), statusTone(user.account_status));
    row.append(status);
    const actions = document.createElement("td");
    if (user.role !== "admin" && user.user_id !== currentAdminUserId) {
      userStatusActions(user.account_status).forEach(([label, action]) => addAction(actions, label, action));
    }
    row.append(actions);
    return row;
  }

  // Active: Suspend + Ban. Suspended: Reactivate + Ban. Banned: Unban.
  function userStatusActions(status) {
    if (status === "banned") return [["Unban", "reactivate"]];
    if (status === "suspended") return [["Reactivate", "reactivate"], ["Ban", "ban"]];
    return [["Suspend", "suspend"], ["Ban", "ban"]];
  }

  function findUserRow(userId) {
    return [...document.querySelectorAll("#view-users tbody tr")]
      .find((row) => row.dataset.userId === String(userId)) || null;
  }

  function createManagementCard(row) {
    const identity = row.cells[0];
    const name = identity.querySelector("strong")?.textContent || "Unknown account";
    const email = identity.querySelector("small")?.textContent || "";
    const status = statusLabel(row.dataset.status);
    const card = document.createElement("article");
    card.className = "management-profile-card";
    card.dataset.userId = row.dataset.userId;
    card.dataset.filtered = String(row.hidden);
    card.setAttribute("role", "listitem");

    const header = document.createElement("div");
    header.className = "management-profile-header";
    const statusBadge = document.createElement("span");
    statusBadge.className = `management-profile-status ${row.dataset.status === "active" ? "is-active"
      : row.dataset.status === "banned" ? "is-banned" : "is-suspended"}`;
    statusBadge.textContent = status;
    header.append(statusBadge);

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
    addMetric("Scans", row.cells[2].textContent);

    const actions = document.createElement("div");
    actions.className = "management-profile-actions";
    const addCardAction = (label, action, className) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `management-profile-action ${className}`;
      if (action === "suspend") button.classList.add("btn-flow");
      if (action === "ban") button.classList.add("btn-flow", "btn-flow-danger", "is-ban");
      button.dataset.action = action;
      button.dataset.userId = row.dataset.userId;
      button.dataset.user = name;
      button.dataset.details = row.dataset.details;
      button.textContent = label;
      actions.append(button);
    };
    if (row.dataset.userId !== String(currentAdminUserId)) {
      userStatusActions(row.dataset.status).forEach(([label, action]) => {
        addCardAction(label, action, "is-secondary");
      });
    }
    card.append(header, avatar, identityBlock, metrics, actions);
    return card;
  }

  function getVisiblePageNumbers(currentPage, pageCount) {
    if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
    if (currentPage <= 4) return [1, 2, 3, 4, 5, "ellipsis", pageCount];
    if (currentPage >= pageCount - 3) {
      return [1, "ellipsis", ...Array.from({ length: 5 }, (_, index) => pageCount - 4 + index)];
    }
    return [1, "ellipsis", currentPage - 1, currentPage, currentPage + 1, "ellipsis", pageCount];
  }

  function renderCardPagination(key) {
    const config = cardPagination[key];
    const grid = document.querySelector(config.grid);
    const controls = document.querySelector(config.controls);
    const cards = [...grid.querySelectorAll(config.card)];
    controls.replaceChildren();
    if (!cards.length) {
      controls.hidden = true;
      return;
    }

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
    if (!matchingCards.length) {
      cards.forEach((card) => {
        card.hidden = true;
      });
      controls.hidden = true;
      return;
    }
    controls.hidden = false;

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
    previous.className = "card-page-button admin-pagination-step";
    previous.dataset.cardPage = key;
    previous.dataset.page = String(Math.max(1, cardPages[key] - 1));
    previous.textContent = "‹ Previous";
    previous.disabled = cardPages[key] <= 1;
    previous.setAttribute("aria-label", "Previous page");

    const summary = document.createElement("span");
    summary.className = "card-pagination-summary admin-pagination-summary";
    summary.setAttribute("aria-live", "polite");
    const rangeStart = matchingCards.length ? firstItem + 1 : 0;
    const rangeEnd = Math.min(lastItem, matchingCards.length);
    const itemLabel = key === "products" && selectedProductCategory === null
      ? "categories"
      : config.itemLabel;
    summary.textContent = `${rangeStart}–${rangeEnd} of ${matchingCards.length} ${itemLabel} · Page ${cardPages[key]} of ${pageCount}`;

    const pageControls = document.createElement("div");
    pageControls.className = "card-pagination-controls admin-pagination-controls";
    pageControls.append(previous);
    const pageButtons = document.createElement("div");
    pageButtons.className = "card-page-buttons admin-pagination-pages";
    pageButtons.setAttribute("role", "group");
    pageButtons.setAttribute("aria-label", "Choose page");
    getVisiblePageNumbers(cardPages[key], pageCount).forEach((page) => {
      if (page === "ellipsis") {
        const ellipsis = document.createElement("span");
        ellipsis.className = "admin-pagination-ellipsis";
        ellipsis.textContent = "…";
        ellipsis.setAttribute("aria-hidden", "true");
        pageButtons.append(ellipsis);
        return;
      }
      const pageButton = document.createElement("button");
      pageButton.type = "button";
      pageButton.className = "card-page-button admin-pagination-number";
      pageButton.dataset.cardPage = key;
      pageButton.dataset.page = String(page);
      pageButton.textContent = String(page);
      pageButton.setAttribute("aria-label", `Page ${page}`);
      if (page === cardPages[key]) pageButton.setAttribute("aria-current", "page");
      pageButtons.append(pageButton);
    });
    pageControls.append(pageButtons);

    const next = document.createElement("button");
    next.type = "button";
    next.className = "card-page-button admin-pagination-step";
    next.dataset.cardPage = key;
    next.dataset.page = String(Math.min(pageCount, cardPages[key] + 1));
    next.textContent = "Next ›";
    next.disabled = cardPages[key] >= pageCount;
    next.setAttribute("aria-label", "Next page");
    pageControls.append(next);
    controls.append(summary, pageControls);
  }

  function renderManagementCards(gridSelector, bodySelector, viewSelector, error) {
    const grid = document.querySelector(gridSelector);
    grid.replaceChildren();
    const rows = [...document.querySelectorAll(`${bodySelector} > tr[data-user-id]`)];
    if (error || !rows.length) {
      const empty = document.createElement("div");
      empty.className = "management-card-empty";
      empty.textContent = error || "No user accounts found.";
      grid.append(empty);
      renderCardPagination("users");
      return;
    }
    rows.forEach((row) => grid.append(createManagementCard(row)));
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
    renderCardPagination("users");
  }

  function applyManagementFilters(viewSelector) {
    const view = document.querySelector(viewSelector);
    const filter = view.querySelector(".table-filter")?.value.toLowerCase() || "all";
    const query = document.querySelector("#global-search")?.value.trim().toLowerCase() || "";
    view.querySelectorAll("tbody tr[data-user-id]").forEach((row) => {
      const matchesFilter = filter === "all"
        || row.dataset.status === filter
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
    content.append(title, categoryLabel);
    card.append(imagePanel, content);
    return card;
  }

  function getProductCategoryLabel(row) {
    return row.dataset.category.trim() || "Uncategorized";
  }

  function getProductCategoryKey(category) {
    return String(category || "").trim().toLocaleLowerCase();
  }

  function getProductCategoriesForArea(areaId) {
    const mappedCategories = new Set(
      (productAreaCategoryNames[areaId] || []).map(getProductCategoryKey),
    );
    const categories = new Map();
    productCategoryItems.forEach((item) => {
      const category = String(item.category_name || "").trim();
      const key = getProductCategoryKey(category);
      if (category && mappedCategories.has(key) && !categories.has(key)) {
        categories.set(key, category);
      }
    });
    productCatalogItems.forEach((product) => {
      const category = String(product.category || "").trim();
      const key = getProductCategoryKey(category);
      if (category && mappedCategories.has(key) && !categories.has(key)) {
        categories.set(key, category);
      }
    });
    return [...categories.values()].sort((left, right) =>
      left.localeCompare(right, undefined, { sensitivity: "base" }));
  }

  function getAllProductCategories() {
    const categories = new Map();
    productCategoryItems.forEach((item) => {
      const category = String(item.category_name || "").trim();
      const key = getProductCategoryKey(category);
      if (category && !categories.has(key)) categories.set(key, category);
    });
    productCatalogItems.forEach((product) => {
      const category = String(product.category || "").trim();
      const key = getProductCategoryKey(category);
      if (category && !categories.has(key)) categories.set(key, category);
    });
    return [...categories.values()].sort((left, right) =>
      left.localeCompare(right, undefined, { sensitivity: "base" }));
  }

  function getProductAreaForCategory(category) {
    const categoryKey = getProductCategoryKey(category);
    return productAreas.find((area) =>
      (productAreaCategoryNames[area.id] || [])
        .some((mappedCategory) => getProductCategoryKey(mappedCategory) === categoryKey)) || null;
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
    const categoryRecord = productCategoryItems.find((item) =>
      getProductCategoryKey(item.category_name) === getProductCategoryKey(category));
    const card = document.createElement("article");
    card.className = "product-category-card";
    card.dataset.category = category;
    card.dataset.categoryKey = getProductCategoryKey(category);
    card.dataset.categoryId = categoryRecord?.category_id ? String(categoryRecord.category_id) : "";
    card.dataset.filtered = "false";
    card.setAttribute("aria-label", `${category}, ${products.length} products.`);

    const eyebrow = document.createElement("span");
    eyebrow.className = "product-category-card-eyebrow";
    eyebrow.textContent = "Category";
    const name = document.createElement("span");
    name.className = "product-category-card-name";
    name.textContent = category;
    const count = document.createElement("span");
    count.className = "product-category-card-count";
    count.textContent = `${products.length} ${products.length === 1 ? "product" : "products"}`;
    const link = document.createElement("button");
    link.type = "button";
    link.className = "product-category-card-link btn-ghost";
    link.dataset.action = "open-product-category";
    link.dataset.category = category;
    link.textContent = "View products";
    const actions = document.createElement("div");
    actions.className = "product-category-card-actions";
    if (categoryRecord?.category_id) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "product-category-delete btn-ghost danger-text";
      remove.dataset.action = "delete-product-category";
      remove.dataset.categoryId = String(categoryRecord.category_id);
      remove.dataset.categoryName = category;
      remove.setAttribute("aria-label", "Delete category");
      remove.title = "Delete category";
      remove.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-trash"></use></svg>';
      actions.append(remove);
    }
    actions.append(link);
    card.append(eyebrow, name, count, actions);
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
    const grid = document.querySelector("#product-card-grid");

    catalogAction.hidden = false;
    catalogAction.dataset.action = inCategory ? "add-product" : "add-category";
    catalogActionLabel.textContent = inCategory ? "Add product" : "Add category";
    heading.textContent = inCategory
      ? selectedProductCategory
      : "Product categories";
    copy.textContent = inCategory
      ? `Products in the ${selectedProductCategory} category.`
      : "Choose a product category to view and manage its products.";
    backButton.hidden = !inCategory;
    backButton.textContent = "← Back to categories";
    lede.textContent = inCategory
      ? `Browse and manage ${selectedProductCategory} products.`
      : "Choose a product category before adding or managing a product.";
    grid.classList.remove("is-product-area-overview");
    grid.setAttribute(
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
      const categories = getAllProductCategories();
      if (!categories.length) {
        const state = document.createElement("div");
        state.className = "product-card-empty";
        const message = document.createElement("p");
        message.textContent = "No product categories yet.";
        state.append(message);
        grid.append(state);
        renderCardPagination("products");
        return;
      }
      categories.forEach((category) => {
        const categoryRows = rows.filter((row) =>
          getProductCategoryKey(getProductCategoryLabel(row)) === getProductCategoryKey(category));
        grid.append(createProductCategoryCard(category, categoryRows));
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

  function isQualityRejected(scan) {
    return scan.quality_rejected === true
      || scan.quality_rejected === 1
      || scan.quality_rejected === "1"
      || scan.quality_passed === false
      || scan.quality_passed === 0
      || scan.quality_passed === "0";
  }

  function mergeScanRecords(databaseRecords) {
    const records = new Map();
    databaseRecords.forEach((scan) => records.set(String(scan.analysis_id), scan));
    aiDemoRecords.scans.forEach((scan) => {
      const key = String(scan.analysis_id);
      if (!records.has(key)) records.set(key, scan);
    });
    return [...records.values()].sort((first, second) =>
      Date.parse(second.created_at || "") - Date.parse(first.created_at || ""));
  }

  function scanStatusKey(scan) {
    if (isQualityRejected(scan)) return "quality_rejected";
    if (scan.status === "in_progress") return "processing";
    return scan.status || "unknown";
  }

  function configureScanFilters(records) {
    const typeFilter = document.querySelector("#scan-type-filter");
    const statusFilter = document.querySelector("#scan-status-filter");
    if (!typeFilter || !statusFilter) return;
    const selectedType = typeFilter.value;
    const selectedStatus = statusFilter.value;
    typeFilter.replaceChildren(new Option("All types", "all"));
    [...new Set(records.map((scan) => scan.analysis_type).filter(Boolean))]
      .sort()
      .forEach((type) => typeFilter.add(new Option(analysisTypeLabels[type] || type, type)));

    const statuses = [
      ["all", "All scans"],
      ["completed", "Completed"],
      ["processing", "Processing"],
      ["pending", "Pending"],
    ];
    if (records.some((scan) => scan.status === "failed" && !isQualityRejected(scan))) {
      statuses.push(["failed", "Failed"]);
    }
    if (records.some(isQualityRejected)) {
      statuses.push(["quality_rejected", "Image quality rejected"]);
    }
    statusFilter.replaceChildren(...statuses.map(([value, label]) => new Option(label, value)));
    if ([...typeFilter.options].some((option) => option.value === selectedType)) {
      typeFilter.value = selectedType;
    }
    if ([...statusFilter.options].some((option) => option.value === selectedStatus)) {
      statusFilter.value = selectedStatus;
    }
  }

  function getFilteredScanHistoryRecords() {
    const scanSearch = document.querySelector("#scan-history-search");
    const search = (scanSearch ? scanSearch.value : scanSearchQuery).trim().toLowerCase();
    const type = document.querySelector("#scan-type-filter")?.value || "all";
    const status = document.querySelector("#scan-status-filter")?.value || "all";
    const from = document.querySelector("#scan-date-from")?.value || "";
    const to = document.querySelector("#scan-date-to")?.value || "";
    if (from && to && from > to) return [];
    return scanHistoryRecords.filter((scan) => {
      if (type !== "all" && scan.analysis_type !== type) return false;
      if (status !== "all" && scanStatusKey(scan) !== status) return false;
      const date = String(scan.created_at || "").slice(0, 10);
      if (from && (!date || date < from)) return false;
      if (to && (!date || date > to)) return false;
      if (search) {
        const searchable = `${scan.analysis_id} ${scan.user_name || ""} ${scan.user_id || ""}`.toLowerCase();
        if (!searchable.includes(search)) return false;
      }
      return true;
    });
  }

  function renderScanPagination(total) {
    const pagination = document.querySelector("#scan-pagination");
    const summary = document.querySelector("#scan-pagination-summary");
    const pageButtons = document.querySelector("#scan-page-buttons");
    if (!pagination || !summary || !pageButtons) return;
    const pageCount = Math.max(1, Math.ceil(total / scanPageSize));
    scanPage = Math.min(Math.max(1, scanPage), pageCount);
    const start = total ? (scanPage - 1) * scanPageSize + 1 : 0;
    const end = Math.min(scanPage * scanPageSize, total);
    summary.textContent = total ? `Showing ${start}–${end} of ${numberFormat.format(total)}` : "No matching records";
    pagination.hidden = total <= scanPageSize;
    pagination.querySelector('[data-scan-page="prev"]').disabled = scanPage <= 1;
    pagination.querySelector('[data-scan-page="next"]').disabled = scanPage >= pageCount;
    pageButtons.replaceChildren();
    getVisiblePageNumbers(scanPage, pageCount).forEach((page) => {
      if (page === "ellipsis") {
        const ellipsis = document.createElement("span");
        ellipsis.className = "log-page-ellipsis";
        ellipsis.textContent = "…";
        pageButtons.append(ellipsis);
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "log-page-button";
      button.dataset.scanPage = String(page);
      button.textContent = String(page);
      button.setAttribute("aria-label", `Page ${page}`);
      button.setAttribute("aria-current", page === scanPage ? "page" : "false");
      pageButtons.append(button);
    });
  }

  function renderScanHistory() {
    configureScanFilters(scanHistoryRecords);
    const from = document.querySelector("#scan-date-from")?.value || "";
    const to = document.querySelector("#scan-date-to")?.value || "";
    const filterError = document.querySelector("#scan-filter-error");
    const count = document.querySelector("#scan-history-count");

    if (from && to && from > to) {
      if (filterError) {
        filterError.textContent = "The start date must be on or before the end date.";
        filterError.hidden = false;
      }
      if (count) count.textContent = "Date range needs attention";
      renderTable("#view-scan-records tbody", [], createScanRow, "", "The start date must be on or before the end date.");
      renderScanPagination(0);
      return;
    }
    if (filterError) {
      filterError.hidden = true;
      filterError.textContent = "";
    }

    const filtered = getFilteredScanHistoryRecords();
    scanPage = Math.min(scanPage, Math.max(1, Math.ceil(filtered.length / scanPageSize)));
    const start = (scanPage - 1) * scanPageSize;
    renderTable(
      "#view-scan-records tbody",
      document.querySelector("#scan-pagination")
        ? filtered.slice(start, start + scanPageSize)
        : filtered,
      createScanRow,
      "No scan records found.",
    );
    if (count) {
      count.textContent = `${numberFormat.format(filtered.length)} ${filtered.length === 1 ? "record" : "records"}`;
    }
    renderScanPagination(filtered.length);
  }

  function createScanRow(scan) {
    const row = document.createElement("tr");
    row.dataset.status = scanStatusKey(scan);
    row.dataset.analysisId = scan.analysis_id;
    row.dataset.demo = String(Boolean(scan.demo));
    const scanName = `SC-${scan.analysis_id}`;
    const analysisType = analysisTypeLabels[scan.analysis_type] || scan.analysis_type;
    const processingMs = scan.completed_at && scan.created_at
      ? Date.parse(scan.completed_at) - Date.parse(scan.created_at)
      : NaN;
    const processingTime = Number.isFinite(processingMs) && processingMs >= 0
      ? `${(processingMs / 1000).toFixed(1)}s`
      : scan.status === "processing" || scan.status === "pending" ? "In progress" : "—";
    addTextCell(row, scanName, { strong: true });
    addTextCell(row, scan.user_name);
    addTextCell(row, analysisType);
    const resultConfidence = Number(scan.result_confidence);
    addTextCell(row, scan.result_label || "—", {
      secondary: scan.result_label && Number.isFinite(resultConfidence)
        ? `${(resultConfidence * 100).toFixed(1)}% model score`
        : "",
    });
    addTextCell(row, formatDate(scan.created_at, true));
    addTextCell(row, processingTime);
    const status = document.createElement("td");
    const displayStatus = isQualityRejected(scan)
      ? "Image quality rejected"
      : scan.status === "completed" ? "Completed" : statusLabel(scan.status);
    addPill(status, displayStatus, isQualityRejected(scan) ? "warn" : statusTone(scan.status));
    row.append(status);
    const actions = document.createElement("td");
    addAction(actions, "View details", "scan-details", {
      analysisId: scan.analysis_id,
      demo: scan.demo ? "true" : "false",
    });
    row.append(actions);
    return row;
  }

  function createIssueRow(issue) {
    const row = document.createElement("tr");
    row.dataset.issueType = issue.issue_type;
    row.dataset.targetId = issue.target_id;
    row.dataset.status = issue.review_status;
    const issueId = `${issue.demo ? "DEMO-" : ""}ISS-${issue.issue_type === "analysis" ? "A" : "I"}-${issue.target_id}`;
    addTextCell(row, issueId, { strong: true });
    addTextCell(row, `${issue.demo ? "DEMO-" : ""}SC-${issue.analysis_id}`);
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
    const inspectionDetails = [
      `Issue: ${issue.issue}`,
      `Related scan: ${issue.demo ? "DEMO-" : ""}SC-${issue.analysis_id}`,
      `User: ${issue.user_name || "Unavailable"}`,
      `Detected: ${formatDate(issue.detected_at, true)}`,
      `Severity: ${issue.severity}`,
      `Current status: ${statusLabel(issue.review_status)}`,
      `Details: ${issue.details || "No additional technical details were provided."}`,
      issue.demo
        ? "This synthetic browser-only demo item is linked to a successful scan and does not indicate a real failure."
        : issue.issue_type === "image"
          ? "Suggested follow-up: if a new photo is needed, contact the user through your usual support channel and set Waiting for user. This dashboard does not send a message."
          : "Suggested follow-up: record the technical symptoms and set Escalated if engineering help is needed. This dashboard cannot retry the analysis.",
      issue.review_note ? `Latest admin note: ${issue.review_note}` : "",
      "This is operational monitoring, not a medical diagnosis.",
    ].join("\n");
    addAction(actions, "Inspect", "details", { user: issueId, details: inspectionDetails });
    addAction(actions, "Inspect related scan", "scan-details", {
      analysisId: issue.analysis_id,
      demo: issue.demo ? "true" : "false",
    });
    addAction(actions, "Start follow-up", "issue-follow-up", {
      issueType: issue.issue_type,
      targetId: issue.target_id,
      issueName: issueId,
      scanName: `${issue.demo ? "DEMO-" : ""}SC-${issue.analysis_id}`,
      status: issue.review_status,
      note: issue.review_note || "",
      issue: issue.issue,
      demo: issue.demo ? "true" : undefined,
    });
    row.append(actions);
    return row;
  }

  function createReportRow(report) {
    const row = document.createElement("tr");
    row.dataset.reportId = report.report_id;
    row.dataset.reportStatus = report.status;
    row.dataset.status = report.status;
    row.dataset.demo = String(report.demo === true);
    const publicId = `${report.demo ? "DEMO-" : ""}UR-${report.report_id}`;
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
      .map((value) => value === "admin" ? "Administrator" : value)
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

  function renderModelStatuses(models) {
    if (!Array.isArray(models)) throw new Error("The model availability response is invalid.");
    const list = document.querySelector("#ai-model-status-list");
    list.replaceChildren();
    models.forEach((model) => {
      const card = document.createElement("article");
      card.className = "ai-model-item";
      const heading = document.createElement("div");
      heading.className = "ai-model-heading";
      const name = document.createElement("strong");
      name.textContent = model.name;
      const state = document.createElement("span");
      addPill(
        state,
        model.status === "active" ? "Active" : "Unavailable",
        model.status === "active" ? "good" : "warn",
      );
      heading.append(name, state);
      const version = document.createElement("small");
      version.textContent = `Version: ${model.version || "Not recorded"}`;
      const updated = document.createElement("small");
      updated.textContent = model.file_updated_at
        ? `Artifact file updated: ${formatDate(model.file_updated_at, true)}`
        : "Artifact file date: Not available";
      card.append(heading, version, updated);
      list.append(card);
    });
    if (!models.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No AI models are configured.";
      list.append(empty);
    }
  }

  async function loadModelStatuses() {
    const list = document.querySelector("#ai-model-status-list");
    try {
      const response = await adminApi("/api/admin/ai-model-status");
      const data = await response.json();
      renderModelStatuses(data.models);
    } catch (error) {
      list.replaceChildren();
      const message = document.createElement("p");
      message.className = "form-error";
      message.setAttribute("role", "alert");
      message.textContent = error.message || "AI model availability could not be loaded.";
      list.append(message);
    }
  }

  function renderRecentAIActivities(activities) {
    if (!Array.isArray(activities)) throw new Error("The AI activity response is invalid.");
    const list = document.querySelector("#ai-recent-activities");
    list.replaceChildren();
    if (!activities.length) {
      const empty = document.createElement("li");
      empty.className = "muted";
      empty.textContent = "No recorded AI activities are available yet.";
      list.append(empty);
      return;
    }
    const activityLabels = {
      scan_submitted: "Scan submitted",
      analysis_completed: "Analysis completed",
      quality_rejected: "Image quality rejected",
      technical_issue: "Technical issue",
      issue_followup_updated: "Issue follow-up updated",
    };
    activities.forEach((activity) => {
      const item = document.createElement("li");
      const description = document.createElement("div");
      description.className = "ai-activity-description";
      const title = document.createElement("strong");
      title.textContent = activityLabels[activity.activity_type] || "AI activity";
      const meta = document.createElement("small");
      const scanLabel = activity.analysis_id ? `Scan SC-${activity.analysis_id}` : "Scan ID unavailable";
      meta.textContent = `${scanLabel} · ${formatDate(activity.occurred_at, true)}`;
      description.append(title, meta);
      const state = document.createElement("span");
      const label = activity.status === "completed"
        ? "Completed"
        : activity.status ? statusLabel(activity.status) : "Recorded";
      addPill(state, label, ["failed", "quality_rejected"].includes(activity.status) ? "warn" : "soft");
      item.append(description, state);
      if (activity.analysis_id) {
        const inspect = document.createElement("button");
        inspect.type = "button";
        inspect.className = "table-action";
        inspect.dataset.action = "scan-details";
        inspect.dataset.analysisId = activity.analysis_id;
        inspect.textContent = "Inspect scan";
        item.append(inspect);
      }
      list.append(item);
    });
  }

  async function loadRecentAIActivities() {
    const list = document.querySelector("#ai-recent-activities");
    try {
      const response = await adminApi("/api/admin/analysis-summary");
      const data = await response.json();
      renderRecentAIActivities(data.recent_activities);
    } catch (error) {
      list.replaceChildren();
      const message = document.createElement("li");
      message.className = "form-error";
      message.setAttribute("role", "alert");
      message.textContent = error.message || "Recent AI activities could not be loaded.";
      list.append(message);
    }
  }

  function appendScanDetailField(list, label, value) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value == null || value === "" ? "Not recorded" : String(value);
    list.append(term, description);
  }

  function renderScanDetails(detail) {
    const scan = detail.scan;
    const images = Array.isArray(detail.images) ? detail.images : [];
    const results = Array.isArray(detail.results) ? detail.results : [];
    const qualityRejected = images.some((image) =>
      image.quality_passed === false || image.quality_passed === 0 || image.quality_passed === "0");
    const processingMs = scan.completed_at && scan.created_at
      ? Date.parse(scan.completed_at) - Date.parse(scan.created_at)
      : NaN;
    const fields = document.createElement("dl");
    fields.className = "ai-scan-detail-list";
    [
      ["Scan ID", `SC-${scan.analysis_id}`],
      ["User", scan.user_name ? `${scan.user_name} (ID ${scan.user_id})` : `ID ${scan.user_id}`],
      ["Analysis type", analysisTypeLabels[scan.analysis_type] || scan.analysis_type],
      ["Submitted", formatDate(scan.created_at, true)],
      ["Status", qualityRejected ? "Image quality rejected" : statusLabel(scan.status)],
      ["Processing time", Number.isFinite(processingMs) && processingMs >= 0 ? `${(processingMs / 1000).toFixed(1)}s` : "Not recorded"],
      ["Model", scan.model_name],
    ].forEach(([label, value]) => appendScanDetailField(fields, label, value));
    const predictions = document.createElement("section");
    predictions.className = "ai-scan-predictions";
    const predictionHeading = document.createElement("h3");
    predictionHeading.textContent = "Result";
    predictions.append(predictionHeading);
    if (results.length) {
      const predictionList = document.createElement("ul");
      results.forEach((result) => {
        const item = document.createElement("li");
        const confidence = Number(result.confidence);
        const confidenceLabel = Number.isFinite(confidence)
          ? ` · ${(confidence * 100).toFixed(1)}% model score`
          : "";
        const uncertainLabel = result.is_uncertain === true || result.is_uncertain === 1
          ? " · below the model's confidence threshold"
          : "";
        item.textContent = `${result.prediction || "Prediction not recorded"}${confidenceLabel}${uncertainLabel}`;
        predictionList.append(item);
      });
      predictions.append(predictionList);
    } else {
      const none = document.createElement("p");
      none.className = "muted";
      none.textContent = "No prediction results are recorded for this scan.";
      predictions.append(none);
    }
    const guidanceSection = renderScanGuidance(detail.guidance);
    const imageSection = renderScanPhotoSection(scan);
    const qualityReasons = images.map((image) => image.quality_reason).filter(Boolean);
    appendScanDetailField(
      fields,
      "Image quality",
      qualityRejected ? `Rejected${qualityReasons.length ? ` — ${qualityReasons.join("; ")}` : ""}`
        : images.some((image) => image.quality_passed === true || image.quality_passed === 1 || image.quality_passed === "1")
          ? "Passed"
          : "Not recorded",
    );
    appendScanDetailField(fields, "Technical error code", scan.error_code);
    appendScanDetailField(fields, "Technical error", scan.error_message);
    const content = document.querySelector("#scan-detail-content");
    content.replaceChildren(fields, predictions, guidanceSection, imageSection);
  }

  function renderScanGuidance(guidance) {
    const section = document.createElement("section");
    section.className = "ai-scan-predictions";
    const heading = document.createElement("h3");
    heading.textContent = "What the user was shown";
    section.append(heading);
    if (!guidance || !guidance.saved_by_user) {
      const none = document.createElement("p");
      none.className = "muted";
      none.textContent = "The user did not open this result, so no guidance was saved.";
      section.append(none);
      return section;
    }
    const list = document.createElement("dl");
    list.className = "ai-scan-detail-list";
    const symptoms = guidance.symptoms || {};
    appendScanDetailField(list, "Professional review", guidance.professional_review ? "Recommended" : "Not flagged");
    appendScanDetailField(list, "Reported change", symptoms.change);
    appendScanDetailField(list, "Reported duration", String(symptoms.duration || "").replaceAll("_", " "));
    appendScanDetailField(list, guidance.guidance_title || "Guidance", guidance.guidance_note);
    section.append(list);
    const addList = (title, items) => {
      if (!items.length) return;
      const subheading = document.createElement("h3");
      subheading.textContent = title;
      const ul = document.createElement("ul");
      items.forEach((text) => {
        const li = document.createElement("li");
        li.textContent = text;
        ul.append(li);
      });
      section.append(subheading, ul);
    };
    addList("Skincare tips", (guidance.skincare_tips || []).map(String));
    addList("Recommended ingredients", (guidance.ingredients || [])
      .filter((item) => item && item.ingredient)
      .map((item) => (item.why ? `${item.ingredient} — ${item.why}` : String(item.ingredient))));
    return section;
  }

  function renderScanPhotoSection(scan) {
    const section = document.createElement("section");
    section.className = "ai-scan-image-section";
    const heading = document.createElement("h3");
    heading.textContent = "Scan photo";
    const note = document.createElement("p");
    note.className = "muted";
    section.append(heading, note);
    if (scan.photo_status === "private") {
      const locked = document.createElement("div");
      locked.className = "sr-photo-locked sr-photo-locked-lg";
      locked.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-lock"/></svg>';
      note.textContent = "This user keeps scan photos private, so the photo can't be viewed here.";
      section.append(locked);
      return section;
    }
    if (scan.photo_status !== "available" || scan.demo) {
      note.textContent = "No photo is stored for this scan.";
      return section;
    }
    note.textContent = "Loading photo… Opening it is recorded in the audit log.";
    (async () => {
      try {
        const response = await adminApi(
          `/api/admin/scan-records/${encodeURIComponent(scan.analysis_id)}/photo`,
          { headers: { Accept: "image/*" } },
        );
        const objectUrl = URL.createObjectURL(await response.blob());
        const image = document.createElement("img");
        image.alt = `Scan photo for SC-${scan.analysis_id}`;
        image.addEventListener("load", () => URL.revokeObjectURL(objectUrl), { once: true });
        image.src = objectUrl;
        note.textContent = "Viewing this photo is recorded in the audit log.";
        section.append(image);
      } catch (error) {
        note.textContent = error.message || "The scan photo could not be loaded.";
      }
    })();
    return section;
  }

  async function showScanDetails(scan) {
    if (!scanDetailDialog) {
      notify("Scan details are unavailable in this dashboard.");
      return;
    }
    const requestId = ++scanDetailRequest;
    const title = document.querySelector("#scan-detail-title");
    const content = document.querySelector("#scan-detail-content");
    const error = document.querySelector("#scan-detail-error");
    title.textContent = `Scan SC-${scan.analysis_id}`;
    error.hidden = true;
    error.textContent = "";
    content.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "muted";
    loading.textContent = "Loading scan details…";
    content.append(loading);
    if (!scanDetailDialog.open) scanDetailDialog.showModal();
    try {
      let detail;
      if (scan.demo) {
        detail = { scan, results: [], images: [] };
      } else {
        const response = await adminApi(`/api/admin/scan-records/${encodeURIComponent(scan.analysis_id)}`);
        detail = await response.json();
      }
      if (requestId !== scanDetailRequest) return;
      renderScanDetails(detail);
    } catch (requestError) {
      if (requestId !== scanDetailRequest) return;
      content.replaceChildren();
      error.textContent = requestError.message || "Scan details could not be loaded.";
      error.hidden = false;
    }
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
    const aiCompletion = attempted ? completion : "No data";
    setStats("overview", [
      numberFormat.format(users.total_users),
      numberFormat.format(users.active_users),
      numberFormat.format(products.active_products),
      numberFormat.format(scans.scans_this_month),
      completion,
    ], ["Registered users", "Active users", "Active products", "Scans this month", "Analysis completion"]);
    setStats("users", [
      numberFormat.format(users.total_users),
      numberFormat.format(users.active_users),
      numberFormat.format(users.suspended_users),
    ], ["Total users", "Active", "Suspended"]);
    setStats("ai-overview", [
      numberFormat.format(scans.scans_this_month),
      numberFormat.format(data.open_issues),
      scans.average_processing_seconds == null ? "No data" : `${Number(scans.average_processing_seconds).toFixed(1)}s`,
      aiCompletion,
    ], ["Saved scans this month", "Open issues", "Avg. processing time", "Completion rate"]);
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
    if (aiAnalysisEnabled) {
      document.querySelector("#view-ai-overview .date-stamp").firstChild.textContent = "ADMIN DATA SOURCE ";
      document.querySelector("#view-ai-overview .date-stamp b").textContent = "Connected";
      document.querySelector("#ai-review-count").textContent = String(data.open_issues);
    }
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
      // Page-shaped skeleton from admin-skeletons.js; the generic template is the fallback.
      const skeleton = window.skinwiseAdminSkeleton?.(view)
        || document.querySelector("#admin-page-skeleton-template").content.cloneNode(true);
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
      const aiDataStamp = document.querySelector("#view-ai-overview .date-stamp b");
      if (aiDataStamp) aiDataStamp.textContent = "Data unavailable";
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
      renderReviewProductFilter(data.products);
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
      renderReviewProductFilter([]);
      renderTable("#view-products tbody", [], createProductRow, "", error.message || "Products could not be loaded.");
      renderProductCards([], error.message || "Products could not be loaded.");
    } finally {
      finishLoading();
    }
  }

  function renderReviewProductFilter(products) {
    const filter = document.querySelector("#review-product-filter");
    const selectedProductId = filter.value;
    const availableProducts = Array.isArray(products) ? products : [];
    filter.replaceChildren();
    const allProducts = document.createElement("option");
    allProducts.value = "";
    allProducts.textContent = "All products";
    filter.append(allProducts);
    availableProducts.forEach((product) => {
      const option = document.createElement("option");
      option.value = String(product.product_id);
      option.textContent = product.product_name;
      filter.append(option);
    });
    if (availableProducts.some((product) => String(product.product_id) === selectedProductId)) {
      filter.value = selectedProductId;
    }
  }

  async function loadUsers() {
    return loadAdminView("/api/admin/users", (data) => {
      renderTable("#view-users tbody", data.users, createUserRow, "No user accounts found.");
      renderManagementCards("#user-management-grid", "#view-users tbody", "#view-users");
    }, "#view-users tbody", (error) => {
      renderManagementCards("#user-management-grid", "#view-users tbody", "#view-users", error);
    });
  }

  async function loadIssues() {
    return loadAdminView("/api/admin/issues", (data) => {
      savedIssueRecords = data.issues;
      renderAIReviewQueue([...aiDemoRecords.issues, ...savedIssueRecords]);
    }, "#view-detection-errors tbody", null, ["#view-ai-overview"]);
  }

  async function loadReports() {
    return loadAdminView("/api/admin/support-reports", (data) => {
      savedReportRecords = data.reports;
      renderTable(
        "#view-user-reports tbody",
        [demoSupportReport, ...savedReportRecords],
        createReportRow,
        "No support reports found.",
      );
    }, "#view-user-reports tbody");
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

  function logCalendarDate(log) {
    const date = new Date(log.created_at);
    if (Number.isNaN(date.getTime())) return "";
    return localDateKey(date);
  }

  function localDateKey(date) {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
  }

  function updateLogDateMaximum() {
    const today = localDateKey(new Date());
    document.querySelectorAll("#log-date-from, #log-date-to").forEach((input) => {
      input.max = today;
    });
    return today;
  }

  function matchesLogActivityFilter(log) {
    const action = String(log.action || "");
    switch (logActivityFilter) {
      case "sign-in":
        return log.source === "login";
      case "account":
        return ["user_updated", "user_suspended", "user_reactivated"].includes(action);
      case "product":
        return ["product_created", "product_updated", "product_deleted", "product_archived"].includes(action);
      case "moderation":
        return ["product_review_hidden", "product_review_restored",
          "review_report_status_changed", "support_report_status_changed"].includes(action);
      case "other":
        return log.source !== "login" && !primaryLogCategoryActions.has(action);
      default:
        return true;
    }
  }

  function filteredLogRecords() {
    const query = logSearchQuery.trim().toLowerCase();
    return logRecords.filter((log) => {
      const date = logCalendarDate(log);
      if ((logDateFrom && (!date || date < logDateFrom)) || (logDateTo && (!date || date > logDateTo))) {
        return false;
      }
      if (!matchesLogActivityFilter(log)) return false;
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
      logSearchQuery || logDateFrom || logDateTo || logActivityFilter !== "all"
        ? "No events match these filters."
        : "No sign-ins or staff activity have been recorded yet."
    );
    renderLogPagination(records.length);
  }

  function applyLogFilters() {
    const from = document.querySelector("#log-date-from").value;
    const to = document.querySelector("#log-date-to").value;
    const today = updateLogDateMaximum();
    if ((from && from > today) || (to && to > today)) {
      notify("Future dates can't be selected.", {
        centered: true,
        error: true,
        persistent: true,
        vibrate: true,
      });
      return;
    }
    if (from && to && from > to) {
      notify("The start date must be on or before the end date.", {
        centered: true,
        error: true,
        persistent: true,
        vibrate: true,
      });
      return;
    }
    logDateFrom = from;
    logDateTo = to;
    logActivityFilter = document.querySelector("#log-activity-filter").value;
    logPage = 1;
    renderLogs();
  }

  ["#log-date-from", "#log-date-to", "#log-activity-filter"].forEach((selector) => {
    document.querySelector(selector).addEventListener("change", applyLogFilters);
  });
  ["#log-date-from", "#log-date-to"].forEach((selector) => {
    document.querySelector(selector).addEventListener("focus", updateLogDateMaximum);
  });
  updateLogDateMaximum();
  document.querySelector("#log-clear-filters").addEventListener("click", () => {
    document.querySelector("#log-date-from").value = "";
    document.querySelector("#log-date-to").value = "";
    document.querySelector("#log-activity-filter").value = "all";
    const globalSearch = document.querySelector("#global-search");
    if (globalSearch) globalSearch.value = "";
    logSearchQuery = "";
    logDateFrom = "";
    logDateTo = "";
    logActivityFilter = "all";
    logPage = 1;
    renderLogs();
  });

  function renderLogPagination(total) {
    const pageCount = Math.max(1, Math.ceil(total / logPageSize));
    logPage = Math.min(Math.max(1, logPage), pageCount);
    const start = total ? (logPage - 1) * logPageSize + 1 : 0;
    const end = Math.min(logPage * logPageSize, total);
    document.querySelector("#log-page-summary").textContent =
      `${start}–${end} of ${total} events · Page ${logPage} of ${pageCount}`;
    document.querySelector("#log-prev-page").disabled = logPage <= 1;
    document.querySelector("#log-next-page").disabled = logPage >= pageCount || total === 0;

    const pageButtons = document.querySelector("#log-page-buttons");
    pageButtons.replaceChildren();
    getVisiblePageNumbers(logPage, pageCount).forEach((page) => {
      if (page === "ellipsis") {
        const ellipsis = document.createElement("span");
        ellipsis.className = "log-page-ellipsis admin-pagination-ellipsis";
        ellipsis.textContent = "…";
        ellipsis.setAttribute("aria-hidden", "true");
        pageButtons.append(ellipsis);
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "log-page-button admin-pagination-number";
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

  async function loadScanRecords() {
    return loadAdminView("/api/admin/scan-records", (data) => {
      savedScanRecords = data.scans;
      scanHistoryRecords = mergeScanRecords(savedScanRecords);
      scanPage = 1;
      renderScanHistory();
      if (savedIssueRecords !== null) {
        renderAIReviewQueue([...aiDemoRecords.issues, ...savedIssueRecords]);
      }
      if (overviewResponseData) renderOverview(overviewResponseData);
    }, "#view-scan-records tbody", (message) => {
      const count = document.querySelector("#scan-history-count");
      const filterError = document.querySelector("#scan-filter-error");
      if (count) count.textContent = "Unavailable";
      if (filterError) {
        filterError.textContent = message;
        filterError.hidden = false;
      }
    }, ["#view-ai-overview"]);
  }

  async function loadAdminData() {
    aiDemoRecords = createAIDemoRecords();
    demoSupportReport = createDemoSupportReport();
    document.querySelectorAll(".view tbody").forEach((body) => body.replaceChildren());
    document.querySelectorAll(".stat-num").forEach((number) => { number.textContent = "—"; });
    document.querySelectorAll(".chart-bars").forEach((chart) => chart.replaceChildren());
    if (aiAnalysisEnabled) {
      document.querySelector("#view-ai-overview .date-stamp").firstChild.textContent = "ADMIN DATA SOURCE ";
      document.querySelector("#view-ai-overview .date-stamp b").textContent = "Loading";
      document.querySelector("#view-ai-overview .lede").textContent =
        "Review recorded scan activity, check which models are loaded, and follow up on technical or image-quality issues.";
    }
    document.querySelector("#view-products .lede").textContent =
      "Manage product records stored in the database. Archiving keeps historical reviews intact.";
    document.querySelector("#view-user-reports .lede").textContent =
      "Review account, privacy, product, or other support reports submitted by users.";
    setUsageReportsDescription("Scan submissions from the database · last 7 days.");
    await Promise.all([
      loadOverview(),
      loadUsers(),
      loadProducts(),
      ...(aiAnalysisEnabled ? [loadScanRecords(), loadModelStatuses(), loadRecentAIActivities(), loadIssues()] : []),
      loadReports(),
      loadReviewReports(),
      loadLogs(),
      loadProfile(),
    ]);
  }

  document.querySelector("#refresh-scan-records")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await Promise.all([loadOverview(), loadScanRecords(), loadIssues()]);
    } finally {
      button.disabled = false;
    }
  });

  function dismissToast() {
    clearTimeout(toastTimer);
    toastTimer = null;
    toastEl.classList.remove("show", "is-centered", "is-error", "is-shaking", "is-persistent");
  }

  toastCloseButton.addEventListener("click", dismissToast);

  function notify(message, { centered = false, error = false, persistent = false, vibrate = false, title = "" } = {}) {
    toastTitle.textContent = title || (error ? "Action failed" : "");
    toastMessage.textContent = message;
    toastEl.classList.toggle("is-error", error);
    toastEl.classList.toggle("is-centered", centered);
    toastEl.classList.toggle("is-persistent", persistent);
    toastEl.classList.remove("is-shaking");
    if (vibrate) {
      void toastEl.offsetWidth;
      toastEl.classList.add("is-shaking");
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([70, 35, 70]);
      }
    }
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = persistent ? null : setTimeout(dismissToast, 2800);
  }

  function startAIResolution(button) {
    selectedAIResolution = {
      issueType: button.dataset.issueType,
      targetId: String(button.dataset.targetId || ""),
      issueName: button.dataset.issueName || "AI issue",
      scanName: button.dataset.scanName || "",
      issue: button.dataset.issue || "Review the issue details before choosing a follow-up.",
      status: button.dataset.status || "open",
      note: button.dataset.note || "",
      demo: button.dataset.demo === "true",
    };
    aiResolutionDraft = null;
    aiResolutionSaved = false;
    document.querySelector("#ai-resolution-issue-title").textContent = selectedAIResolution.issueName;
    document.querySelector("#ai-resolution-issue-context").textContent = [
      selectedAIResolution.issue,
      selectedAIResolution.scanName ? `Related scan: ${selectedAIResolution.scanName}` : "",
      selectedAIResolution.demo ? "Synthetic example only; not a real failure." : "",
    ].filter(Boolean).join(" · ");
    document.querySelector("#ai-resolution-status").value = selectedAIResolution.status;
    document.querySelector("#ai-resolution-note").value = selectedAIResolution.note;
    document.querySelector("#ai-resolution-error").hidden = true;
    document.querySelector("#ai-resolution-save-error").hidden = true;
    document.querySelector("#ai-resolution-saved").hidden = true;
    document.querySelector("#ai-resolution-save").disabled = false;
    document.querySelector("#ai-resolution-save").textContent = "Confirm and save follow-up";
    openView("analysis-results");
  }

  function renderAIResolutionConfirmation() {
    if (!selectedAIResolution || !aiResolutionDraft) return;
    document.querySelector("#ai-resolution-confirm-title").textContent = selectedAIResolution.issueName;
    document.querySelector("#ai-resolution-confirm-context").textContent = [
      selectedAIResolution.issue,
      selectedAIResolution.scanName ? `Related scan: ${selectedAIResolution.scanName}` : "",
    ].filter(Boolean).join(" · ");
    document.querySelector("#ai-resolution-confirm-status").textContent = statusLabel(aiResolutionDraft.status);
    document.querySelector("#ai-resolution-confirm-note").textContent = aiResolutionDraft.note;
    document.querySelector("#ai-resolution-demo-notice").hidden = !selectedAIResolution.demo;
    document.querySelector("#ai-resolution-saved").hidden = !aiResolutionSaved;
  }

  const aiResolutionForm = document.querySelector("#ai-resolution-form");
  function invalidateAIResolutionDraft() {
    if (!aiResolutionDraft) return;
    aiResolutionDraft = null;
    aiResolutionSaved = false;
    document.querySelector("#ai-resolution-saved").hidden = true;
    document.querySelector("#ai-resolution-save-error").hidden = true;
    updateAIAnalysisStepNavigation("analysis-results", document.querySelector("#view-analysis-results"));
  }
  aiResolutionForm?.addEventListener("input", invalidateAIResolutionDraft);
  aiResolutionForm?.addEventListener("change", invalidateAIResolutionDraft);
  aiResolutionForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const error = document.querySelector("#ai-resolution-error");
    const note = document.querySelector("#ai-resolution-note").value.trim();
    error.hidden = true;
    if (!selectedAIResolution) {
      error.textContent = "Choose an issue in Step 1 before continuing.";
      error.hidden = false;
      return;
    }
    if (!note) {
      error.textContent = "Add a note describing the follow-up before continuing.";
      error.hidden = false;
      return;
    }

    aiResolutionDraft = {
      status: document.querySelector("#ai-resolution-status").value,
      note,
    };
    aiResolutionSaved = false;
    document.querySelector("#ai-resolution-save-error").hidden = true;
    document.querySelector("#ai-resolution-saved").hidden = true;
    document.querySelector("#ai-resolution-save").disabled = false;
    document.querySelector("#ai-resolution-save").textContent = "Confirm and save follow-up";
    renderAIResolutionConfirmation();
    openView("ai-performance");
  });

  document.querySelector("#ai-resolution-save")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const error = document.querySelector("#ai-resolution-save-error");
    error.hidden = true;
    if (!selectedAIResolution || !aiResolutionDraft) {
      error.textContent = "Complete Steps 1 and 2 before saving.";
      error.hidden = false;
      return;
    }

    button.disabled = true;
    try {
      if (selectedAIResolution.demo) {
        const demoIssue = aiDemoRecords.issues.find(
          (issue) => issue.issue_type === selectedAIResolution.issueType
            && String(issue.target_id) === selectedAIResolution.targetId,
        );
        if (!demoIssue) throw new Error("The browser-only demo issue is no longer available.");
        demoIssue.review_status = aiResolutionDraft.status;
        demoIssue.review_note = aiResolutionDraft.note;
      } else {
        await adminJson(
          `/api/admin/issues/${encodeURIComponent(selectedAIResolution.issueType)}/${encodeURIComponent(selectedAIResolution.targetId)}`,
          "PATCH",
          aiResolutionDraft,
        );
        await Promise.all([loadIssues(), loadOverview()]);
      }

      aiResolutionSaved = true;
      renderAIReviewQueue([...aiDemoRecords.issues, ...(savedIssueRecords || [])]);
      renderAIResolutionConfirmation();
      document.querySelector("#ai-resolution-saved").textContent = selectedAIResolution.demo
        ? `Demo follow-up set to ${statusLabel(aiResolutionDraft.status)} in this browser session only.`
        : `Follow-up saved as ${statusLabel(aiResolutionDraft.status)}.`;
      document.querySelector("#ai-resolution-saved").hidden = false;
      button.textContent = "Follow-up saved";
      notify(selectedAIResolution.demo ? "Demo follow-up saved in this browser only." : "Follow-up saved.");
    } catch (requestError) {
      error.textContent = requestError.message || "The follow-up could not be saved.";
      error.hidden = false;
      button.disabled = false;
    }
  });

  function matchingDemoProductReviews(onFirstPageOnly = true) {
    if (!demoProductReviews || (onFirstPageOnly && reviewPage !== 1)) return [];
    const visibility = document.querySelector("#review-visibility").value;
    const productId = document.querySelector("#review-product-filter").value;
    const dateFrom = document.querySelector("#review-date-from").value;
    const dateTo = document.querySelector("#review-date-to").value;
    return demoProductReviews.filter((review) => {
      if (visibility !== "all" && visibility !== review.status) return false;
      if (productId && String(review.product_id || "") !== productId) return false;
      const date = localDateKey(new Date(review.created_at));
      return date && (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
    });
  }

  function renderProductReviews(reviews, demoReviews = []) {
    const list = document.querySelector("#product-review-list");
    list.replaceChildren();
    const displayedReviews = [...demoReviews, ...reviews];
    if (!displayedReviews.length) {
      const hasReviewFilters = document.querySelector("#review-date-from").value
        || document.querySelector("#review-date-to").value
        || document.querySelector("#review-product-filter").value
        || document.querySelector("#review-visibility").value !== "public";
      const emptyMessage = hasReviewFilters
        ? "Try clearing or widening your filters to see more reviews."
        : "Customer reviews will appear here after they are submitted.";
      const empty = createEmptyState("No matching product reviews", emptyMessage, "review-empty-state");
      list.append(empty);
      return;
    }

    displayedReviews.forEach((review) => {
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
      const visibilityAction = document.createElement("button");
      visibilityAction.type = "button";
      visibilityAction.className = "table-action";
      visibilityAction.dataset.action = review.status === "hidden" ? "restore-review" : "hide-review";
      visibilityAction.dataset.reviewId = String(review.review_id);
      visibilityAction.dataset.demo = String(review.demo === true);
      visibilityAction.textContent = review.status === "hidden" ? "Restore" : "Hide";
      actions.append(visibilityAction);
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

  function renderReviewPagination(total, currentPage, pageCount) {
    const realTotal = Number(total) || 0;
    const demoCount = matchingDemoProductReviews(false).length;
    const totalReviews = realTotal + demoCount;
    const start = totalReviews
      ? (currentPage === 1 ? 1 : (currentPage - 1) * reviewPageSize + demoCount + 1)
      : 0;
    const end = Math.min(currentPage * reviewPageSize + demoCount, totalReviews);
    document.querySelector("#review-page-summary").textContent =
      `${start}–${end} of ${totalReviews} reviews · Page ${currentPage} of ${pageCount}`;
    document.querySelector("#review-prev-page").disabled = currentPage <= 1;
    document.querySelector("#review-next-page").disabled = currentPage >= pageCount || totalReviews === 0;

    const pageButtons = document.querySelector("#review-page-buttons");
    pageButtons.replaceChildren();
    getVisiblePageNumbers(currentPage, pageCount).forEach((page) => {
      if (page === "ellipsis") {
        const ellipsis = document.createElement("span");
        ellipsis.className = "admin-pagination-ellipsis";
        ellipsis.textContent = "…";
        ellipsis.setAttribute("aria-hidden", "true");
        pageButtons.append(ellipsis);
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "review-page-button admin-pagination-number";
      button.dataset.reviewPage = String(page);
      button.textContent = String(page);
      button.setAttribute("aria-label", `Page ${page}`);
      if (page === currentPage) button.setAttribute("aria-current", "page");
      pageButtons.append(button);
    });
  }

  async function loadProductReviews() {
    const finishLoading = beginPageLoading("#view-reviews");
    const message = document.querySelector("#review-report-message");
    try {
      if (!demoProductReviews) demoProductReviews = createDemoProductReviews();
      const params = new URLSearchParams({
        page: String(reviewPage),
        page_size: String(reviewPageSize),
      });
      const dateFrom = document.querySelector("#review-date-from").value;
      const dateTo = document.querySelector("#review-date-to").value;
      const productId = document.querySelector("#review-product-filter").value;
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      if (productId) params.set("product_id", productId);
      params.set("status", document.querySelector("#review-visibility").value);
      message.textContent = "Loading reviews…";
      message.classList.remove("is-error");

      const response = await adminApi(`/api/admin/product-reviews?${params}`);
      const result = await response.json();
      const totalPages = Math.max(1, Number(result.total_pages) || 1);
      if (reviewPage > totalPages) {
        reviewPage = totalPages;
        return loadProductReviews();
      }
      reviewTotalPages = totalPages;
      reviewPage = Math.max(1, Number(result.page) || reviewPage);
      const demoReviews = matchingDemoProductReviews();
      renderProductReviews(result.reviews, demoReviews);
      const displayedTotal = Number(result.total) + demoReviews.length;
      document.querySelector("#review-total").textContent =
        `${displayedTotal} ${displayedTotal === 1 ? "review" : "reviews"}`;
      renderReviewPagination(result.total, reviewPage, reviewTotalPages);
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
    loadProductReviews();
  });
  document.querySelector("#review-product-filter").addEventListener("change", () => {
    reviewPage = 1;
    loadProductReviews();
  });
  document.querySelector("#review-visibility").addEventListener("change", () => {
    reviewPage = 1;
    loadProductReviews();
  });
  document.querySelector("#review-clear-filters").addEventListener("click", () => {
    document.querySelector("#review-date-from").value = "";
    document.querySelector("#review-date-to").value = "";
    document.querySelector("#review-product-filter").value = "";
    document.querySelector("#review-visibility").value = "public";
    reviewPage = 1;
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
  document.querySelector("#review-page-buttons").addEventListener("click", (event) => {
    const button = event.target.closest("[data-review-page]");
    if (!button) return;
    const page = Number(button.dataset.reviewPage);
    if (page >= 1 && page <= reviewTotalPages && page !== reviewPage) {
      reviewPage = page;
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
    document.querySelector("#ai-review-count").textContent = String(queueOpenIssues);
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

  const aiAnalysisSteps = [
    { id: "detection-errors", label: "Review" },
    { id: "analysis-results", label: "Resolve" },
    { id: "ai-performance", label: "Confirm" },
  ];

  function updateAIAnalysisStepNavigation(viewName, view) {
    const activeStep = aiAnalysisSteps.findIndex((step) => step.id === viewName);
    if (activeStep < 0) return;

    let navigation = view.querySelector(".ai-analysis-step-navigation");
    if (!navigation) {
      navigation = document.createElement("nav");
      navigation.className = "ai-analysis-step-navigation";
      navigation.setAttribute("aria-label", "AI analysis steps");
      aiAnalysisSteps.forEach((step, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ai-analysis-step";
        button.dataset.go = step.id;
        button.setAttribute("aria-label", `Step ${index + 1}: ${step.label}`);
        const number = document.createElement("span");
        number.className = "ai-analysis-step-number";
        number.textContent = String(index + 1);
        const label = document.createElement("strong");
        label.textContent = step.label;
        button.append(number, label);
        navigation.append(button);
      });
      view.querySelector(".view-head").after(navigation);
    }

    navigation.querySelectorAll(".ai-analysis-step").forEach((button, index) => {
      if (index === activeStep) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      button.disabled = index === 1
        ? !selectedAIResolution
        : index === 2
          ? !selectedAIResolution || !aiResolutionDraft
          : false;
    });
  }

  function openView(name) {
    if (name === "analysis-results" && !selectedAIResolution) {
      notify("Choose an issue in Step 1 before resolving it.");
      name = "detection-errors";
    } else if (name === "ai-performance" && (!selectedAIResolution || !aiResolutionDraft)) {
      notify("Complete Step 2 before confirming the follow-up.");
      name = selectedAIResolution ? "analysis-results" : "detection-errors";
    }
    const view = document.querySelector(`#view-${name}`)
      || [...document.querySelectorAll("[data-dashboard-view]")].find((item) => item.dataset.dashboardView === name);
    if (!view) return;
    document.querySelectorAll(".view").forEach((item) => item.classList.toggle("is-active", item === view));
    updateAIAnalysisStepNavigation(name, view);
    document.querySelectorAll(".side-item[data-view]").forEach((item) => item.classList.toggle("is-active", item.dataset.view === name));
    const globalSearch = document.querySelector("#global-search");
    if (globalSearch) globalSearch.value = "";
    document.querySelectorAll(`#view-${name} tbody tr`).forEach((row) => row.hidden = false);
    if (view.id === "view-users") {
      cardPages.users = 1;
      applyManagementFilters("#view-users");
    } else if (view.id === "view-products") {
      selectedProductArea = null;
      selectedProductCategory = null;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
    } else if (view.id === "view-scan-records") {
      scanPage = 1;
      renderScanHistory();
    }
    history.replaceState(null, "", `#${name}`);
    document.dispatchEvent(new CustomEvent("skinwise:admin-view", { detail: { name } }));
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
    } else if (activeView.id === "view-logs") {
      logSearchQuery = query;
      logPage = 1;
      renderLogs();
    } else if (activeView.id === "view-scan-records") {
      scanSearchQuery = event.target.value.trim();
      const scanSearch = document.querySelector("#scan-history-search");
      if (scanSearch) scanSearch.value = scanSearchQuery;
      scanPage = 1;
      renderScanHistory();
    } else {
      activeView.querySelectorAll("tbody tr").forEach((row) => row.hidden = !row.textContent.toLowerCase().includes(query));
      if (activeView.id === "view-products") {
        cardPages.products = 1;
        applyProductCardFilters(query);
      }
    }
  });

  document.querySelector("#scan-history-search")?.addEventListener("input", (event) => {
    scanSearchQuery = event.target.value;
    scanPage = 1;
    renderScanHistory();
  });
  ["#scan-type-filter", "#scan-status-filter", "#scan-date-from", "#scan-date-to"].forEach((selector) => {
    document.querySelector(selector)?.addEventListener("change", () => {
      scanPage = 1;
      renderScanHistory();
    });
  });
  document.querySelector("#scan-filter-clear")?.addEventListener("click", () => {
    scanSearchQuery = "";
    const search = document.querySelector("#scan-history-search");
    const typeFilter = document.querySelector("#scan-type-filter");
    const statusFilter = document.querySelector("#scan-status-filter");
    const dateFrom = document.querySelector("#scan-date-from");
    const dateTo = document.querySelector("#scan-date-to");
    if (search) search.value = "";
    if (typeFilter) typeFilter.value = "all";
    if (statusFilter) statusFilter.value = "all";
    if (dateFrom) dateFrom.value = "";
    if (dateTo) dateTo.value = "";
    scanPage = 1;
    renderScanHistory();
  });
  document.querySelector("#scan-pagination")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-scan-page]");
    if (!button || button.disabled) return;
    const requestedPage = button.dataset.scanPage === "prev"
      ? scanPage - 1
      : button.dataset.scanPage === "next"
        ? scanPage + 1
        : Number(button.dataset.scanPage);
    if (!Number.isInteger(requestedPage)) return;
    scanPage = requestedPage;
    renderScanHistory();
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
      event.target.closest(".table-card").querySelectorAll("tbody tr").forEach((row) => {
        row.hidden = filter !== "all"
          && row.dataset.status !== filter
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
    const requestedPage = Number(button.dataset.page);
    if (!Number.isInteger(requestedPage)) return;
    cardPages[key] = requestedPage;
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
  if (aiAnalysisEnabled) {
    document.querySelector("#view-scan-records .table-toolbar p.muted").textContent =
      "Saved user scans with the selected model result, plus one clearly labeled browser-only DEMO row.";
    document.querySelector("#view-detection-errors .table-toolbar p.muted").textContent =
      "Saved issues plus one synthetic DEMO follow-up. Changes to DEMO status stay in this browser.";
  }
  document.querySelector("#view-logs .table-toolbar p.muted").textContent =
    "Administrative actions recorded in the database.";
  setUsageReportsDescription("Scan submissions from the database · last 7 days.");
  if (aiAnalysisEnabled) document.querySelector("#view-ai-overview .date-stamp").firstChild.textContent = "ADMIN DATA SOURCE ";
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
        if (payload.category) {
          selectedProductCategory = payload.category;
          selectedProductArea = getProductAreaForCategory(payload.category)?.id || null;
        }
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
      if (!wasNewProduct && payload.category) {
        selectedProductCategory = payload.category;
        selectedProductArea = getProductAreaForCategory(payload.category)?.id || null;
      }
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
      selectedProductArea = null;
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
  document.querySelectorAll("[data-close-scan-dialog]").forEach((button) => button.addEventListener("click", () => closeAnimatedDialog(scanDetailDialog)));
  [dialog, scanDetailDialog, productDialog, productDetailsDialog, productCategoryDialog]
    .filter(Boolean)
    .forEach((target) => target.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeAnimatedDialog(target);
    }));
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
      || (button.dataset.userId ? findUserRow(button.dataset.userId) : null)
      || findProductRow(button.dataset.productId);
    const name = button.dataset.user || button.dataset.productName
      || row?.querySelector("td strong, .review-head strong")?.textContent || "this record";

    if (action === "product-details") {
      if (row) openProductDetails(row);
      return;
    }
    if (action === "scan-details") {
      const analysisId = button.dataset.analysisId || row?.dataset.analysisId;
      const scan = scanHistoryRecords.find((record) =>
        String(record.analysis_id) === String(analysisId));
      await showScanDetails(scan || {
        analysis_id: analysisId,
        demo: button.dataset.demo === "true" || row?.dataset.demo === "true",
      });
      return;
    }
    if (action === "open-product-category") {
      selectedProductCategory = button.dataset.category;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
      return;
    }
    if (action === "delete-product-category") {
      const categoryName = button.dataset.categoryName || "this category";
      if (!window.confirm(`Delete “${categoryName}”? Products in this category will be archived and removed from the User Product Guide. Their review history will be retained.`)) return;
      try {
        const result = await adminJson(
          `/api/admin/product-categories/${encodeURIComponent(button.dataset.categoryId)}`,
          "DELETE",
        );
        if (getProductCategoryKey(selectedProductCategory) === getProductCategoryKey(categoryName)) {
          selectedProductCategory = null;
          selectedProductArea = null;
        }
        cardPages.products = 1;
        await Promise.all([loadProducts(), loadOverview()]);
        notify(`${categoryName} deleted. ${result.archived_products || 0} ${result.archived_products === 1 ? "product was" : "products were"} archived.`);
      } catch (error) {
        notify(error.message || "The product category could not be deleted.", {
          error: true,
          persistent: true,
          title: "Category deletion failed",
        });
      }
      return;
    }
    if (action === "back-product-categories") {
      selectedProductCategory = null;
      selectedProductArea = null;
      cardPages.products = 1;
      renderProductCards(productCatalogItems);
      return;
    }
    if (action === "details") {
      document.querySelector("#dialog-title").textContent = name;
      document.querySelector("#dialog-copy").textContent = row?.closest("#view-reviews")
        ? "Users can publish reviews directly; administrators can inspect and hide content that violates platform rules."
        : button.dataset.details || row?.dataset.details || "No additional details are available for this record.";
      dialog.showModal();
      return;
    }
    if (action === "issue-follow-up" && row?.closest("#view-detection-errors")) {
      startAIResolution(button);
      return;
    }
    if (["suspend", "ban", "delete", "hide", "hide-review"].includes(action)) {
      const prompt = action === "suspend" ? `Suspend ${name}? They can't sign in until you reactivate the account.`
        : action === "ban" ? `Ban ${name}? They can't sign in, and the account stays blocked until an admin unbans it.` : action === "delete" ? "Remove this product from active listings? You can restore it later." : action === "hide-review" ? "Hide this review from public listings?" : "Hide this review?";
      if (!window.confirm(prompt)) return;
    }
    if (["suspend", "ban", "reactivate"].includes(action)) {
      const nextStatus = { suspend: "suspended", ban: "banned", reactivate: "active" }[action];
      try {
        await adminJson(`/api/admin/users/${encodeURIComponent(row.dataset.userId)}`, "PATCH", {
          account_status: nextStatus,
        });
        await Promise.all([loadUsers(), loadOverview()]);
        notify(`${name} ${{ suspended: "suspended", banned: "banned", active: "reactivated" }[nextStatus]}.`);
      } catch (error) {
        notify(error.message || "The account status could not be changed.");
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
    if (action === "hide-review") {
      if (button.dataset.demo === "true") {
        const demoReview = demoProductReviews?.find((review) => String(review.review_id) === button.dataset.reviewId);
        if (!demoReview) {
          notify("This review is no longer available.");
          return;
        }
        demoReview.status = "hidden";
        await loadProductReviews();
        notify("Review hidden.");
        return;
      }
      try {
        await adminJson(`/api/admin/product-reviews/${encodeURIComponent(button.dataset.reviewId)}/hide`, "POST", {
          reason: button.dataset.moderationReason,
        });
        notify("Review hidden from public listings.");
        await loadProductReviews();
        await loadOverview();
      } catch (error) {
        notify(error.message || "The review could not be hidden.");
      }
      return;
    }
    if (action === "restore-review") {
      if (button.dataset.demo === "true") {
        const demoReview = demoProductReviews?.find((review) => String(review.review_id) === button.dataset.reviewId);
        if (!demoReview) {
          notify("This review is no longer available.");
          return;
        }
        demoReview.status = "public";
        await loadProductReviews();
        notify("Review restored.");
        return;
      }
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
      if (row.dataset.demo === "true") {
        if (!demoSupportReport) {
          notify("The browser-only demo report is no longer available.");
          return;
        }
        demoSupportReport.status = status;
        renderTable(
          "#view-user-reports tbody",
          [demoSupportReport, ...(savedReportRecords || [])],
          createReportRow,
          "No support reports found.",
        );
        notify(`Demo report marked ${status} in this browser only.`);
        return;
      }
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
        ? [table.tHead.rows[0], ...filteredLogRecords().map((record) => createLogRow(record))]
        : activeView.id === "view-scan-records"
          ? [
            ["Scan ID", "User", "Type", "Submitted", "Processing time", "Status"],
            ...getFilteredScanHistoryRecords().map((scan) => {
              const processingMs = scan.completed_at && scan.created_at
                ? Date.parse(scan.completed_at) - Date.parse(scan.created_at)
                : NaN;
              return [
                `SC-${scan.analysis_id}`,
                scan.user_name || "",
                analysisTypeLabels[scan.analysis_type] || scan.analysis_type || "",
                formatDate(scan.created_at, true),
                Number.isFinite(processingMs) && processingMs >= 0
                  ? `${(processingMs / 1000).toFixed(1)}s`
                  : scan.status === "processing" || scan.status === "pending" ? "In progress" : "—",
                isQualityRejected(scan)
                  ? "Image quality rejected"
                  : scan.status === "completed" ? "Completed" : statusLabel(scan.status),
              ];
            }),
          ]
          : [...table.rows];
      const csv = rows.map((row) => {
        const values = Array.isArray(row)
          ? row
          : [...row.cells].map((cell) => cell.innerText);
        return values.map((value) =>
          `"${String(value).replace(/"/g, '""').replace(/\s+/g, " ").trim()}"`).join(",");
      }).join("\r\n");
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
  // Shared with admin-scan-results.js (the Scan results view).
  window.skinwiseAdmin = { adminApi, showScanDetails, formatDate, numberFormat, beginPageLoading };
  document.querySelector("#app")?.removeAttribute("data-shell-loading");
  document.dispatchEvent(new CustomEvent("skinwise:admin-ready"));
  const initialView = location.hash.slice(1);
  const hasInitialView = document.getElementById(`view-${initialView}`)
    || [...document.querySelectorAll("[data-dashboard-view]")].some((item) => item.dataset.dashboardView === initialView);
  if (initialView && hasInitialView) openView(initialView);
  else animateCounters(document.querySelector(".view.is-active"));
  setupReviewReportQueue();
  loadAdminData();
  loadProductReviews();
})();
