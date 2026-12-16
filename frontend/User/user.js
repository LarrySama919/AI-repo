/* Skinwise user dashboard */
(async () => {
  // The session check runs alongside setup instead of gating it, so the page
  // never sits blank while it waits. open() sends the visitor to sign in if
  // the session turns out to be invalid, and every API call is checked by the
  // server either way.
  window.skinwiseSession.open("user");
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const noAnimation = { kill() {}, progress() { return this; } };
  const gsap = window.gsap || {
    globalTimeline: { timeScale() {} },
    to(_target, vars = {}) { vars.onUpdate?.(); vars.onComplete?.(); return noAnimation; },
    fromTo(_target, _from, vars = {}) { vars.onUpdate?.(); vars.onComplete?.(); return noAnimation; },
    set() {},
    timeline() {
      return {
        add(callback) { if (typeof callback === "function") callback(); return this; },
        to() { return this; },
        kill() {},
      };
    },
  };

  function readAuthenticatedUser() {
    for (const storageName of ["localStorage", "sessionStorage"]) {
      try {
        const storage = window[storageName];
        const token = storage.getItem("skinwise.access_token");
        const user = JSON.parse(storage.getItem("skinwise.user") || "null");
        if (
          token && user && typeof user.full_name === "string" && user.full_name.trim() &&
          typeof user.email === "string" && user.email.trim()
        ) {
          return { storage, user };
        }
      } catch {
        // Continue to the other storage, then send the visitor to sign in.
      }
    }
    return null;
  }

  const auth = readAuthenticatedUser();
  if (!auth) {
    window.location.replace("../login/login.html");
    return;
  }
  // Saved analyses loaded from /api/me/scans; see loadScans(). The last
  // payload is kept in sessionStorage per user, so coming back to the
  // dashboard shows the numbers at once while a fresh copy loads.
  const SCANS_SNAPSHOT_KEY = `skinwise.scans.v1.${auth.user.id ?? auth.user.email}`;
  const scansSnapshot = readScansSnapshot();
  let scansCache = scansSnapshot || [];
  let scansLoaded = Boolean(scansSnapshot);

  function readScansSnapshot() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCANS_SNAPSHOT_KEY) || "null");
      return Array.isArray(saved?.scans) ? saved.scans : null;
    } catch {
      return null;
    }
  }

  function writeScansSnapshot() {
    try {
      // Only server-saved scans, and never photo thumbnails.
      const scans = scansCache
        .filter((scan) => isStoredScanId(scan.id))
        .map(({ photoThumbnail, ...scan }) => scan);
      sessionStorage.setItem(SCANS_SNAPSHOT_KEY, JSON.stringify({ savedAt: Date.now(), scans }));
    } catch {
      // Storage full or blocked: the dashboard still works, just without the instant view.
    }
  }

  function initialsFor(name) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "U";
    return (parts.length > 1
      ? `${parts[0][0]}${parts[parts.length - 1][0]}`
      : parts[0].slice(0, 2)
    ).toLocaleUpperCase();
  }

  const RING_LEN = 2 * Math.PI * 68; // r=68 score ring circumference

  // Respect reduced-motion users (and allow ?static for instant render)
  if (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    new URLSearchParams(location.search).has("static")
  ) {
    gsap.globalTimeline.timeScale(60);
  }

  /* ---------------- component partials ---------------- */
  // Load nested component slots before any element lookups below run.
  async function loadComponents() {
    let slots = $$("[data-include]");
    while (slots.length) {
      await Promise.all(
        slots.map(async (slot) => {
          // Partials carry a ?v= version, so the normal HTTP cache is safe here.
          const res = await fetch(slot.dataset.include);
          if (!res.ok) throw new Error("Could not load " + slot.dataset.include);
          slot.outerHTML = await res.text();
        })
      );
      slots = $$("[data-include]");
    }
  }

  try {
    await loadComponents();
  } catch (err) {
    console.error(err);
    document.body.innerHTML =
      '<p style="padding:48px;font:600 15px system-ui,sans-serif;color:#243932">Dashboard components failed to load. Serve the project over HTTP (e.g. <code>python -m http.server</code>) instead of opening the file directly.</p>';
    return;
  }

  /* ---------------- loading skeletons (styles in skeleton.css) ---------------- */
  const sk = (cls = "", style = "") => `<span class="sk ${cls}"${style ? ` style="${style}"` : ""}></span>`;
  const SKELETONS = {
    history: (i) => `<article class="tl-item sk-card" style="--i:${i}" aria-hidden="true"><span class="tl-dot"></span><div class="tl-card">${sk("sk-thumb")}<div class="sk-stack">${sk("sk-line sk-line--xs sk-w-30")}${sk("sk-line sk-line--lg sk-w-55")}${sk("sk-line sk-w-85")}${sk("sk-line sk-w-40")}</div></div></article>`,
    doctor: (i) => `<article class="card doctor-card sk-card" style="--i:${i}" aria-hidden="true"><div class="doctor-profile">${sk("sk-circle", "width:52px;height:52px")}<div class="sk-stack">${sk("sk-line sk-line--lg sk-w-70")}${sk("sk-line sk-line--xs sk-w-85")}</div></div>${sk("sk-pill", "width:42%;height:24px")}<div class="sk-stack">${sk("sk-line sk-w-55")}${sk("sk-line sk-w-100")}${sk("sk-line sk-w-70")}</div><div class="sk-actions">${sk("sk-pill", "width:96px;height:34px")}${sk("sk-pill", "width:118px;height:34px")}</div></article>`,
    chip: (i) => `<span class="sk-card" style="--i:${i}" aria-hidden="true">${sk("sk-chip", `width:${[64, 118, 104, 132, 96, 124][i % 6]}px`)}</span>`,
    review: (i) => `<article class="review-card sk-card" style="--i:${i}" aria-hidden="true">${sk("sk-circle", "width:34px;height:34px")}<div class="sk-stack">${sk("sk-line sk-w-40")}${sk("sk-line sk-w-100")}${sk("sk-line sk-w-70")}${sk("sk-line sk-line--xs sk-w-30")}</div></article>`,
  };
  const skeletonHTML = (kind, count) => Array.from({ length: count }, (_, i) => SKELETONS[kind](i)).join("");
  const setSkeleton = (targets, on) => targets.forEach((el) => el?.classList.toggle("is-sk", on));

  function syncDashboardPetWalkFrames() {
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      new URLSearchParams(location.search).has("static")
    ) return;

    const walker = $(".skinwise-pet-walker");
    if (!walker) return;

    const walkCycleMs = 43600;
    const gifCycleMs = 5450;
    const finalFrameHoldMs = 500;
    const frameStepMs = 50;
    const frameWidth = 160;
    const frameHeight = 198;
    const sheetColumns = 10;
    const sprites = $$(".skinwise-pet-sprite--right, .skinwise-pet-sprite--left", walker)
      .map((canvas) => {
        const context = canvas.getContext("2d");
        const sheet = new Image();
        sheet.onload = () => { lastFrame = -1; };
        sheet.src = new URL(canvas.dataset.petSheet, document.baseURI).href;
        return { canvas, context, sheet };
      });
    let lastFrame = -1;
    let startedAt = performance.now();

    const drawFrame = () => {
      const walkAnimation = walker.getAnimations().find(
        (animation) => animation.animationName === "skinwise-pet-walk"
      );
      const currentTime = Number.isFinite(walkAnimation?.currentTime)
        ? walkAnimation.currentTime
        : performance.now() - startedAt;
      const cycleTime = ((currentTime % walkCycleMs) + walkCycleMs) % walkCycleMs;
      const gifTime = cycleTime % gifCycleMs;
      const frame = gifTime >= gifCycleMs - finalFrameHoldMs
        ? 99
        : Math.min(98, Math.floor(gifTime / frameStepMs));
      walker.dataset.petFacing = cycleTime < walkCycleMs / 2 ? "right" : "left";

      if (frame !== lastFrame) {
        sprites.forEach(({ canvas, context, sheet }) => {
          if (!context || !sheet.complete || !sheet.naturalWidth) return;
          const sourceX = (frame % sheetColumns) * frameWidth;
          const sourceY = Math.floor(frame / sheetColumns) * frameHeight;
          context.clearRect(0, 0, frameWidth, frameHeight);
          context.drawImage(
            sheet,
            sourceX, sourceY, frameWidth, frameHeight,
            0, 0, canvas.width, canvas.height
          );
        });
        lastFrame = frame;
      }
      window.requestAnimationFrame(drawFrame);
    };

    drawFrame();
  }

  syncDashboardPetWalkFrames();

  function enableDashboardPetTips() {
    const walker = $(".skinwise-pet-walker");
    const explanation = $(".skinwise-pet-sprite--explaining", walker || document);
    const tipBubble = $(".skinwise-pet-tip", walker || document);
    if (!walker || !explanation || !tipBubble) return;

    const tips = [
      "Apply broad-spectrum SPF 30 or higher before going outdoors.",
      "Patch test a new skincare product before using it widely.",
      "A gentle cleanser is usually enough; avoid scrubbing irritated skin.",
      "Moisturizer helps hold water in the skin, especially after washing.",
      "Try one new skincare product at a time so you can notice how your skin responds.",
      "Reapply sunscreen about every two hours while outdoors, and after swimming or sweating.",
      "Avoid picking spots; it can irritate skin and leave marks."
    ];
    const explanationDurationMs = 5040;
    const petCrossfadeMs = 260;
    let lastTipIndex = -1;
    let playNumber = 0;
    let hideTipTimeout = 0;
    let cleanupGifTimeout = 0;
    let startAnimationFrame = 0;

    walker.addEventListener("click", () => {
      if (walker.disabled) return;
      walker.disabled = true;

      let tipIndex = Math.floor(Math.random() * tips.length);
      if (tips.length > 1 && tipIndex === lastTipIndex) {
        tipIndex = (tipIndex + 1 + Math.floor(Math.random() * (tips.length - 1))) % tips.length;
      }
      lastTipIndex = tipIndex;

      const lane = walker.closest(".skinwise-pet-lane");
      const tipSide = lane && walker.offsetLeft + walker.offsetWidth + 244 > lane.clientWidth ? "left" : "right";
      const currentPlay = ++playNumber;
      walker.classList.remove("is-explaining");
      const beginExplanation = () => {
        if (currentPlay !== playNumber) return;
        explanation.removeAttribute("src");
        startAnimationFrame = window.requestAnimationFrame(() => {
          if (currentPlay !== playNumber) return;
          tipBubble.textContent = tips[tipIndex];
          walker.dataset.tipSide = tipSide;
          explanation.src = new URL(explanation.dataset.src, document.baseURI).href;
          walker.classList.add("is-explaining");
          hideTipTimeout = window.setTimeout(() => {
            if (currentPlay !== playNumber) return;
            walker.classList.remove("is-explaining");
            walker.removeAttribute("data-tip-side");
            tipBubble.textContent = "";
            cleanupGifTimeout = window.setTimeout(() => {
              if (currentPlay === playNumber) {
                explanation.removeAttribute("src");
                walker.disabled = false;
              }
              cleanupGifTimeout = 0;
            }, petCrossfadeMs);
          }, explanationDurationMs);
        });
      };

      beginExplanation();
    });
  }

  enableDashboardPetTips();

  const dropdownRecords = [];
  const dropdownBySelect = new WeakMap();
  const reduceDropdownMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    new URLSearchParams(location.search).has("static");

  function renderAnimatedDropdownOptions(record) {
    const { select, menu } = record;
    record.options = [...select.options].map((option, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "motion-dropdown-option";
      button.setAttribute("role", "option");
      button.textContent = option.textContent.trim();
      button.disabled = option.disabled;
      button.tabIndex = -1;
      button.addEventListener("click", () => {
        if (button.disabled) return;
        select.selectedIndex = index;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
        syncAnimatedDropdown(record);
        closeAnimatedDropdown(record, true);
      });
      return button;
    });
    menu.replaceChildren(...record.options);
  }

  function syncAnimatedDropdown(record) {
    if (record.options.length !== record.select.options.length) renderAnimatedDropdownOptions(record);
    const selectedIndex = record.select.selectedIndex;
    const selectedOption = record.select.options[selectedIndex];
    record.valueLabel.textContent = selectedOption ? selectedOption.textContent.trim() : "";
    record.trigger.setAttribute(
      "aria-label",
      [record.labelText, record.valueLabel.textContent].filter(Boolean).join(": ")
    );
    record.options.forEach((optionButton, index) => {
      optionButton.setAttribute("aria-selected", String(index === selectedIndex));
    });
    if (record.select.value) {
      record.trigger.removeAttribute("aria-invalid");
      record.trigger.removeAttribute("aria-describedby");
      record.error.hidden = true;
    }
  }

  function positionAnimatedDropdown(record) {
    const bounds = record.trigger.getBoundingClientRect();
    const viewportPadding = 8;
    const width = Math.min(bounds.width, window.innerWidth - viewportPadding * 2);
    const left = Math.max(viewportPadding, Math.min(bounds.left, window.innerWidth - width - viewportPadding));
    record.menu.style.width = `${width}px`;
    record.menu.style.left = `${left}px`;
    record.menu.style.maxHeight = `${Math.max(120, Math.min(280, window.innerHeight - viewportPadding * 2))}px`;

    const menuHeight = Math.min(record.menu.scrollHeight, window.innerHeight - viewportPadding * 2);
    const roomBelow = window.innerHeight - bounds.bottom - viewportPadding;
    const openAbove = roomBelow < menuHeight + 8 && bounds.top > menuHeight + viewportPadding;
    const top = openAbove
      ? bounds.top - menuHeight - 8
      : Math.min(bounds.bottom + 8, window.innerHeight - menuHeight - viewportPadding);
    record.menu.style.top = `${Math.max(viewportPadding, top)}px`;
    record.menu.style.transformOrigin = openAbove ? "bottom center" : "top center";
    record.menu.dataset.side = openAbove ? "top" : "bottom";
  }

  function closeAnimatedDropdown(record, restoreFocus = false) {
    if (!record.open) return;
    record.open = false;
    record.trigger.setAttribute("aria-expanded", "false");
    record.menu.setAttribute("aria-hidden", "true");
    if (restoreFocus) record.trigger.focus();
    record.menu.classList.remove("is-open");
    clearTimeout(record.closeTimer);
    if (reduceDropdownMotion) {
      record.menu.hidden = true;
      return;
    }
    record.closeTimer = setTimeout(() => {
      if (!record.open) record.menu.hidden = true;
    }, 230);
  }

  function focusAnimatedOption(record, index) {
    const availableOptions = record.options
      .map((option, optionIndex) => ({ option, optionIndex }))
      .filter(({ option }) => !option.disabled);
    if (!availableOptions.length) return;
    const current = availableOptions.findIndex(({ optionIndex }) => optionIndex === index);
    const selected = current >= 0 ? current : 0;
    availableOptions[selected].option.focus();
    availableOptions[selected].option.scrollIntoView({ block: "nearest" });
  }

  function openAnimatedDropdown(record, direction = 1) {
    if (record.open) return;
    dropdownRecords.forEach((other) => {
      if (other !== record) closeAnimatedDropdown(other);
    });
    record.open = true;
    clearTimeout(record.closeTimer);
    record.menu.hidden = false;
    record.menu.setAttribute("aria-hidden", "false");
    record.trigger.setAttribute("aria-expanded", "true");
    positionAnimatedDropdown(record);

    requestAnimationFrame(() => {
      if (!record.open) return;
      record.menu.classList.add("is-open");
      const selectedIndex = direction < 0 ? record.select.options.length - 1 : record.select.selectedIndex;
      focusAnimatedOption(record, selectedIndex);
    });
  }

  function initializeAnimatedDropdowns() {
    $$("select").forEach((select, index) => {
      const field = select.closest("label") || select.parentElement;
      const required = select.required;
      const visibleLabel = field?.querySelector(":scope > span")?.textContent.trim();
      const textLabel = field
        ? [...field.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent.trim())
            .filter(Boolean)
            .join(" ")
        : "";
      const labelText = visibleLabel || textLabel || select.labels?.[0]?.textContent.trim() || "Choose an option";
      const wrapper = document.createElement("div");
      wrapper.className = "motion-dropdown";

      const trigger = document.createElement("button");
      trigger.className = "motion-dropdown-trigger";
      trigger.id = `${select.id}-trigger`;
      trigger.type = "button";
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-required", String(select.required));

      const valueLabel = document.createElement("span");
      valueLabel.className = "motion-dropdown-value";
      const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      chevron.setAttribute("viewBox", "0 0 16 16");
      chevron.setAttribute("aria-hidden", "true");
      chevron.classList.add("motion-dropdown-chevron");
      const chevronPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      chevronPath.setAttribute("d", "m4 6 4 4 4-4");
      chevronPath.setAttribute("fill", "none");
      chevronPath.setAttribute("stroke", "currentColor");
      chevronPath.setAttribute("stroke-linecap", "round");
      chevronPath.setAttribute("stroke-linejoin", "round");
      chevronPath.setAttribute("stroke-width", "1.6");
      chevron.append(chevronPath);
      trigger.append(valueLabel, chevron);

      const menu = document.createElement("div");
      menu.className = "motion-dropdown-menu";
      menu.id = `motion-dropdown-menu-${index + 1}`;
      menu.setAttribute("role", "listbox");
      menu.setAttribute("aria-label", labelText);
      menu.setAttribute("aria-hidden", "true");
      menu.hidden = true;

      const error = document.createElement("span");
      error.className = "motion-dropdown-error";
      error.id = `${menu.id}-error`;
      error.setAttribute("role", "alert");
      error.textContent = "Choose an option to continue.";
      error.hidden = true;

      const record = {
        select,
        trigger,
        valueLabel,
        menu,
        error,
        labelText,
        options: [],
        open: false,
        typeahead: "",
        typeaheadTimer: 0,
        closeTimer: 0,
      };
      trigger.setAttribute("aria-controls", menu.id);
      select.classList.add("motion-dropdown-native");
      select.setAttribute("aria-hidden", "true");
      select.tabIndex = -1;
      if (required) select.required = false;
      select.insertAdjacentElement("afterend", wrapper);
      wrapper.append(trigger);
      if (required) wrapper.append(error);
      document.body.append(menu);

      trigger.addEventListener("click", () => {
        if (record.open) closeAnimatedDropdown(record);
        else openAnimatedDropdown(record);
      });
      trigger.addEventListener("keydown", (event) => {
        if (!["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) return;
        event.preventDefault();
        openAnimatedDropdown(record, event.key === "ArrowUp" ? -1 : 1);
      });
      select.addEventListener("change", () => syncAnimatedDropdown(record));
      menu.addEventListener("keydown", (event) => {
        const activeIndex = record.options.indexOf(document.activeElement);
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeAnimatedDropdown(record, true);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const direction = event.key === "ArrowDown" ? 1 : -1;
          let nextIndex = activeIndex + direction;
          while (
            nextIndex >= 0 &&
            nextIndex < record.options.length &&
            record.options[nextIndex].disabled
          ) nextIndex += direction;
          if (nextIndex < 0) nextIndex = record.options.length - 1;
          if (nextIndex >= record.options.length) nextIndex = 0;
          focusAnimatedOption(record, nextIndex);
        } else if (event.key === "Home" || event.key === "End") {
          event.preventDefault();
          focusAnimatedOption(record, event.key === "Home" ? 0 : record.options.length - 1);
        } else if (event.key === "Tab") {
          const focusable = [...document.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )].filter((element) =>
            !element.closest('[hidden], [aria-hidden="true"]') && element.getClientRects().length
          );
          const triggerIndex = focusable.indexOf(trigger);
          const nextFocus = focusable[triggerIndex + (event.shiftKey ? -1 : 1)];
          closeAnimatedDropdown(record);
          if (nextFocus) {
            event.preventDefault();
            nextFocus.focus();
          }
        } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          record.typeahead += event.key.toLocaleLowerCase();
          clearTimeout(record.typeaheadTimer);
          record.typeaheadTimer = setTimeout(() => { record.typeahead = ""; }, 600);
          const match = record.options.findIndex((option) =>
            !option.disabled && option.textContent.toLocaleLowerCase().startsWith(record.typeahead)
          );
          if (match >= 0) focusAnimatedOption(record, match);
        }
      });
      dropdownBySelect.set(select, record);
      dropdownRecords.push(record);
      syncAnimatedDropdown(record);
    });

    document.addEventListener("click", (event) => {
      dropdownRecords.forEach((record) => {
        if (record.open && !record.trigger.contains(event.target) && !record.menu.contains(event.target)) {
          closeAnimatedDropdown(record);
        }
      });
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const openRecord = dropdownRecords.find((record) => record.open);
        if (openRecord) {
          event.preventDefault();
          event.stopPropagation();
          closeAnimatedDropdown(openRecord, true);
        }
        return;
      }
      if (event.key !== "Tab") return;
      dropdownRecords.forEach((record) => {
        if (record.open && !record.menu.contains(event.target)) closeAnimatedDropdown(record);
      });
    });
    window.addEventListener("resize", () => {
      dropdownRecords.filter((record) => record.open).forEach(positionAnimatedDropdown);
    });
    window.addEventListener("scroll", () => {
      dropdownRecords.filter((record) => record.open).forEach(positionAnimatedDropdown);
    }, true);
  }

  function refreshAnimatedDropdown(select) {
    const record = dropdownBySelect.get(select);
    if (record) syncAnimatedDropdown(record);
  }

  initializeAnimatedDropdowns();

  const displayName = auth.user.full_name.trim();
  const displayEmail = auth.user.email;
  const initials = initialsFor(displayName);
  $$('[data-auth-name]').forEach((element) => { element.textContent = displayName; });
  $$('[data-auth-email]').forEach((element) => { element.textContent = displayEmail; });
  $$('[data-auth-initials]').forEach((element) => { element.textContent = initials; });
  const nameInput = $("[data-auth-name-input]");
  const emailInput = $("[data-auth-email-input]");
  if (nameInput) nameInput.value = displayName;
  if (emailInput) emailInput.value = displayEmail;

  const settingsStorageKey = `skinwise.user-settings:${displayEmail.trim().toLocaleLowerCase()}`;
  const settingsInputs = $$('[data-setting]');
  const defaultSettings = Object.fromEntries(settingsInputs.map((input) => [input.dataset.setting, input.checked]));
  function readSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(settingsStorageKey) || "{}");
      return Object.fromEntries(Object.entries(defaultSettings).map(([key, fallback]) => [
        key, typeof saved[key] === "boolean" ? saved[key] : fallback,
      ]));
    } catch { return { ...defaultSettings }; }
  }
  function persistSettings(settings) {
    try { localStorage.setItem(settingsStorageKey, JSON.stringify(settings)); }
    catch { toast("Could not save settings on this device."); }
  }
  let userSettings = readSettings();
  settingsInputs.forEach((input) => { input.checked = userSettings[input.dataset.setting]; });
  settingsInputs.forEach((input) => input.addEventListener("change", () => {
    userSettings = { ...userSettings, [input.dataset.setting]: input.checked };
    persistSettings(userSettings);
  }));

  const logout = window.skinwiseSession.logout;
  $(".side-logout")?.addEventListener("click", logout);

  /* ---------------- toast ---------------- */
  const toastEl = $("#toast");
  let toastTimer;
  function toast(msg) {
    $("#toast-text").textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
  }

  settingsInputs.forEach((input) => input.addEventListener("change", () => {
    if (input.dataset.setting === "privateScanPhotos" && !input.checked) {
      scansCache = scansCache.map(({ photoThumbnail, ...entry }) => entry);
      renderHistory();
    }
    toast("Settings saved");
  }));
  window.addEventListener("skinwise:theme", () => toast("Settings saved"));

  $("[data-settings-save-profile]")?.addEventListener("click", () => {
    const nextName = nameInput?.value.trim();
    if (!nextName) {
      nameInput?.focus();
      toast("Enter a display name before saving.");
      return;
    }
    auth.user.full_name = nextName;
    try { auth.storage.setItem("skinwise.user", JSON.stringify(auth.user)); }
    catch { toast("Could not save your profile on this device."); return; }
    $$('[data-auth-name]').forEach((element) => { element.textContent = nextName; });
    $$('[data-auth-initials]').forEach((element) => { element.textContent = initialsFor(nextName); });
    nameInput.value = nextName;
    toast("Profile saved ✓");
  });

  $("[data-settings-delete-data]")?.addEventListener("click", async (event) => {
    if (!window.confirm("Delete all your saved scans and their photos from your account, plus notifications and settings on this device? This cannot be undone.")) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      // Scans are stored on the server, so clearing this browser alone leaves them in History.
      const response = await fetch("/api/me/scans", { method: "DELETE", headers: authHeaders() });
      if (response.status === 401) return window.skinwiseSession.logout();
      if (!response.ok) throw new Error();
    } catch {
      toast("Your saved scans could not be deleted. Nothing was removed. Please try again.");
      return;
    } finally {
      button.disabled = false;
    }
    scansCache = [];
    scansLoaded = true;
    writeScansSnapshot();
    try {
      localStorage.removeItem(notificationStorageKey);
      localStorage.removeItem(settingsStorageKey);
      localStorage.removeItem("skinwise.theme");
    } catch {
      toast("Could not delete saved data from this device.");
      return;
    }
    userNotifications = [];
    clearedNotifications = null;
    userSettings = { ...defaultSettings };
    window.skinwiseTheme?.set("light");
    settingsInputs.forEach((input) => { input.checked = userSettings[input.dataset.setting]; });
    persistUserNotifications();
    renderUserNotifications();
    renderHistory();
    renderOverviewCharts();
    toast("Saved scans, notifications, and settings deleted.");
  });

  const notificationStorageKey = `skinwise.user-notifications:${auth.user.email.trim().toLocaleLowerCase()}`;
  const notificationTrigger = $("[data-notification-trigger]");
  const notificationPanel = $("[data-notification-panel]");
  const notificationList = $("[data-notification-list]");
  const notificationCount = $("[data-notification-count]");
  const markNotificationsRead = $("[data-notification-mark-read]");
  const clearNotifications = $("[data-notification-clear-all]");
  const notificationMotionOk = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let userNotifications = [];
  let clearedNotifications = null;
  let clearedTimer = null;
  let notificationsBusy = false;

  function persistUserNotifications() {
    try {
      window.localStorage.setItem(
        notificationStorageKey,
        JSON.stringify(userNotifications.filter((notification) => !notification.isPreview))
      );
    } catch (error) {
      console.error("Could not save user notifications.", error);
      toast("Notifications could not be saved in this browser.");
    }
  }

  function renderUserNotifications() {
    const unreadCount = userNotifications.filter((notification) => !notification.read).length;
    notificationCount.textContent = unreadCount ? String(unreadCount) : "";
    notificationCount.hidden = unreadCount === 0;
    notificationTrigger.classList.toggle("has-unread", unreadCount > 0);
    notificationTrigger.setAttribute(
      "aria-label",
      unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"
    );
    markNotificationsRead.disabled = unreadCount === 0;
    if (clearNotifications) clearNotifications.disabled = userNotifications.length === 0;
    notificationList.replaceChildren();

    if (!userNotifications.length) {
      const emptyState = document.createElement("div");
      emptyState.className = "notification-empty";
      const text = document.createElement("p");
      if (clearedNotifications) {
        emptyState.classList.add("is-cleared");
        const count = clearedNotifications.length;
        text.textContent = `Cleared ${count} notification${count === 1 ? "" : "s"}.`;
        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "notification-undo";
        undo.dataset.notificationUndo = "";
        undo.textContent = "Undo";
        emptyState.append(text, undo);
      } else {
        text.textContent = "The bell is quiet for now. I’ll let you know when there’s an update.";
        emptyState.append(text);
      }
      notificationList.append(emptyState);
      return;
    }

    userNotifications.forEach((notification) => {
      const row = document.createElement("div");
      row.className = "user-notification-row";
      row.dataset.notificationRow = notification.id;
      const item = document.createElement("button");
      item.type = "button";
      item.className = `user-notification${notification.read ? "" : " is-unread"}`;
      item.dataset.userNotification = notification.id;

      const icon = document.createElement("span");
      icon.className = "user-notification-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2.5" width="8" height="4" rx="1"/><path d="M16 4.5h2a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/></svg>';

      const content = document.createElement("span");
      content.className = "user-notification-copy";
      const title = document.createElement("strong");
      title.textContent = notification.title;
      const message = document.createElement("small");
      message.className = "user-notification-message";
      message.textContent = notification.message;
      const meta = document.createElement("small");
      meta.className = "user-notification-meta";
      const date = new Date(notification.createdAt);
      meta.textContent = `${notification.category} · ${
        Number.isNaN(date.getTime()) ? "Recently" : date.toLocaleString()
      }`;
      content.append(title, message, meta);
      item.append(icon, content);

      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.className = "user-notification-dismiss";
      dismiss.dataset.notificationDismiss = notification.id;
      dismiss.setAttribute("aria-label", `Clear notification: ${notification.title}`);
      dismiss.title = "Clear";
      dismiss.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

      row.append(item, dismiss);
      notificationList.append(row);
    });
  }

  // Small burst of flecks from the point a notification is cleared.
  function notificationBurst(x, y, count = 10) {
    if (!notificationMotionOk) return;
    const hue = getComputedStyle(document.documentElement).getPropertyValue("--orange").trim() || "#cc795f";
    for (let i = 0; i < count; i += 1) {
      const fleck = document.createElement("span");
      fleck.className = "notification-fleck";
      fleck.style.left = `${x}px`;
      fleck.style.top = `${y}px`;
      fleck.style.background = i % 3 === 0 ? "var(--green, #324f43)" : hue;
      document.body.append(fleck);
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.6;
      const dist = 22 + Math.random() * 26;
      fleck.animate(
        [
          { transform: "translate(-50%, -50%) scale(1)", opacity: 1 },
          { transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist}px)) scale(0)`, opacity: 0 },
        ],
        { duration: 520 + Math.random() * 240, easing: "cubic-bezier(.15,.7,.3,1)" }
      ).finished.then(() => fleck.remove(), () => fleck.remove());
    }
  }

  // Slide a row out to the right, then fold its height so the rest close the gap.
  function animateNotificationOut(row, delay = 0) {
    if (!notificationMotionOk) return Promise.resolve();
    const height = row.offsetHeight;
    const style = getComputedStyle(row);
    row.classList.add("is-leaving");
    const slide = row.animate(
      [
        { transform: "translateX(0) skewX(0)", filter: "blur(0)", opacity: 1 },
        { transform: "translateX(-10px) skewX(0)", filter: "blur(0)", opacity: 1, offset: 0.22 },
        { transform: "translateX(115%) skewX(-12deg)", filter: "blur(3px)", opacity: 0 },
      ],
      { duration: 420, delay, easing: "cubic-bezier(.55,0,.75,.2)", fill: "forwards" }
    );
    return slide.finished.then(() => row.animate(
      [
        { height: `${height}px`, marginTop: style.marginTop, marginBottom: style.marginBottom },
        { height: "0px", marginTop: "0px", marginBottom: "0px" },
      ],
      { duration: 240, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }
    ).finished).catch(() => {});
  }

  function forgetClearedNotifications() {
    clearedNotifications = null;
    clearTimeout(clearedTimer);
  }

  try {
    const savedNotifications = JSON.parse(
      window.localStorage.getItem(notificationStorageKey) || "[]"
    );
    if (Array.isArray(savedNotifications)) {
      userNotifications = savedNotifications.filter((notification) =>
        notification && typeof notification.id === "string" &&
        typeof notification.scanId === "string" &&
        typeof notification.title === "string" &&
        typeof notification.message === "string" &&
        typeof notification.category === "string" &&
        typeof notification.createdAt === "string" &&
        typeof notification.read === "boolean"
      ).slice(0, 20);
    }
  } catch (error) {
    console.error("Could not load user notifications.", error);
    toast("Notifications could not be loaded in this browser.");
  }
  if (new URLSearchParams(location.search).get("previewNotifications") === "1") {
    userNotifications.unshift({
      id: "sample-notification-preview",
      scanId: "",
      title: "Sample notification",
      message: "Your latest skin analysis has been saved. Click to preview how an update appears.",
      category: "Preview",
      createdAt: new Date().toISOString(),
      read: false,
      isPreview: true,
    });
    userNotifications = userNotifications.slice(0, 20);
  }
  renderUserNotifications();

  notificationTrigger.addEventListener("click", () => {
    const isOpen = notificationPanel.hidden;
    notificationPanel.hidden = !isOpen;
    notificationTrigger.setAttribute("aria-expanded", String(isOpen));
  });
  markNotificationsRead.addEventListener("click", () => {
    userNotifications.forEach((notification) => { notification.read = true; });
    persistUserNotifications();
    renderUserNotifications();
  });
  clearNotifications?.addEventListener("click", async () => {
    if (notificationsBusy || !userNotifications.length) return;
    notificationsBusy = true;
    clearNotifications.classList.add("is-sweeping");
    const rows = [...notificationList.querySelectorAll("[data-notification-row]")];
    const box = clearNotifications.getBoundingClientRect();
    notificationBurst(box.left + 14, box.top + box.height / 2, 12);
    await Promise.all(rows.map((row, index) => animateNotificationOut(row, Math.min(index, 8) * 55)));
    clearedNotifications = userNotifications;
    userNotifications = [];
    persistUserNotifications();
    renderUserNotifications();
    clearNotifications.classList.remove("is-sweeping");
    notificationsBusy = false;
    clearTimeout(clearedTimer);
    clearedTimer = setTimeout(() => {
      forgetClearedNotifications();
      if (!userNotifications.length) renderUserNotifications();
    }, 8000);
  });
  notificationList.addEventListener("click", async (event) => {
    if (event.target.closest("[data-notification-undo]")) {
      if (!clearedNotifications) return;
      userNotifications = clearedNotifications.concat(userNotifications).slice(0, 20);
      forgetClearedNotifications();
      persistUserNotifications();
      renderUserNotifications();
      notificationList.querySelectorAll("[data-notification-row]").forEach((row, index) => {
        row.classList.add("is-returning");
        row.style.animationDelay = `${Math.min(index, 8) * 45}ms`;
      });
      markNotificationsRead.focus();
      return;
    }

    const dismiss = event.target.closest("[data-notification-dismiss]");
    if (dismiss) {
      const row = dismiss.closest("[data-notification-row]");
      if (!row || row.classList.contains("is-leaving")) return;
      const id = dismiss.dataset.notificationDismiss;
      const next = row.nextElementSibling || row.previousElementSibling;
      const box = dismiss.getBoundingClientRect();
      notificationBurst(box.left + box.width / 2, box.top + box.height / 2);
      await animateNotificationOut(row);
      userNotifications = userNotifications.filter((entry) => entry.id !== id);
      forgetClearedNotifications();
      persistUserNotifications();
      renderUserNotifications();
      // Keep keyboard users in the list rather than dropping focus to <body>.
      const target = next && notificationList.querySelector(
        `[data-notification-row="${CSS.escape(next.dataset.notificationRow || "")}"] .user-notification`
      );
      (target || clearNotifications || markNotificationsRead).focus({ preventScroll: true });
      return;
    }

    const item = event.target.closest("[data-user-notification]");
    if (!item) return;
    const notification = userNotifications.find((entry) => entry.id === item.dataset.userNotification);
    if (!notification) return;

    notification.read = true;
    persistUserNotifications();
    renderUserNotifications();
    notificationPanel.hidden = true;
    notificationTrigger.setAttribute("aria-expanded", "false");

    const scanIndex = getScans().findIndex((scan) => scan.id === notification.scanId);
    if (scanIndex >= 0) openHistoryResult(scanIndex);
  });
  document.addEventListener("click", (event) => {
    // composedPath survives the list re-rendering under the click (Undo, Clear).
    if (!event.composedPath().some((node) => node.classList?.contains("notification-wrap"))) {
      notificationPanel.hidden = true;
      notificationTrigger.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || notificationPanel.hidden) return;
    notificationPanel.hidden = true;
    notificationTrigger.setAttribute("aria-expanded", "false");
    notificationTrigger.focus();
  });

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-toast]");
    if (t) toast(t.dataset.toast);
  });

  /* ---------------- animated counters ---------------- */
  // Each counter keeps its tween so a later value can stop it; otherwise a
  // count-up that started before the data arrived keeps writing its old target.
  function stopCounter(el) {
    if (el && el._countTween) {
      el._countTween.kill();
      el._countTween = null;
    }
  }

  function setCount(el, value, suffix = "") {
    if (!el) return;
    stopCounter(el);
    el.dataset.count = value;
    el.textContent = value + suffix;
  }

  function runCounters(scope) {
    $$(".count", scope).forEach((el) => {
      stopCounter(el);
      const target = +el.dataset.count;
      const suffix = el.dataset.suffix || "";
      const obj = { v: 0 };
      el._countTween = gsap.to(obj, {
        v: target,
        duration: 1.4,
        ease: "power2.out",
        onUpdate: () => (el.textContent = Math.round(obj.v) + suffix),
      });
    });
  }

  /* ---------------- score ring ---------------- */
  function drawRing(ringEl, pct, delay = 0.2) {
    if (!ringEl) return;
    gsap.fromTo(
      ringEl,
      { strokeDashoffset: RING_LEN },
      { strokeDashoffset: RING_LEN * (1 - pct / 100), duration: 1.6, delay, ease: "power3.out" }
    );
  }

  /* ---------------- view switching ---------------- */
  let currentView = "overview";
  let viewTween = null;
  const viewHistory = [];

  // firstPaint: the view is already on screen from the page markup, so do not
  // hide and fade its heading and cards back in; only animate the data.
  function animateViewIn(view, { firstPaint = false } = {}) {
    const cards = firstPaint ? [] : $$("[data-anim='card']", view);
    const heading = firstPaint ? null : view.querySelector(".view-head");
    if (heading) {
      gsap.fromTo(
        heading,
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.5, ease: "power3.out", clearProps: "transform,opacity" }
      );
    }
    if (cards.length) {
      gsap.fromTo(
        cards,
        { y: 28, opacity: 0, scale: 0.97 },
        { y: 0, opacity: 1, scale: 1, duration: 0.7, stagger: 0.06, delay: 0.1, ease: "expo.out", clearProps: "transform,opacity" }
      );
    }
    if (view.id === "view-overview") {
      renderOverviewCharts();
      runCounters(view);
      const hasData = getScans().length > 0;

      const line = $("#trend-line", view);
      if (hasData && line && line.getAttribute("d")) {
        const len = line.getTotalLength();
        gsap.fromTo(line, { strokeDasharray: len, strokeDashoffset: len }, { strokeDasharray: len, strokeDashoffset: 0, duration: 1.5, delay: 0.35, ease: "power2.inOut" });
        gsap.fromTo($("#trend-area", view), { opacity: 0 }, { opacity: 1, duration: 0.9, delay: 0.85, ease: "power2.out" });
        gsap.fromTo(
          $$("#trend-dots circle", view),
          { opacity: 0, scale: 0, transformOrigin: "center" },
          { opacity: 1, scale: 1, duration: 0.45, stagger: 0.09, delay: 0.5, ease: "back.out(2.4)" }
        );
        gsap.fromTo(
          $$("#trend-x span", view),
          { opacity: 0, y: 6 },
          { opacity: 1, y: 0, duration: 0.4, stagger: 0.05, delay: 0.7, ease: "power2.out" }
        );
      }
      if (!hasData) {
        if (ghostDrift) ghostDrift.kill();
        ghostDrift = gsap.to(line, { strokeDashoffset: -24, duration: 1.4, repeat: -1, ease: "none" });
        gsap.fromTo($("#trend-ghost-note", view), { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.6, delay: 0.5, ease: "power2.out" });
      }

      const donut = $("#mix-donut", view);
      gsap.fromTo($(".mix-ring", view), { scale: 0.82, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.7, delay: 0.3, ease: "back.out(1.7)", clearProps: "transform,opacity" });
      if (hasData) {
        const target = Number(donut.dataset.mix) || 0;
        const sweep = { v: 0 };
        gsap.to(sweep, {
          v: target,
          duration: 1.3,
          delay: 0.4,
          ease: "power3.out",
          onUpdate: () => donut.style.setProperty("--mix", sweep.v.toFixed(4)),
        });
      }
      gsap.fromTo(
        $$("#mix-legend li", view),
        { x: -12, opacity: 0 },
        { x: 0, opacity: 1, duration: 0.45, stagger: 0.1, delay: 0.55, ease: "power2.out" }
      );

      gsap.fromTo(
        $$("#find-list .find-row", view),
        { x: -18, opacity: 0 },
        { x: 0, opacity: 1, duration: 0.5, stagger: 0.07, delay: 0.4, ease: "power2.out" }
      );
      if (hasData) {
        $$("#find-list .find-fill", view).forEach((fill, i) => {
          gsap.fromTo(fill, { width: "0%" }, { width: fill.dataset.w, duration: 1.1, delay: 0.55 + i * 0.07, ease: "power3.out" });
        });
      }
    }
    if (view.id === "view-history") {
      const dots = $$(".tl-dot", view);
      if (dots.length) {
        gsap.fromTo(dots, { scale: 0 }, { scale: 1, duration: 0.45, stagger: 0.12, delay: 0.25, ease: "back.out(2.4)" });
      }
    }
  }

  // Order of the section rail; transitions slide in the direction you travel.
  const VIEW_ORDER = ["overview", "scan", "history", "products", "dermatologists", "settings"];

  function switchView(name, options = {}) {
    if (viewTween) viewTween.progress(1);
    const outgoing = $(".view.is-active");
    const incoming = $("#view-" + name);
    if (!incoming) return;
    if (incoming === outgoing) {
      if (name === "products") loadProductCategories({ quiet: true });
      return;
    }
    const dir = VIEW_ORDER.indexOf(name) >= VIEW_ORDER.indexOf(currentView) ? 1 : -1;

    if (name === "scan" && currentView !== "scan") {
      resetScanForViewEntry();
    }
    if (currentView !== name && !options.fromBack) {
      viewHistory.push(currentView);
    }
    currentView = name;
    if (name === "products") loadProductCategories();
    if (name !== "overview" && ghostDrift) { ghostDrift.kill(); ghostDrift = null; }
    history.replaceState(null, "", "#" + name);
    document.dispatchEvent(new CustomEvent("skinwise:view", { detail: name }));

    const show = () => {
      incoming.classList.add("is-active");
      if (outgoing?.contains(document.activeElement)) focusVisibleHeading(incoming);
      outgoing?.classList.remove("is-active");
      window.scrollTo({ top: 0, behavior: "instant" });
      gsap.fromTo(incoming, { x: 34 * dir, opacity: 0 }, { x: 0, opacity: 1, duration: 0.55, ease: "expo.out", clearProps: "transform,opacity" });
      animateViewIn(incoming);
    };

    if (outgoing) {
      viewTween = gsap.to(outgoing, { opacity: 0, x: -24 * dir, duration: 0.2, ease: "power2.in", onComplete: () => {
        gsap.set(outgoing, { clearProps: "opacity,transform" });
        viewTween = null;
        show();
      }});
    } else show();
  }

  window.addEventListener("hashchange", () => {
    const name = location.hash.slice(1);
    if (name === "scan-start") {
      beginScan();
    } else if (name === "progress") {
      history.replaceState(null, "", "#history");
      switchView("history");
    } else if (name && $("#view-" + name)) {
      switchView(name);
    } else if (!name || name === "overview") {
      switchView("overview");
    }
  });

  $$("[data-dashboard-back]").forEach((button) => {
    button.addEventListener("click", () => {
      if (currentView === "scan" && scanModeChosen && $("#step-upload").classList.contains("is-active")) {
        $("#scan-change-mode").click();
        return;
      }
      const previous = viewHistory.pop() || "overview";
      switchView(previous, { fromBack: true });
    });
  });

  document.addEventListener("click", (e) => {
    const productGuide = e.target.closest("[data-product-guide]");
    if (productGuide) {
      switchView("products");
      return;
    }

    const jump = e.target.closest("[data-view-jump]");
    if (jump) {
      switchView(jump.dataset.viewJump);
      if (jump.dataset.aiMode) setTimeout(() => setAiMode(jump.dataset.aiMode), 330);
    }
  });


  function setAiMode(mode, fromCard) {
    const analysisPanel      = $("#skin-analysis-panel");
    const recommendationPanel = $("#skincare-recommendation-panel");
    if (!analysisPanel || !recommendationPanel) return;

    const showRecommendation = mode === "recommendation";

    /* --- update active tab state --- */
    $$(".ai-module-card").forEach((card) => {
      const active = card.dataset.aiMode === mode;
      card.classList.toggle("is-active", active);
      card.setAttribute("aria-pressed", String(active));
    });

    /* --- determine which content card to animate in --- */
    const incomingPanel = showRecommendation ? recommendationPanel : analysisPanel;
    const outgoingPanel = showRecommendation ? analysisPanel : recommendationPanel;

    /* --- pick the animatable card element inside each panel --- */
    const incomingCard = showRecommendation
      ? $("#recommendation-msg-card")
      : $("#scan-flow");

    /* hide outgoing first */
    outgoingPanel.hidden = true;

    /* update tail direction on the incoming card */
    if (incomingCard) incomingCard.dataset.aiTail = mode;

    /* show incoming panel (hidden:false needed before measuring) */
    incomingPanel.hidden = false;

    /* --- GSAP: card shoots down from the clicked tab --- */
    if (fromCard && incomingCard && typeof gsap !== "undefined") {
      const tabRect  = fromCard.getBoundingClientRect();
      const cardRect = incomingCard.getBoundingClientRect();

      /* vertical travel: from bottom of tab to card's natural position */
      const dy = tabRect.bottom - cardRect.top + 10;

      gsap.killTweensOf(incomingCard);

      gsap.fromTo(
        incomingCard,
        {
          y: dy,
          scaleY: 0.55,
          scaleX: 0.92,
          opacity: 0,
          transformOrigin: "top center",
        },
        {
          y: 0,
          scaleY: 1,
          scaleX: 1,
          opacity: 1,
          duration: 0.5,
          ease: "back.out(1.3)",
        }
      );
    } else if (incomingCard && typeof gsap !== "undefined") {
      /* soft fade-in if no card ref (e.g. view-jump path) */
      gsap.fromTo(
        incomingCard,
        { opacity: 0, y: 14 },
        { opacity: 1, y: 0, duration: 0.35, ease: "power3.out" }
      );
    }
  }

  document.addEventListener("click", (event) => {
    const aiCard = event.target.closest("[data-ai-mode]:not([data-view-jump])");
    if (aiCard) setAiMode(aiCard.dataset.aiMode, aiCard);
  });

  /* chip filters (visual only) */
  document.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (chip) {
      chip.parentElement.querySelectorAll(".chip").forEach((c) => c.classList.remove("is-active"));
      chip.classList.add("is-active");
      gsap.fromTo(chip, { scale: 0.97 }, { scale: 1, duration: 0.2, ease: "power2.out" });
    }
  });

  /* ---------------- collection pagination ---------------- */
  const paginationStates = new WeakMap();

  function getPaginationPages(totalPages, currentPage) {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, index) => index + 1);
    return [...new Set([1, currentPage - 1, currentPage, currentPage + 1, totalPages])]
      .filter((page) => page >= 1 && page <= totalPages)
      .sort((left, right) => left - right);
  }

  function renderPaginationPages(totalPages, currentPage) {
    const pages = getPaginationPages(totalPages, currentPage);
    const controls = [];
    let previousPage = 0;
    pages.forEach((page) => {
      if (previousPage && page - previousPage > 1) {
        controls.push('<span class="pagination-ellipsis" aria-hidden="true">...</span>');
      }
      controls.push(
        `<button type="button" data-page="${page}" class="${currentPage === page ? "is-active" : ""}" aria-label="Page ${page}" ${currentPage === page ? 'aria-current="page"' : ""}>${page}</button>`
      );
      previousPage = page;
    });
    return controls.join("");
  }

  function setupPagination(container, nav, {
    threshold = 6,
    pageSize = 6,
    predicate = () => true,
    reset = false,
  } = {}) {
    if (!container || !nav) return;
    let state = paginationStates.get(container);
    if (!state || reset) {
      state = { page: 1 };
      paginationStates.set(container, state);
    }

    const items = [...container.children];
    const matching = items.filter(predicate);
    const totalPages = Math.ceil(matching.length / pageSize);
    if (matching.length <= threshold) {
      items.forEach((item) => { item.hidden = !predicate(item); });
      nav.hidden = true;
      nav.replaceChildren();
      state.page = 1;
      return;
    }

    state.page = Math.min(Math.max(1, state.page), totalPages);
    nav.hidden = false;
    const start = (state.page - 1) * pageSize;
    const end = start + pageSize;
    matching.forEach((item, index) => {
      item.hidden = index < start || index >= end;
    });
    items.filter((item) => !predicate(item)).forEach((item) => { item.hidden = true; });

    nav.innerHTML = `
      <button type="button" data-page-action="prev" ${state.page === 1 ? "disabled" : ""} aria-label="Previous page">←</button>
      ${renderPaginationPages(totalPages, state.page)}
      <button type="button" data-page-action="next" ${state.page === totalPages ? "disabled" : ""} aria-label="Next page">→</button>`;
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-page], [data-page-action]");
    if (!button) return;
    const nav = button.closest(".pagination");
    const containerId = nav?.id === "history-pagination"
      ? "history-list"
      : nav?.id === "products-pagination"
          ? null
          : nav?.id === "doctors-pagination"
            ? "doctor-grid"
            : null;
    const container = containerId ? $("#" + containerId) : nav?.id === "products-pagination" ? $(".product-grid") : null;
    if (!container) return;
    const state = paginationStates.get(container);
    if (!state) return;
    if (button.dataset.page) state.page = Number(button.dataset.page);
    if (button.dataset.pageAction === "prev") state.page -= 1;
    if (button.dataset.pageAction === "next") state.page += 1;
    if (nav.id === "doctors-pagination") filterDoctors();
    else if (nav.id === "history-pagination") setupPagination(container, nav, { threshold: 6, pageSize: 6 });
    else setupPagination(container, nav, { threshold: 8, pageSize: 8 });
  });

  /* ---------------- skincare recommendation workflow ---------------- */
  const recommendationForm = $("#recommendation-form");
  if (recommendationForm) {
    const generateButton = $("#generate-recommendations");
    const skinTypeInputs = $$('input[name="skin-type"]', recommendationForm);
    const concernInputs = $$('input[name="skin-concern"]', recommendationForm);

    function updateRecommendationState() {
      generateButton.disabled = !skinTypeInputs.some((input) => input.checked) ||
        !concernInputs.some((input) => input.checked);
    }
    recommendationForm.addEventListener("change", updateRecommendationState);

    recommendationForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const skinType = skinTypeInputs.find((input) => input.checked)?.value;
      const concerns = concernInputs.filter((input) => input.checked).map((input) => input.value);
      if (!skinType || !concerns.length) return;

      const allergies = $("#recommendation-allergies").value.trim();
      const currentProducts = $("#recommendation-products").value.trim();
      const recommendations = [];
      if (concerns.includes("Dryness") || skinType === "Dry" || skinType === "Sensitive") {
        recommendations.push({
          icon: "🧴",
          name: "Barrier-support moisturizer",
          description: "Look for ceramides, glycerin, or hyaluronic acid. Apply to slightly damp skin.",
          usage: "Use morning and evening",
        });
      }
      if (concerns.includes("Acne") || skinType === "Oily" || skinType === "Combination") {
        recommendations.push({
          icon: "🫧",
          name: "Gentle gel cleanser",
          description: "Choose a mild, fragrance-free cleanser that does not leave the skin tight.",
          usage: "Use once or twice daily",
        });
      }
      if (concerns.includes("Dark spots") || concerns.includes("Wrinkles")) {
        recommendations.push({
          icon: "✨",
          name: "Even-tone serum",
          description: "Consider niacinamide or vitamin C. Patch test first and introduce one product at a time.",
          usage: "Use in the morning or evening as directed",
        });
      }
      if (concerns.includes("Redness") || skinType === "Sensitive") {
        recommendations.push({
          icon: "🌿",
          name: "Soothing fragrance-free formula",
          description: "Look for centella or colloidal oat, and avoid known irritants.",
          usage: "Apply after cleansing",
        });
      }
      recommendations.push({
        icon: "☀️",
        name: "Broad-spectrum SPF 30+",
        description: "Use a daily sunscreen suited to your skin type. Reapply outdoors according to the label.",
        usage: "Use every morning",
      });
      if (allergies) {
        recommendations.forEach((item) => {
          item.description += ` Avoid your noted sensitivity: ${allergies}.`;
        });
      }

      $("#recommendation-empty").hidden = true;
      const output = $("#recommendation-output");
      output.hidden = false;
      output.innerHTML = `
        <h3>Recommended for ${esc(skinType)} skin</h3>
        <p class="recommendation-summary">Concerns: ${esc(concerns.join(", "))}${currentProducts ? `<br />Current products: ${esc(currentProducts)}` : ""}</p>
        ${recommendations.slice(0, 5).map((item) => `
          <article class="recommendation-product">
            <span class="recommendation-product-icon">${item.icon}</span>
            <div><h4>${esc(item.name)}</h4><p>${esc(item.description)}</p><small>${esc(item.usage)}</small></div>
          </article>`).join("")}
        <p class="directory-disclaimer">This routine is general guidance, not a diagnosis or prescription. Stop use and seek professional advice if irritation occurs.</p>`;
      toast("Recommendations ready");
    });
  }

  /* ---------------- dermatologist directory search ---------------- */
  const doctorSearch = $("#doctor-search-input");
  const doctorLocation = $("#doctor-location");
  function filterDoctors(reset = false) {
    if (!doctorSearch || !doctorLocation) return;
    const query = doctorSearch.value.trim().toLowerCase();
    const location = doctorLocation.value;
    setupPagination(
      $("#doctor-grid"),
      $("#doctors-pagination"),
      {
        threshold: 6,
        pageSize: 6,
        reset,
        predicate: (card) => (
          (!query || card.dataset.search.includes(query)) &&
          (location === "Any" || card.dataset.location === location)
        ),
      }
    );
    const grid = $("#doctor-grid");
    if (grid.dataset.loaded) {
      $("#doctor-status").textContent = grid.querySelector(".doctor-card:not([hidden])") ? "" : "No matching doctors.";
    }
  }
  doctorSearch?.addEventListener("input", () => filterDoctors(true));
  doctorLocation?.addEventListener("change", () => filterDoctors(true));

  function clinicWebsiteUrl(value) {
    if (!value) return null;
    try {
      const url = new URL(value);
      if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
        return url.href;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function loadDoctors() {
    const grid = $("#doctor-grid");
    const status = $("#doctor-status");
    grid.innerHTML = skeletonHTML("doctor", 6);
    grid.setAttribute("aria-busy", "true");
    status.textContent = "";
    try {
      const response = await fetch("/api/doctors");
      if (!response.ok) throw new Error("Directory unavailable");
      const doctors = await response.json();
      grid.replaceChildren();
      grid.removeAttribute("aria-busy");
      const towns = new Map();
      for (const doctor of doctors) {
        const card = $("#doctor-card-template").content.firstElementChild.cloneNode(true);
        const location = [doctor.city, doctor.township].filter(Boolean).join(" / ");
        towns.set(location, location);
        card.dataset.location = location;
        card.dataset.search = [doctor.display_name, doctor.specialties, doctor.address, location, doctor.clinic_name].join(" ").toLowerCase();
        card.querySelector("h3").textContent = doctor.display_name;
        const avatar = card.querySelector(".doctor-avatar");
        if (avatar) avatar.textContent = initialsFor(String(doctor.display_name || "").replace(/^dr\.?\s+/i, "") || "Dr");
        card.querySelector(".doctor-profile p").textContent = doctor.specialties;
        card.querySelector(".doctor-meta").textContent = location;
        card.querySelector(".doctor-clinic strong").textContent = doctor.clinic_name;
        card.querySelector(".doctor-clinic span").textContent = doctor.address;
        const actions = card.querySelector(".doctor-actions");
        const call = actions.querySelector(".doctor-call");
        const phone = doctor.phone?.replace(/[\s().-]/g, "");
        if (/^\+?\d+(?:;ext=\d+)?$/i.test(phone)) call.href = `tel:${phone}`;
        else call.remove();
        const email = actions.querySelector(".doctor-email");
        const recipient = doctor.clinic_email?.trim();
        if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(recipient)) {
          email.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipient)}`;
        } else email.remove();
        const website = actions.querySelector(".doctor-website");
        const websiteUrl = clinicWebsiteUrl(doctor.clinic_website);
        if (websiteUrl) website.href = websiteUrl;
        else website.remove();
        if (!actions.childElementCount) {
          actions.remove();
        }
        grid.append(card);
      }
      for (const [town, label] of towns) doctorLocation.add(new Option(label, town));
      refreshAnimatedDropdown(doctorLocation);
      grid.dataset.loaded = "true";
      filterDoctors(true);
    } catch {
      grid.replaceChildren();
      grid.removeAttribute("aria-busy");
      status.textContent = "Could not load the directory. Refresh to try again.";
    }
  }

  /* ---------------- product detail modal ---------------- */
  const PRODUCTS = {
    hydra: {
      emoji: "🧴", name: "Hydra Barrier Cream", price: "$24.00", match: "92% match",
      stars: "★★★★★", rating: "4.8", count: "1,284 reviews",
      desc: "Ceramide-rich cream for dry, compromised barriers. Recommended after scans that find dryness or flaking.",
      reviews: [
        { init: "SA", name: "Su Su Aung", stars: "5.0", text: "Cleared up the dry patches on my cheeks in about a week. Matches what my scan recommended.", meta: "Nov 6 · Facial scan user" },
        { init: "MK", name: "Min Khant", stars: "4.5", text: "Rich texture, great for night use. A bit heavy in humid weather during the day.", meta: "Nov 3 · Body scan user" },
        { init: "TZ", name: "Thiri Zin", stars: "5.0", text: "My hydration score went from 61% to 78% in three weeks of using this.", meta: "Oct 30 · Verified buyer" },
      ],
    },
    spf: {
      emoji: "☀️", name: "Mineral SPF 50", price: "$18.50", match: "90% match",
      stars: "★★★★★", rating: "4.9", count: "2,041 reviews",
      desc: "Lightweight daily sunscreen with zinc oxide. No white cast, no sting around the eyes.",
      reviews: [
        { init: "AL", name: "Aung Lwin", stars: "5.0", text: "Finally an SPF that doesn't pill under moisturizer. I wear it every morning.", meta: "Nov 7 · Verified buyer" },
        { init: "NM", name: "Nang Moe", stars: "4.8", text: "No white cast on medium skin tones. Slight shine by midday but nothing major.", meta: "Oct 28 · Facial scan user" },
      ],
    },
    gel: {
      emoji: "🫧", name: "Gentle Gel Cleanser", price: "$14.00", match: "87% match",
      stars: "★★★★☆", rating: "4.6", count: "876 reviews",
      desc: "pH-balanced gel cleanser that removes sunscreen without stripping sensitive skin.",
      reviews: [
        { init: "KH", name: "Kyaw Htet", stars: "4.5", text: "Very gentle, doesn't foam much, but my skin feels clean and calm.", meta: "Nov 1 · Sensitive skin" },
        { init: "EW", name: "Ei Wai", stars: "4.7", text: "Took off my SPF 50 in one wash. No tight feeling afterwards.", meta: "Oct 22 · Verified buyer" },
      ],
    },
    calm: {
      emoji: "🌿", name: "Calm Soothing Gel", price: "$16.00", match: "84% match",
      stars: "★★★★☆", rating: "4.7", count: "654 reviews",
      desc: "Centella gel for irritated or rash-prone areas. Cooling and fragrance-free.",
      reviews: [
        { init: "SM", name: "Su Myat", stars: "5.0", text: "The rash on my arm from my body scan calmed down in four days.", meta: "Nov 5 · Body scan user" },
        { init: "HN", name: "Hnin Hnin", stars: "4.4", text: "Soothing and light, but the tube runs out fast if you use it on large areas.", meta: "Oct 19 · Verified buyer" },
      ],
    },
  };

  const pmOverlay = $("#product-modal");
  let pmCurrent = null;
  let pmRating = 0;
  const productCatalogById = new Map();
  const productCatalogReviews = new Map();
  const productCategoryEmoji = (category = "") => {
    const value = category.toLowerCase();
    if (value.includes("moist")) return "🧴";
    if (value.includes("toner")) return "💧";
    if (value.includes("wash") || value.includes("clean")) return "🫧";
    if (value.includes("sun") || value.includes("spf")) return "☀️";
    if (value.includes("serum")) return "✨";
    if (value.includes("eye")) return "🌿";
    return "🧴";
  };

  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const REVIEW_FLAG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/></svg>';
  function reviewReportButtonHTML(r) {
    const label = r.reported ? "Reported" : "Report";
    const aria = r.reported ? `You reported ${r.name}'s review` : `Report ${r.name}'s review`;
    return `<button type="button" class="review-report-btn" data-review-report="${esc(String(r.id))}"
      aria-label="${esc(aria)}"${r.reported ? " disabled" : ""}>${REVIEW_FLAG_ICON}<span>${label}</span></button>`;
  }

  function renderPmReviews(p) {
    const reviews = Array.isArray(p.reviews) ? p.reviews : [];
    $("#pm-review-list").innerHTML = reviews.length ? reviews.map((r) => `
      <article class="card review-card">
        <span class="avatar avatar-sm">${esc(r.init)}</span>
        <div class="review-body">
          <strong>${esc(r.name)}</strong> <span class="pill pill-soft">★ ${esc(r.stars)}</span>
          <p>“${esc(r.text)}”</p>
          <div class="review-foot">
            <small>${esc(r.meta)}</small>
            ${r.canReport ? reviewReportButtonHTML(r) : ""}
          </div>
        </div>
      </article>`).join("") : '<p class="lede">No community reviews yet. Be the first to review this product.</p>';
  }

  let productReviewRequestId = 0;
  async function loadProductReviews(productId) {
    const requestId = ++productReviewRequestId;
    $("#pm-count").textContent = "Loading reviews…";
    if (!(productCatalogReviews.get(String(productId)) || []).length) {
      $("#pm-review-list").innerHTML = skeletonHTML("review", 3);
    }
    try {
      const token = auth.storage.getItem("skinwise.access_token");
      const response = await fetch(productApiUrl(`/api/products/${encodeURIComponent(productId)}/reviews`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.detail || "Product reviews are temporarily unavailable.");
      if (requestId !== productReviewRequestId || String(pmCurrent) !== String(productId)) return;

      const average = Number(result.average_rating) || 0;
      const roundedStars = Math.max(0, Math.min(5, Math.round(average)));
      $("#pm-stars").textContent = `${"★".repeat(roundedStars)}${"☆".repeat(5 - roundedStars)} ${average.toFixed(1)}`;
      const count = Number(result.review_count) || 0;
      $("#pm-count").textContent = `${count} ${count === 1 ? "rating" : "ratings"}`;
      const reviews = (Array.isArray(result.reviews) ? result.reviews : []).map((review) => {
        const date = review.created_at ? new Date(review.created_at).toLocaleDateString() : "Recently";
        const pending = review.status === "pending" ? " · Pending moderation" : "";
        return {
          id: review.review_id,
          // Only other people's public reviews can be reported.
          canReport: !review.is_own && review.status === "approved" && review.review_id != null,
          reported: Boolean(review.reported_by_me),
          init: initialsFor(String(review.reviewer_name || "User")),
          name: String(review.reviewer_name || "User"),
          stars: `${Number(review.rating) || 0}/5`,
          text: String(review.review_text || "Rated this product without a written comment."),
          meta: `${review.is_own ? "You · " : ""}${date}${pending}`,
        };
      });
      productCatalogReviews.set(String(productId), reviews);
      renderPmReviews({ reviews });
      observeReviews();
    } catch (error) {
      if (requestId !== productReviewRequestId) return;
      $("#pm-stars").textContent = "☆☆☆☆☆ 0.0";
      $("#pm-count").textContent = "Reviews unavailable";
      $("#pm-review-list").innerHTML = `<p class="lede">${esc(error.message || "Community reviews could not be loaded.")}</p>`;
    }
  }

  const pmInfo = document.querySelector(".pm-info");
  const pmToggle = $("#pm-collapse-toggle");
  const pmToggleText = $("#pm-toggle-text");
  function setPmCollapsed(collapsed) {
    pmInfo.classList.toggle("is-collapsed", collapsed);
    pmToggle.setAttribute("aria-expanded", String(!collapsed));
    pmToggleText.textContent = collapsed ? "Show details" : "Hide details";
  }
  pmToggle.addEventListener("click", () => setPmCollapsed(!pmInfo.classList.contains("is-collapsed")));

  const reviewScroller = document.querySelector(".pm-reviews");
  const revealIO = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add("in-view"); revealIO.unobserve(en.target); }
    });
  }, { root: reviewScroller, threshold: 0.12 });
  function observeReviews() {
    $$("#pm-review-list .review-card").forEach((c) => { if (!c.classList.contains("in-view")) revealIO.observe(c); });
  }

  /* ---------------- report a community review ---------------- */
  const reviewReportDialog = $("#review-report-dialog");
  const reviewReportForm = $(".rr-form", reviewReportDialog);
  const reviewReportSubmit = $("[data-rr-submit]", reviewReportDialog);
  const reviewReportError = $("[data-rr-error]", reviewReportDialog);
  let reviewReportTarget = null;

  function findCachedReview(reviewId) {
    for (const reviews of productCatalogReviews.values()) {
      const match = reviews.find((r) => String(r.id) === String(reviewId));
      if (match) return match;
    }
    return null;
  }

  function markReviewReported(reviewId) {
    const cached = findCachedReview(reviewId);
    if (cached) cached.reported = true;
    $$(`#pm-review-list [data-review-report="${CSS.escape(String(reviewId))}"]`).forEach((button) => {
      button.disabled = true;
      button.setAttribute("aria-label", "You reported this review");
      $("span", button).textContent = "Reported";
    });
  }

  function setReviewReportStep(step) {
    reviewReportForm.hidden = step !== "form";
    $("[data-rr-done]", reviewReportDialog).hidden = step !== "done";
  }

  function closeReviewReport() {
    if (reviewReportDialog.open) reviewReportDialog.close();
  }

  function openReviewReport(button) {
    const review = findCachedReview(button.dataset.reviewReport);
    reviewReportTarget = button.dataset.reviewReport;
    reviewReportForm.reset();
    reviewReportSubmit.disabled = true;
    reviewReportSubmit.classList.remove("is-loading");
    reviewReportError.hidden = true;
    $("[data-rr-author]", reviewReportDialog).textContent = review ? review.name : "this user";
    $("[data-rr-quote]", reviewReportDialog).textContent = review ? review.text : "";
    setReviewReportStep("form");
    reviewReportDialog.showModal();
    $('input[name="rr-reason"]', reviewReportDialog).focus();
  }

  $("#pm-review-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-review-report]");
    if (button && !button.disabled) openReviewReport(button);
  });
  reviewReportForm.addEventListener("change", () => {
    reviewReportSubmit.disabled = !$('input[name="rr-reason"]:checked', reviewReportForm);
  });
  $$("[data-rr-close]", reviewReportDialog).forEach((button) => button.addEventListener("click", closeReviewReport));
  // A click on the backdrop lands on the <dialog> element itself.
  reviewReportDialog.addEventListener("click", (event) => {
    if (event.target === reviewReportDialog) closeReviewReport();
  });

  reviewReportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const reason = $('input[name="rr-reason"]:checked', reviewReportForm)?.value;
    if (!reason || !reviewReportTarget) return;
    const reviewId = reviewReportTarget;
    reviewReportSubmit.disabled = true;
    reviewReportSubmit.classList.add("is-loading");
    reviewReportError.hidden = true;
    try {
      const token = auth.storage.getItem("skinwise.access_token");
      const response = await fetch(productApiUrl(`/api/me/reviews/${encodeURIComponent(reviewId)}/report`), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reason, details: $("#rr-details").value.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409) {
        markReviewReported(reviewId);
        closeReviewReport();
        toast(result?.detail || "You already reported this review.");
        return;
      }
      if (!response.ok) throw new Error(result?.detail || "Your report could not be sent. Please try again.");
      markReviewReported(reviewId);
      setReviewReportStep("done");
      $("[data-rr-done] button", reviewReportDialog).focus();
    } catch (error) {
      reviewReportError.textContent = error.message || "Your report could not be sent. Please try again.";
      reviewReportError.hidden = false;
      reviewReportSubmit.disabled = false;
    } finally {
      reviewReportSubmit.classList.remove("is-loading");
    }
  });

  function openProduct(id) {
    const catalogProduct = productCatalogById.get(String(id));
    const p = catalogProduct ? {
      emoji: productCategoryEmoji(catalogProduct.category),
      name: catalogProduct.product_name,
      price: "Informational catalog item",
      match: "Sample catalog item",
      stars: "☆☆☆☆☆",
      rating: "0.0",
      count: "Loading reviews…",
      desc: catalogProduct.description || catalogProduct.ingredients || "No additional catalog details are listed.",
      reviews: productCatalogReviews.get(String(id)) || [],
    } : PRODUCTS[id];
    if (!p) return;
    pmCurrent = id;
    pmRating = 0;
    $("#pm-emoji").textContent = p.emoji;
    const productImage = $("#pm-product-image");
    const productImageUrl = safeProductImageUrl(catalogProduct?.image_path);
    productImage.alt = catalogProduct?.product_name ? `${catalogProduct.product_name} product image` : "";
    productImage.hidden = !productImageUrl;
    $("#pm-emoji").hidden = Boolean(productImageUrl);
    productImage.onerror = () => {
      productImage.hidden = true;
      $("#pm-emoji").hidden = false;
    };
    if (productImageUrl) productImage.src = productImageUrl;
    else productImage.removeAttribute("src");
    $("#pm-match").textContent = p.match;
    $("#pm-name").textContent = p.name;
    $("#pm-price").textContent = p.price;
    $("#pm-desc").textContent = p.desc;
    $("#pm-stars").innerHTML = `${p.stars} <em>${esc(p.rating)}</em>`;
    $("#pm-count").textContent = p.count;
    $("#pm-text").value = "";
    $$("#pm-star-input button").forEach((b) => b.classList.remove("lit"));
    renderPmReviews(p);
    setPmCollapsed(false);
    pmOverlay.classList.add("is-open");
    pmOverlay.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    observeReviews();
    if (catalogProduct) loadProductReviews(id);
  }

  function closeProduct() {
    pmOverlay.classList.remove("is-open");
    pmOverlay.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  document.addEventListener("click", (e) => {
    const opener = e.target.closest("[data-open-product]");
    if (opener) openProduct(opener.dataset.openProduct);
  });

  const productCategoryGrid = $("#product-category-grid");
  const productGrid = $("#product-grid");
  const productCatalogStatus = $("#product-catalog-status");
  const productEmptyState = $("#product-empty-state");
  const productSearchClear = $("#product-search-clear");
  const productIngredientSearch = $("#product-ingredient-search");
  const productApiBase = (() => {
    const configuredBase = window.SKINWISE_API_BASE_URL;
    if (typeof configuredBase === "string" && configuredBase.trim()) {
      return configuredBase.trim().replace(/\/+$/, "");
    }
    const isLocalHost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
    if (window.location.protocol === "http:" && isLocalHost && window.location.port && window.location.port !== "8000") {
      return `${window.location.protocol}//${window.location.hostname}:8000`;
    }
    return "";
  })();
  const productApiUrl = (path) => `${productApiBase}${path}`;
  let activeProductCategoryId = null;
  let productCategoryRequestId = 0;
  let productCatalog = [];

  // Canonical ingredient tags (ingredient_catalog.py via /api/ingredient-tags).
  // Scan-result ingredients link to the Product Guide through these search
  // terms, so "Ceramides" also finds "Ceramide NP" and "BHA" finds salicylic acid.
  const ingredientKey = (value) => String(value || "").toLocaleLowerCase().replace(/[\s\-_]+/g, " ").trim();
  let ingredientTags = [];
  let ingredientTagsRequest = null;
  const linkedIngredientTerms = new Map();

  function loadIngredientTags() {
    if (!ingredientTagsRequest) {
      ingredientTagsRequest = fetch(productApiUrl("/api/ingredient-tags"), { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : { ingredients: [] }))
        .then((result) => {
          ingredientTags = Array.isArray(result.ingredients) ? result.ingredients : [];
          if (currentView === "products") renderFilteredProducts();
        })
        .catch(() => { ingredientTagsRequest = null; });
    }
    return ingredientTagsRequest;
  }

  function ingredientEntryFor(value) {
    const key = ingredientKey(value);
    if (!key) return null;
    const tag = ingredientTags.find((entry) => [entry.tag, entry.name, ...(entry.search_terms || [])]
      .some((alias) => ingredientKey(alias) === key));
    if (tag) return { name: tag.name, terms: tag.search_terms || [tag.name] };
    const linked = linkedIngredientTerms.get(key);
    return linked || null;
  }

  function ingredientTermPattern(term) {
    const parts = ingredientKey(term).split(" ").filter(Boolean)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return parts.length ? new RegExp(`(^|[^a-z0-9])${parts.join("[\\s\\-_]*")}`, "i") : null;
  }

  function productMatchesIngredient(product, terms) {
    const text = [product.product_name, product.ingredients, product.key_ingredients]
      .filter(Boolean).join(" ");
    return terms.some((term) => ingredientTermPattern(term)?.test(text));
  }

  function formatKeyIngredients(value) {
    if (typeof value !== "string" || !value.trim().startsWith("[")) return value || "";
    try {
      const list = JSON.parse(value);
      return Array.isArray(list) ? list.filter(Boolean).join(", ") : value;
    } catch {
      return value;
    }
  }

  function openProductGuideForIngredient(recommendation) {
    const name = String(recommendation?.ingredient || "").trim();
    if (!name) return;
    const terms = Array.isArray(recommendation.search_terms) && recommendation.search_terms.length
      ? recommendation.search_terms.map(String) : [name];
    linkedIngredientTerms.set(ingredientKey(name), { name, terms });
    const openDetail = document.querySelector("#history-detail:not([hidden]) [data-close-history-detail]");
    if (openDetail) openDetail.click();
    productIngredientSearch.value = name;
    activeProductCategoryId = "all";
    switchView("products");
  }

  function createIngredientCard(recommendation, fallbackName) {
    const card = document.createElement("article");
    card.className = "analysis-product";
    const content = document.createElement("div");
    content.className = "analysis-product-content";
    const category = document.createElement("span");
    category.textContent = "Ingredient";
    const name = document.createElement("h4");
    name.textContent = String(recommendation.ingredient || fallbackName);
    const description = document.createElement("p");
    description.textContent = String(recommendation.why || "General ingredient information.");
    content.append(category, name, description);
    card.append(content);
    if (String(recommendation.ingredient || "").trim()) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "analysis-product-link";
      link.textContent = "Find in Product Guide";
      link.setAttribute("aria-label", `Find products with ${recommendation.ingredient} in the Product Guide`);
      link.addEventListener("click", () => openProductGuideForIngredient(recommendation));
      card.append(link);
    }
    return card;
  }

  function productApiError(response, result, section) {
    if (response.status === 404) {
      return new Error(
        "The Product guide API route was not found. Restart or update the Skinwise backend serving this page, then reload."
      );
    }
    return new Error(result?.detail || `${section} are temporarily unavailable.`);
  }

  function safeProductImageUrl(value) {
    if (typeof value !== "string" || !value.trim()) return "";
    try {
      const url = new URL(value.trim(), document.baseURI);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
        ? url.href
        : "";
    } catch {
      return "";
    }
  }

  // Animated loading state for the product grid: a filling pump bottle in the
  // status line and skeleton cards shaped like the real product cards.
  const productLoadMinMs = 450;
  const productMotionOk = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const waitForProductLoader = (startedAt) => new Promise((resolve) => {
    setTimeout(resolve, productMotionOk ? Math.max(0, productLoadMinMs - (performance.now() - startedAt)) : 0);
  });

  function showProductLoading(label) {
    productCatalogStatus.classList.add("is-loading");
    productCatalogStatus.innerHTML = `
      <span class="catalog-loader" aria-hidden="true">
        <svg viewBox="0 0 32 40" fill="none">
          <defs><clipPath id="catalog-loader-clip"><rect x="7" y="14" width="18" height="23" rx="5"/></clipPath></defs>
          <g clip-path="url(#catalog-loader-clip)">
            <g class="catalog-loader-liquid">
              <path class="catalog-loader-wave catalog-loader-wave--back" d="M-32 6c4-3 8-3 12 0s8 3 12 0 8-3 12 0 8 3 12 0 8-3 12 0 8 3 12 0 8-3 12 0V40H-32Z"/>
              <path class="catalog-loader-wave" d="M-32 6c4 3 8 3 12 0s8-3 12 0 8 3 12 0 8-3 12 0 8 3 12 0 8-3 12 0 8 3 12 0V40H-32Z"/>
            </g>
          </g>
          <rect x="7" y="14" width="18" height="23" rx="5" stroke="currentColor" stroke-width="2"/>
          <path d="M12.5 14v-3.5h7V14M16 10.5V6h6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span class="catalog-loader-bubble"></span><span class="catalog-loader-bubble"></span><span class="catalog-loader-bubble"></span>
      </span>
      <span class="catalog-loading-text"></span>
      <span class="catalog-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span>`;
    productCatalogStatus.querySelector(".catalog-loading-text").textContent = label;

    if (productGrid.classList.contains("is-loading")) return; // skeleton cards already showing
    productGrid.classList.add("is-loading");
    productGrid.setAttribute("aria-busy", "true");
    const skeletons = Array.from({ length: 8 }, (_, index) => {
      const card = document.createElement("div");
      card.className = "product-skeleton";
      card.setAttribute("aria-hidden", "true");
      card.style.setProperty("--i", index);
      card.innerHTML = `
        <div class="ps-visual"><span class="ps-ring"></span><span class="ps-bottle"></span><span class="ps-shadow"></span></div>
        <span class="ps-line ps-pill"></span>
        <span class="ps-line ps-title"></span>
        <span class="ps-line ps-title ps-short"></span>
        <span class="ps-line ps-text"></span>
        <span class="ps-line ps-text ps-short"></span>
        <div class="ps-foot"><span class="ps-line"></span><span class="ps-line"></span></div>`;
      return card;
    });
    productGrid.replaceChildren(...skeletons);
  }

  function endProductLoading() {
    const wasLoading = productGrid.classList.contains("is-loading");
    productCatalogStatus.classList.remove("is-loading");
    productGrid.classList.remove("is-loading");
    productGrid.removeAttribute("aria-busy");
    return wasLoading;
  }

  function renderProductResults(products) {
    const arriving = endProductLoading();
    productCatalogById.clear();
    productGrid.replaceChildren();
    productEmptyState.hidden = products.length > 0;
    products.forEach((product, index) => {
      productCatalogById.set(String(product.product_id), product);
      const card = document.createElement("article");
      card.className = "card product-card";
      if (arriving && productMotionOk) {
        card.classList.add("is-arriving");
        card.style.setProperty("--i", index % 8);
        card.addEventListener("animationend", () => card.classList.remove("is-arriving"), { once: true });
      }
      card.dataset.openProduct = String(product.product_id);
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `View details for ${product.product_name}`);
      const emoji = document.createElement("span");
      emoji.className = "product-emoji";
      emoji.textContent = productCategoryEmoji(product.category);
      const visual = document.createElement("div");
      visual.className = "product-visual";
      visual.append(emoji);
      const imageUrl = safeProductImageUrl(product.image_path);
      if (imageUrl) {
        const image = document.createElement("img");
        image.className = "product-photo";
        image.src = imageUrl;
        image.alt = product.product_name ? `${product.product_name} product image` : "Product image";
        image.loading = "lazy";
        image.addEventListener("error", () => { image.hidden = true; }, { once: true });
        visual.append(image);
      }
      const category = document.createElement("span");
      category.className = "pill pill-match";
      category.textContent = product.category || "Sample product";
      const title = document.createElement("h3");
      title.textContent = product.product_name || "Sample product";
      const description = document.createElement("p");
      description.textContent = product.description || "Open for informational catalog details.";
      const footer = document.createElement("div");
      footer.className = "product-foot";
      const brand = document.createElement("span");
      brand.className = "rec-stars";
      brand.textContent = product.brand || "Sample catalog";
      const details = document.createElement("strong");
      details.textContent = "View details";
      footer.append(brand, details);
      card.append(visual, category, title, description, footer);
      productGrid.append(card);
    });
    setupPagination(productGrid, $("#products-pagination"), {
      threshold: 8, pageSize: 8, reset: true,
    });
  }

  function renderFilteredProducts() {
    const query = productIngredientSearch.value.trim().toLocaleLowerCase();
    productSearchClear.hidden = !query;
    // A known ingredient (or alias) matches every name products use for it.
    const ingredientMatch = query ? ingredientEntryFor(query) : null;
    const filtered = productCatalog.filter((product) => {
      const categoryMatches = activeProductCategoryId === "all"
        || String(product.category_id) === activeProductCategoryId;
      const searchable = [
        product.product_name, product.category, product.description,
        product.ingredients, product.key_ingredients, product.brand,
      ].filter(Boolean).join(" ").toLocaleLowerCase();
      return categoryMatches && (!query || searchable.includes(query)
        || Boolean(ingredientMatch && productMatchesIngredient(product, ingredientMatch.terms)));
    });
    const emptyTitle = productEmptyState.querySelector("strong");
    const emptyText = productEmptyState.querySelector("p");
    if (ingredientMatch && !filtered.length) {
      emptyTitle.textContent = `No products yet for ${ingredientMatch.name}`;
      emptyText.textContent = "The guide has no products with this ingredient yet. Reset the filters to browse everything, or check back later.";
    } else {
      emptyTitle.textContent = "No matching products";
      emptyText.textContent = "Try another search or category, or reset your filters to browse the full guide.";
    }
    renderProductResults(filtered);
    const categoryLabel = activeProductCategoryId === "all"
      ? "all categories"
      : productCategoryGrid.querySelector(`[data-product-category="${CSS.escape(activeProductCategoryId || "")}"] strong`)?.textContent || "this category";
    productCatalogStatus.textContent = filtered.length
      ? `${filtered.length} ${filtered.length === 1 ? "product" : "products"} in ${categoryLabel}${query ? ` matching “${productIngredientSearch.value.trim()}”` : ""}. Informational only; not medical advice.`
      : "";
    productCategoryGrid.querySelectorAll("[data-product-category]").forEach((button) => {
      const active = button.dataset.productCategory === (activeProductCategoryId || "all");
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  productCategoryGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-product-category]");
    if (button) {
      activeProductCategoryId = button.dataset.productCategory;
      renderFilteredProducts();
    }
  });
  productIngredientSearch.addEventListener("input", () => {
    renderFilteredProducts();
  });
  productSearchClear.addEventListener("click", () => {
    productIngredientSearch.value = "";
    productIngredientSearch.focus();
    renderFilteredProducts();
  });
  $("#product-reset-filters").addEventListener("click", () => {
    productIngredientSearch.value = "";
    activeProductCategoryId = "all";
    renderFilteredProducts();
    productIngredientSearch.focus();
  });
  productGrid.addEventListener("keydown", (event) => {
    const card = event.target.closest("[data-open-product]");
    if (card && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openProduct(card.dataset.openProduct);
    }
  });

  async function loadProductCategories({ quiet = false } = {}) {
    const requestId = ++productCategoryRequestId;
    loadIngredientTags();
    if (!quiet) {
      productCategoryGrid.innerHTML = skeletonHTML("chip", 6);
      showProductLoading("Loading product categories");
    }
    try {
      const response = await fetch(productApiUrl("/api/product-categories"), { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw productApiError(response, result, "Product categories");
      if (requestId !== productCategoryRequestId) return;
      const categories = Array.isArray(result.categories) ? result.categories : [];
      productCategoryGrid.replaceChildren();
      const allButton = document.createElement("button");
      allButton.type = "button";
      allButton.className = "product-category-card is-active";
      allButton.dataset.productCategory = "all";
      allButton.setAttribute("aria-pressed", "true");
      allButton.innerHTML = "<strong>All</strong>";
      productCategoryGrid.append(allButton);
      const uniqueCategories = new Map();
      categories.forEach((category) => {
        const key = String(category.category_name || "").trim().toLocaleLowerCase();
        if (!key || uniqueCategories.has(key)) return;
        uniqueCategories.set(key, category);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "product-category-card";
        button.dataset.productCategory = String(category.category_id);
        button.setAttribute("aria-pressed", "false");
        const name = document.createElement("strong");
        name.textContent = category.category_name;
        const count = document.createElement("small");
        if (category.product_count !== undefined && category.product_count !== null) {
          const productCount = Number(category.product_count) || 0;
          count.textContent = `${productCount} sample ${productCount === 1 ? "item" : "items"}`;
        } else {
          count.textContent = "Browse products";
        }
        button.append(name, count);
        productCategoryGrid.append(button);
      });
      if (!quiet) showProductLoading("Loading the product guide");
      const startedAt = performance.now();
      const responses = await Promise.all([...uniqueCategories.values()].map(async (category) => {
        const response = await fetch(productApiUrl(`/api/products?category_id=${encodeURIComponent(category.category_id)}`), { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw productApiError(response, result, "Products");
        return (Array.isArray(result.products) ? result.products : []).map((product) => ({
          ...product,
          category_id: category.category_id,
          key_ingredients: formatKeyIngredients(product.key_ingredients) || product.ingredients || "",
        }));
      }));
      if (!quiet) await waitForProductLoader(startedAt);
      if (requestId !== productCategoryRequestId) return;
      productCatalog = responses.flat();
      const categoryStillExists = [...uniqueCategories.values()].some((category) => String(category.category_id) === activeProductCategoryId);
      if (!categoryStillExists) activeProductCategoryId = "all";
      renderFilteredProducts();
    } catch (error) {
      if (requestId !== productCategoryRequestId) return;
      if (quiet) return;
      endProductLoading();
      productCategoryGrid.replaceChildren();
      productGrid.replaceChildren();
      productEmptyState.hidden = true;
      productCatalogStatus.textContent = error.message || "Product categories are temporarily unavailable.";
    }
  }
  window.addEventListener("focus", () => {
    if (currentView === "products") loadProductCategories({ quiet: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && currentView === "products") loadProductCategories({ quiet: true });
  });
  setInterval(() => {
    if (!document.hidden && currentView === "products") loadProductCategories({ quiet: true });
  }, 30000);
  pmOverlay.addEventListener("click", (e) => { if (e.target === pmOverlay) closeProduct(); });

  const pmStars = $("#pm-star-input");
  pmStars.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-star]");
    if (!btn) return;
    pmRating = +btn.dataset.star;
    btn.classList.remove("pop");
    void btn.offsetWidth;
    btn.classList.add("pop");
    $$("button", pmStars).forEach((b, i) => {
      b.classList.toggle("lit", i < pmRating);
      if (i < pmRating) gsap.fromTo(b, { scale: 0.6, rotate: -20 }, { scale: 1, rotate: 0, duration: 0.4, delay: i * 0.05, ease: "back.out(3)", clearProps: "transform" });
    });
  });
  pmStars.addEventListener("mouseover", (e) => {
    const btn = e.target.closest("[data-star]");
    if (btn) $$("button", pmStars).forEach((b, i) => b.classList.toggle("lit", i < +btn.dataset.star));
  });
  pmStars.addEventListener("mouseleave", () => {
    $$("button", pmStars).forEach((b, i) => b.classList.toggle("lit", i < pmRating));
  });
  // Peek-Rating style: the stars rise in a wave toward the pointer as it moves across them.
  pmStars.addEventListener("pointermove", (e) => {
    const sigma = 34;
    $$("button", pmStars).forEach((b) => {
      const r = b.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const lift = 10 * Math.exp(-(dx * dx) / (2 * sigma * sigma));
      b.style.transform = `translateY(${-lift}px) scale(${1 + lift / 60})`;
    });
  });
  pmStars.addEventListener("pointerleave", () => {
    $$("button", pmStars).forEach((b) => { b.style.transform = ""; });
  });

  $("#pm-submit").addEventListener("click", async () => {
    if (!pmCurrent) return;
    if (!pmRating) { toast("Pick a star rating first"); return; }
    const text = $("#pm-text").value.trim();
    const review = {
      init: initials, name: displayName, stars: pmRating.toFixed(1),
      text: text || "Rated this product without a written comment.", meta: "Just now · You",
    };
    if (productCatalogById.has(String(pmCurrent))) {
      const submitButton = $("#pm-submit");
      submitButton.disabled = true;
      try {
        const token = auth.storage.getItem("skinwise.access_token");
        const response = await fetch(productApiUrl(`/api/products/${encodeURIComponent(pmCurrent)}/reviews`), {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ rating: pmRating, review_text: text }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result?.detail || "Your review could not be submitted.");
        $("#pm-text").value = "";
        pmRating = 0;
        $$("#pm-star-input button").forEach((b) => { b.classList.remove("lit"); b.style.transform = ""; });
        await loadProductReviews(pmCurrent);
        toast("Your review was published.");
      } catch (error) {
        toast(error.message || "Your review could not be submitted.");
      } finally {
        submitButton.disabled = false;
      }
      return;
    } else {
      PRODUCTS[pmCurrent].reviews.unshift(review);
      renderPmReviews(PRODUCTS[pmCurrent]);
    }
    $("#pm-text").value = "";
    pmRating = 0;
    $$("#pm-star-input button").forEach((b) => { b.classList.remove("lit"); b.style.transform = ""; });
    observeReviews();
    gsap.fromTo("#pm-review-list .review-card:first-child", { scale: 0.94 }, { scale: 1, duration: 0.5, ease: "back.out(2.4)", clearProps: "transform" });
    toast("Review submitted (demo) ✓");
  });

  /* ---------------- AI analysis flow ---------------- */
  const stepIds = ["step-category", "step-upload", "step-processing", "step-result"];
  const scanFlow = $("#scan-flow");
  const scanPhaseViewport = $("#scan-phase-viewport");
  let scanMode = "skincare";
  let scanModeChosen = false;
  // Photo and suggested scan behind the "doesn't match your scan" card.
  let areaMismatchFile = null;
  let areaMismatchSuggestion = null;
  const scanModeCards = $$(".scan-mode-card");
  let scanStepIndex = 0;
  let stepTween = null;
  let processingTL = null;
  let selectedImage = null;
  let predictionResult = null;
  let imagePreviewUrl = null;
  let uploadController = null;
  let activeHistoryEntryId = null;
  let historyReturnParentId = null;
  let activeHistoryFollowUpIndex = 0;
  const analysisProductCarousel = $("#analysis-product-carousel");
  const analysisProductTrack = $("#analysis-products");
  const analysisProductPagination = $("#analysis-products-pagination");
  const previousProductButton = $("#analysis-products-previous");
  const nextProductButton = $("#analysis-products-next");
  const getAnalysisProductsPerPage = () => window.matchMedia("(max-width: 520px)").matches
    ? 1
    : window.matchMedia("(max-width: 900px)").matches ? 2 : 3;
  let analysisProductsPerPage = getAnalysisProductsPerPage();
  let activeProductPage = 0;

  function getAnalysisProductPageStarts(productCount) {
    const pageCount = Math.ceil(productCount / analysisProductsPerPage);
    const lastPageStart = Math.max(0, productCount - analysisProductsPerPage);
    return Array.from({ length: pageCount }, (_, page) =>
      Math.min(page * analysisProductsPerPage, lastPageStart)
    );
  }

  function updateAnalysisProductControls() {
    const cards = $$(".analysis-product", analysisProductTrack);
    if (!cards.length) {
      activeProductPage = 0;
      previousProductButton.disabled = true;
      nextProductButton.disabled = true;
      return;
    }

    const trackLeft = analysisProductTrack.getBoundingClientRect().left;
    const pageStarts = getAnalysisProductPageStarts(cards.length);
    activeProductPage = pageStarts.reduce((nearestPage, startIndex, page) => {
      const nearestCard = cards[pageStarts[nearestPage]];
      const card = cards[startIndex];
      return Math.abs(card.getBoundingClientRect().left - trackLeft) <
        Math.abs(nearestCard.getBoundingClientRect().left - trackLeft)
        ? page
        : nearestPage;
    }, 0);
    const pageCount = pageStarts.length;

    previousProductButton.disabled = activeProductPage === 0;
    nextProductButton.disabled = activeProductPage === pageCount - 1;
    $$(".analysis-carousel-dot", analysisProductPagination).forEach((dot, index) => {
      dot.setAttribute("aria-current", String(index === activeProductPage));
    });
  }

  function goToAnalysisProductPage(page) {
    const cards = $$(".analysis-product", analysisProductTrack);
    const pageStarts = getAnalysisProductPageStarts(cards.length);
    const pageCount = pageStarts.length;
    if (page < 0 || page >= pageCount) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const trackLeft = analysisProductTrack.getBoundingClientRect().left;
    const cardLeft = cards[pageStarts[page]].getBoundingClientRect().left;
    analysisProductTrack.scrollTo({
      left: analysisProductTrack.scrollLeft + cardLeft - trackLeft,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }

  function refreshAnalysisProductCarousel() {
    const cards = $$(".analysis-product", analysisProductTrack);
    analysisProductsPerPage = getAnalysisProductsPerPage();
    const pageStarts = getAnalysisProductPageStarts(cards.length);
    const pageCount = pageStarts.length;
    analysisProductCarousel.hidden = cards.length === 0;
    analysisProductCarousel.classList.toggle("is-single", cards.length === 1);
    analysisProductCarousel.classList.toggle("is-double", cards.length === 2);
    analysisProductCarousel.classList.toggle("has-pages", pageCount > 1);
    analysisProductPagination.replaceChildren();
    analysisProductTrack.scrollLeft = 0;

    cards.forEach((card, index) => {
      const name = $("h4", card)?.textContent || "Product";
      card.setAttribute("role", "group");
      card.setAttribute("aria-roledescription", "slide");
      card.setAttribute("aria-label", `${index + 1} of ${cards.length}: ${name}`);
    });

    for (let page = 0; page < pageCount; page += 1) {
      const firstProduct = pageStarts[page] + 1;
      const lastProduct = Math.min(firstProduct + analysisProductsPerPage - 1, cards.length);
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "analysis-carousel-dot";
      dot.setAttribute("aria-label", `Show products ${firstProduct} to ${lastProduct}`);
      dot.setAttribute("aria-current", String(page === 0));
      dot.addEventListener("click", () => goToAnalysisProductPage(page));
      analysisProductPagination.append(dot);
    }
    updateAnalysisProductControls();
  }

  function clearIngredientRecommendationUI() {
    analysisProductTrack.replaceChildren();
    refreshAnalysisProductCarousel();
    const title = $("#product-results-title");
    title.textContent = "";
    title.hidden = true;
    const disclaimer = $("#product-disclaimer");
    disclaimer.textContent = "";
    disclaimer.hidden = true;
  }

  previousProductButton.addEventListener("click", () => goToAnalysisProductPage(activeProductPage - 1));
  nextProductButton.addEventListener("click", () => goToAnalysisProductPage(activeProductPage + 1));
  analysisProductTrack.addEventListener("scroll", updateAnalysisProductControls, { passive: true });
  window.addEventListener("resize", () => {
    if (analysisProductsPerPage !== getAnalysisProductsPerPage()) refreshAnalysisProductCarousel();
  });

  function createScanId() {
    return `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function updateResultWarning(highConcern, reportedWorsening, professionalReviewMessage = "") {
    const showWarning = highConcern || reportedWorsening;
    const warning = $("#result-worsening-warning");
    const doctorButton = $("#result-doctor-button");
    warning.hidden = !showWarning;
    doctorButton.hidden = !showWarning;

    if (highConcern) {
      $("#result-warning-title").textContent = "Urgent: Dermatologist Evaluation Strongly Recommended";
      const message = professionalReviewMessage ||
        "This result should be reviewed by a qualified healthcare professional. It is not a diagnosis.";
      $("#result-warning-message").textContent = reportedWorsening
        ? `${message} You also reported that the concern is getting worse.`
        : message;
    } else if (reportedWorsening) {
      $("#result-warning-title").textContent = "You reported that your skin concern is getting worse.";
      $("#result-warning-message").textContent =
        "This AI scan can’t determine the cause or urgency. Consider contacting a qualified dermatologist or healthcare professional.";
    }
  }

  function setProgress() {
    const progress = $("#scan-progress-fill");
    const phase = Math.min(scanStepIndex + 1, 3);
    progress.style.width = (phase / 3) * 100 + "%";
    progress.parentElement.setAttribute("aria-valuenow", String(phase));
  }

  function modeTitle(mode) {
    if (mode === "hair") return "Hair & scalp analysis";
    if (mode === "nail") return "Nail analysis";
    if (mode === "condition") return "Condition & risk assessment";
    return "Skin care analysis";
  }

  function updateScanCategoryStatus() {
    const selectedCard = scanModeChosen
      ? scanModeCards.find((card) => card.dataset.scanMode === scanMode)
      : null;
    scanModeCards.forEach((card) => {
      const active = card === selectedCard;
      card.classList.toggle("is-active", active);
      card.setAttribute("aria-pressed", String(active));
    });
    $("#spot-framing-tip").hidden = scanMode !== "condition";
    $("#scan-photo-panel").hidden = !selectedCard;
    const status = $("#scan-category-status");
    status.hidden = !selectedCard;
    status.textContent = selectedCard
      ? `Selected analysis: ${$(".scan-mode-name", selectedCard).textContent.trim()}`
      : "";
  }

  function modePreview(mode) {
    if (mode === "hair") return "assets/hair-scan.png";
    if (mode === "nail") return "assets/nail-scan.png";
    return mode === "skincare" ? "assets/face-scan.png" : "assets/body-scan.png";
  }

  function focusVisibleHeading(container) {
    const target = container?.querySelector("[data-step-focus], h1, h2, h3, [tabindex='-1']");
    if (!target) return;
    if (!target.hasAttribute("tabindex") && !target.matches("button, a, input, select, textarea")) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
  }

  function activateScanStep(step) {
    step.classList.add("is-active");
    step.removeAttribute("inert");
    step.setAttribute("aria-hidden", "false");
  }

  function deactivateScanStep(step, destination) {
    if (step.contains(document.activeElement)) focusVisibleHeading(destination);
    step.classList.remove("is-active");
    step.setAttribute("aria-hidden", "true");
    step.setAttribute("inert", "");
  }

  function showStep(id, dir = 1) {
    if (stepTween) stepTween.progress(1);
    const outgoing = $(".scan-step.is-active");
    const incoming = $("#" + id);
    scanStepIndex = stepIds.indexOf(id);
    setProgress();
    const incomingIsPhase = incoming.classList.contains("scan-phase");
    const outgoingIsPhase = outgoing?.classList.contains("scan-phase");
    if (incomingIsPhase) {
      scanPhaseViewport.hidden = false;
      scanPhaseViewport.scrollLeft = 0;
    }
    if (outgoing === incoming) {
      activateScanStep(incoming);
      return;
    }

    if (outgoingIsPhase && incomingIsPhase) {
      activateScanStep(incoming);
      deactivateScanStep(outgoing, incoming);
      return;
    }

    const swap = () => {
      activateScanStep(incoming);
      if (outgoing) deactivateScanStep(outgoing, incoming);
      if (!incomingIsPhase && outgoingIsPhase) {
        scanPhaseViewport.hidden = true;
      }
      focusVisibleHeading(incoming);
      gsap.fromTo(
        incoming.children,
        { x: 30 * dir, opacity: 0 },
        { x: 0, opacity: 1, duration: 0.5, stagger: 0.07, ease: "power3.out" }
      );
    };
    if (outgoing) {
      stepTween = gsap.to(outgoing, { x: -30 * dir, opacity: 0, duration: 0.22, ease: "power2.in", onComplete: () => {
        gsap.set(outgoing, { x: 0, opacity: 1 });
        stepTween = null;
        swap();
      }});
    } else swap();
  }

  function beginScan() {
    if (!$("#history-detail").hidden) returnToHistoryList();
    historyReturnParentId = null;
    const alreadyOnScanView = currentView === "scan";
    scanMode = "skincare";
    scanModeChosen = false;
    $("#scan-change-mode").textContent = "← Change analysis";
    $("#scan-context-change").value = "";
    refreshAnimatedDropdown($("#scan-context-change"));
    $("#scan-context-duration").value = "";
    refreshAnimatedDropdown($("#scan-context-duration"));
    resetScanFlow();
    updateScanCategoryStatus();
    switchView("scan");
    showStep("step-category");
    if (alreadyOnScanView) {
      $("#scan-category-title").scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
    }
  }

  function resetScanFlow() {
    if (uploadController) uploadController.abort();
    uploadController = null;
    if (processingTL) processingTL.kill();
    processingTL = null;
    stopWebcam();
    selectedImage = null;
    predictionResult = null;
    activeHistoryEntryId = null;
    $("#history-return-button").hidden = true;
    $("#history-return-button").textContent = "← Back to history";
    $("#scan-change-mode").textContent = "← Change analysis";
    $("#result-history-button").hidden = false;
    $("#history-followups").hidden = true;
    $("#history-followups-track").replaceChildren();
    $("#history-followups-pagination").replaceChildren();
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    imagePreviewUrl = null;
    $("#scan-file-input").value = "";
    $("#photo-continue").disabled = true;
    $("#photo-continue").textContent = "View my results →";
    $("#quality-check").className = "quality-check";
    $("#quality-status-mark").dataset.status = "waiting";
    $("#quality-text").textContent = "Checking image quality…";
    hidePhotoQualityAlert();
    hideAreaMismatchAlert();
    dropzone.classList.remove("is-scanning");
    $$("#proc-steps li").forEach((li) => {
      li.className = "";
      $(".status-mark", li).dataset.status = "waiting";
      $(".proc-state", li).textContent = "waiting";
    });
    const preview = modePreview(scanMode);
    $("#drop-preview").src = preview;
    $("#proc-preview").src = preview;
    $("#result-confidence").dataset.count = "0";
    $("#result-confidence").textContent = "0";
    $("#result-prediction-label").textContent = scanMode === "hair"
      ? "Hair & scalp condition:"
      : scanMode === "nail" ? "Nail condition:" : "Skin condition:";
    $("#result-prediction-value").textContent = "Awaiting image";
    $("#result-prediction").textContent = "Upload a photo to see the model predictions.";
    $("#result-confidence-detail").textContent = "Model scores will appear here after analysis.";
    $("#result-worsening-warning").hidden = true;
    $("#skincare-tips").replaceChildren();
    $("#skincare-tips").hidden = true;
    clearIngredientRecommendationUI();
    const doctorButton = $("#result-doctor-button");
    if (doctorButton) doctorButton.hidden = true;
    const guidanceDoctorButton = $("#result-guidance-doctor-button");
    if (guidanceDoctorButton) guidanceDoctorButton.hidden = true;
    $("#result-summary").textContent = `${modeTitle(scanMode)} · Ready for review`;
    scanStepIndex = 0;
    setProgress();
  }

  function resetScanForViewEntry() {
    resetScanFlow();
    scanPhaseViewport.hidden = false;
    $$(".scan-step", scanFlow).forEach((step) => {
      const isFirstStep = step.id === "step-category";
      step.classList.toggle("is-active", isFirstStep);
      step.setAttribute("aria-hidden", String(!isFirstStep));
      if (isFirstStep) step.removeAttribute("inert");
      else step.setAttribute("inert", "");
      gsap.set(step, { clearProps: "opacity,transform,filter" });
    });
    scanStepIndex = 0;
    setProgress();
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (pmOverlay.classList.contains("is-open")) closeProduct();
  });
  document.addEventListener("skinwise:view", (event) => {
    if (event.detail === "scan") {
      restoreHistoryResultToScan();
      historyDetail.hidden = true;
      document.body.classList.remove("history-modal-open");
      historyList.hidden = false;
      $("#history-return-button").hidden = true;
      historyReturnParentId = null;
      renderHistory();
      return;
    }
    stopWebcam();
  });
  $("#quick-scan").addEventListener("click", beginScan);
  $("#new-scan-button").addEventListener("click", beginScan);
  $("#scan-mode-grid").addEventListener("click", (event) => {
    const card = event.target.closest("[data-scan-mode]");
    if (!card || !["skincare", "condition", "hair", "nail"].includes(card.dataset.scanMode)) return;
    scanMode = card.dataset.scanMode;
    scanModeChosen = true;
    resetScanFlow();
    updateScanCategoryStatus();
    showStep("step-upload");
    gsap.fromTo(
      $("#scan-photo-panel"),
      { opacity: 0, y: 12 },
      { opacity: 1, y: 0, duration: 0.35, ease: "power3.out", clearProps: "transform,opacity" }
    );
  });
  $("#scan-change-mode").addEventListener("click", () => {
    stopWebcam();
    showStep("step-category", -1);
  });

  /* Upload the selected image to the prediction API. */
  const dropzone = $("#dropzone");

  /* Warning card for a photo the server rejected before analysis (HTTP 422). */
  const PHOTO_QUALITY_TITLES = {
    blurry: "This photo is too blurry",
    too_dark: "This photo is too dark",
    too_bright: "This photo is too bright",
    too_small: "This photo is too small",
  };
  function showPhotoQualityAlert(reason, message) {
    $("#photo-quality-alert-title").textContent = PHOTO_QUALITY_TITLES[reason] || "Retake this photo";
    $("#photo-quality-alert-text").textContent = message;
    const alertCard = $("#photo-quality-alert");
    alertCard.hidden = false;
    gsap.fromTo(alertCard, { y: 6, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, ease: "power2.out" });
  }
  function hidePhotoQualityAlert() {
    $("#photo-quality-alert").hidden = true;
  }

  /* Card for a photo of a different body area than the chosen scan (HTTP 422 "area_mismatch"). */
  const SCAN_MODES = ["skincare", "condition", "hair", "nail"];
  function scanModeName(mode) {
    const card = scanModeCards.find((item) => item.dataset.scanMode === mode);
    const name = card && $(".scan-mode-name", card);
    return name ? name.textContent.trim() : modeTitle(mode);
  }
  function showAreaMismatchAlert(file, title, message, suggestedMode) {
    areaMismatchFile = file;
    areaMismatchSuggestion = SCAN_MODES.includes(suggestedMode) && suggestedMode !== scanMode
      ? suggestedMode
      : null;
    $("#photo-area-alert-title").textContent = title || "This photo doesn’t match your scan";
    $("#photo-area-alert-text").textContent = message;
    const switchButton = $("#photo-area-switch");
    switchButton.hidden = !areaMismatchSuggestion;
    if (areaMismatchSuggestion) {
      switchButton.textContent = `Analyze as ${scanModeName(areaMismatchSuggestion)}`;
    }
    const alertCard = $("#photo-area-alert");
    alertCard.hidden = false;
    gsap.fromTo(alertCard, { y: 6, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, ease: "power2.out" });
  }
  function hideAreaMismatchAlert() {
    $("#photo-area-alert").hidden = true;
    areaMismatchFile = null;
    areaMismatchSuggestion = null;
  }
  async function uploadImage(file) {
    if (!file) return;
    if (!scanModeChosen) {
      toast("Choose what you’d like to analyze first.");
      return;
    }
    updateScanCategoryStatus();
    if (uploadController) uploadController.abort();
    uploadController = null;
    selectedImage = null;
    predictionResult = null;
    $("#photo-continue").disabled = true;
    dropzone.classList.remove("is-scanning");
    hidePhotoQualityAlert();
    hideAreaMismatchAlert();
    if (!file.type.startsWith("image/")) {
      $("#quality-check").className = "quality-check show fail";
      $("#quality-status-mark").dataset.status = "fail";
      $("#quality-text").textContent = "Please choose a valid image file.";
      return;
    }

    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    selectedImage = file;
    predictionResult = null;
    imagePreviewUrl = URL.createObjectURL(file);
    $("#drop-preview").src = imagePreviewUrl;
    $("#proc-preview").src = imagePreviewUrl;

    const qc = $("#quality-check");
    const beam = $("#drop-beam");
    qc.className = "quality-check show";
    $("#quality-status-mark").dataset.status = "loading";
    $("#quality-text").textContent = scanMode === "hair"
      ? "Analyzing photo with the hair and scalp model…"
      : scanMode === "nail"
        ? "Analyzing photo with the nail image model…"
        : "Analyzing photo with the selected skin models…";
    dropzone.classList.add("is-scanning");

    const controller = new AbortController();
    uploadController = controller;
    const formData = new FormData();
    formData.append("file", file);
    formData.append("mode", scanMode);
    formData.append("context_change", $("#scan-context-change").value);
    formData.append("context_duration", $("#scan-context-duration").value);

    gsap.fromTo(beam, { top: "-34%" }, { top: "104%", duration: 1.1, ease: "power1.inOut", repeat: 1, yoyo: true });
    try {
      const endpoint = ["hair", "nail"].includes(scanMode) ? "/api/predict" : "/api/analyze-skin";
      const submittedMode = formData.get("mode");
      if (endpoint === "/api/predict") {
        console.info("[Skinwise AI request]", { endpoint, mode: submittedMode });
      }
      if (submittedMode !== scanMode) {
        throw new Error("The selected scan category changed before upload. Please select it again and retry.");
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: authHeaders(),
        body: formData,
        signal: controller.signal,
      });
      let result = null;
      try {
        result = await response.json();
      } catch {
        result = null;
      }
      if (!response.ok) {
        const detail = result && typeof result.detail === "string" ? result.detail.trim() : "";
        if (response.status === 422 && result && result.error === "photo_quality") {
          // Blurry, too dark, too bright, or too small: ask for a new photo, not a server retry.
          const qualityError = new Error(detail || "This photo could not be used. Please take a sharper, well-lit photo and try again.");
          qualityError.photoQuality = true;
          qualityError.reason = typeof result.reason === "string" ? result.reason : "";
          console.info("[Skinwise photo quality]", {
            reason: result.reason,
            full_blur_score: result.full_blur_score,
            center_blur_score: result.center_blur_score,
            brightness: result.brightness,
          });
          throw qualityError;
        }
        if (response.status === 422 && result && result.error === "area_mismatch") {
          // The photo shows a different body area than the chosen scan.
          const areaError = new Error(detail || "This photo doesn’t look like the area you chose to scan.");
          areaError.areaMismatch = true;
          areaError.title = typeof result.title === "string" ? result.title : "";
          areaError.suggestedMode = typeof result.suggested_mode === "string" ? result.suggested_mode : null;
          console.info("[Skinwise area check]", {
            selected: result.selected_mode,
            detected: result.detected_area,
            confidence: result.area_confidence,
          });
          throw areaError;
        }
        throw new Error(detail || (response.status >= 500
          ? "The analysis service is unavailable right now. Please try again in a moment."
          : "The prediction service could not analyze this image."));
      }
      if (!result) {
        throw new Error("The prediction service returned an invalid response.");
      }
      const validScore = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
      const validDualResult = result && result.success === true && result.mode === scanMode &&
        result.disease && result.cosmetic &&
        typeof result.disease.label === "string" && typeof result.cosmetic.label === "string" &&
        validScore(result.disease.confidence) && validScore(result.cosmetic.confidence) &&
        typeof result.disease.is_known === "boolean" && typeof result.cosmetic.is_known === "boolean";
      const validHairResult = result && result.success === true && result.mode === scanMode &&
        typeof result.predicted_class === "string" && result.predicted_class.trim() &&
        validScore(result.confidence);
      if (["hair", "nail"].includes(scanMode) ? !validHairResult : !validDualResult) {
        throw new Error("The prediction service returned incomplete prediction data.");
      }
      if (uploadController !== controller) return;

      predictionResult = result;
      $("#photo-continue").disabled = false;
      dropzone.classList.remove("is-scanning");
      qc.classList.add("pass");
      $("#quality-status-mark").dataset.status = "done";
      $("#quality-text").textContent = "Photo analysis complete. Continue when you’re ready to view your results.";
      gsap.fromTo(qc, { scale: 0.96 }, { scale: 1, duration: 0.4, ease: "back.out(2)" });
      gsap.fromTo($("#photo-continue"), { scale: 0.96 }, { scale: 1, duration: 0.4, ease: "back.out(2)" });
    } catch (error) {
      if (controller.signal.aborted) return;
      dropzone.classList.remove("is-scanning");
      $("#photo-continue").disabled = true;
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      if (error && error.photoQuality) {
        // The card replaces the one-line status so the message is not shown twice.
        qc.className = "quality-check";
        showPhotoQualityAlert(error.reason, message);
        return;
      }
      if (error && error.areaMismatch) {
        qc.className = "quality-check";
        showAreaMismatchAlert(file, error.title, message, error.suggestedMode);
        return;
      }
      qc.className = "quality-check show fail";
      $("#quality-status-mark").dataset.status = "fail";
      $("#quality-text").textContent = `Analysis failed: ${message} Choose another photo to retry.`;
    } finally {
      if (uploadController === controller) uploadController = null;
    }
  }

  $("#browse-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    $("#scan-file-input").click();
  });

  /* ---------------- in-browser webcam capture (photo booth modal) ---------------- */
  const photoBooth = $("#photo-booth");
  const webcamVideo = $("#webcam-video");
  const webcamCanvas = $("#webcam-canvas");
  const webcamHint = $("#webcam-hint");
  const webcamCaptureButton = $("#webcam-capture");
  let webcamStream = null;
  // Bumped on every open/close so a camera that starts after the booth closed is stopped at once.
  let webcamSession = 0;
  let webcamReturnFocus = null;

  function releaseWebcamStream() {
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
      webcamStream = null;
    }
    webcamVideo.srcObject = null;
  }

  function stopWebcam() {
    webcamSession += 1;
    releaseWebcamStream();
    photoBooth.classList.remove("is-live", "is-blocked", "is-capturing");
    if (photoBooth.open) photoBooth.close();
  }

  async function openWebcam() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast("Camera is unavailable here — choose a file instead.");
      $("#scan-file-input").click();
      return;
    }
    const session = ++webcamSession;
    releaseWebcamStream();
    webcamReturnFocus = document.activeElement;
    photoBooth.classList.remove("is-live", "is-blocked", "is-capturing");
    webcamCaptureButton.disabled = true;
    webcamHint.textContent = "Starting camera…";
    if (!photoBooth.open) photoBooth.showModal();
    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      } catch (error) {
        if (error && error.name === "NotAllowedError") throw error;
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (session !== webcamSession) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      webcamStream = stream;
      webcamVideo.srcObject = stream;
      await webcamVideo.play().catch(() => {});
      if (session !== webcamSession) return;
      photoBooth.classList.add("is-live");
      webcamCaptureButton.disabled = false;
      webcamHint.textContent = "Position the area in the frame, then capture.";
      webcamCaptureButton.focus();
    } catch {
      if (session !== webcamSession) return;
      photoBooth.classList.add("is-blocked");
      webcamHint.textContent = "Camera access was blocked. Allow the camera in your browser, or close this and choose a file instead.";
    }
  }

  function closePhotoBooth() {
    stopWebcam();
    if (webcamReturnFocus && document.contains(webcamReturnFocus)) webcamReturnFocus.focus();
    webcamReturnFocus = null;
  }

  function captureWebcamPhoto() {
    const w = webcamVideo.videoWidth;
    const h = webcamVideo.videoHeight;
    if (!webcamStream || !w || !h) { toast("The camera is not ready yet."); return; }
    webcamCanvas.width = w;
    webcamCanvas.height = h;
    webcamCanvas.getContext("2d").drawImage(webcamVideo, 0, 0, w, h);
    photoBooth.classList.remove("is-capturing");
    void photoBooth.offsetWidth; // restart the flash animation
    photoBooth.classList.add("is-capturing");
    webcamCaptureButton.disabled = true;
    webcamCanvas.toBlob((blob) => {
      if (!blob) {
        webcamCaptureButton.disabled = false;
        toast("Could not capture the photo.");
        return;
      }
      const file = new File([blob], `webcam-${Date.now()}.jpg`, { type: "image/jpeg" });
      closePhotoBooth();
      uploadImage(file);
    }, "image/jpeg", 0.92);
  }

  $("#camera-btn").addEventListener("click", openWebcam);
  $("#photo-quality-retake").addEventListener("click", () => {
    hidePhotoQualityAlert();
    openWebcam();
  });
  $("#photo-quality-browse").addEventListener("click", () => $("#scan-file-input").click());
  $("#photo-area-browse").addEventListener("click", () => $("#scan-file-input").click());
  $("#photo-area-switch").addEventListener("click", () => {
    const file = areaMismatchFile;
    const nextMode = areaMismatchSuggestion;
    if (!file || !nextMode) return;
    // Keep the same photo and run it through the scan it matches.
    scanMode = nextMode;
    scanModeChosen = true;
    uploadImage(file);
  });
  $("#webcam-cancel").addEventListener("click", closePhotoBooth);
  // Escape key: let our handler stop the camera instead of the browser just hiding the dialog.
  photoBooth.addEventListener("cancel", (event) => {
    event.preventDefault();
    closePhotoBooth();
  });
  // Click on the dimmed backdrop (outside the panel) closes the booth.
  photoBooth.addEventListener("click", (event) => {
    if (event.target !== photoBooth) return;
    const box = photoBooth.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right
      && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) closePhotoBooth();
  });
  webcamCaptureButton.addEventListener("click", captureWebcamPhoto);

  $("#scan-file-input").addEventListener("change", (e) => {
    uploadImage(e.target.files[0]);
    e.target.value = "";
  });
  dropzone.addEventListener("click", (e) => {
    if (!e.target.closest("button") && e.target.id !== "scan-file-input") $("#scan-file-input").click();
  });
  ["dragover", "dragenter"].forEach((ev) => dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    gsap.to(dropzone, { scale: 1.02, duration: 0.25 });
  }));
  dropzone.addEventListener("dragleave", (e) => {
    e.preventDefault();
    gsap.to(dropzone, { scale: 1, duration: 0.25 });
  });
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    gsap.to(dropzone, { scale: 1, duration: 0.25 });
    uploadImage(e.dataTransfer.files[0]);
  });
  /* processing timeline → result */
  $("#photo-continue").addEventListener("click", () => {
    if (!selectedImage || !predictionResult) {
      toast("Choose a photo and wait for its analysis to finish.");
      return;
    }
    showStep("step-processing");
    const items = $$("#proc-steps li");
    processingTL = gsap.timeline({ delay: 0.4 });

    items.forEach((li, i) => {
      processingTL.add(() => {
        items.forEach((x) => x.classList.remove("doing"));
        li.classList.add("doing");
        $(".status-mark", li).dataset.status = "loading";
        $(".proc-state", li).textContent = "running…";
        gsap.fromTo(li, { x: 0 }, { x: 6, duration: 0.3 });
      });
      processingTL.to({}, { duration: i === 1 ? 1.6 : 1.0 }); // CNN step takes longer
      processingTL.add(() => {
        li.classList.remove("doing");
        li.classList.add("done");
        $(".status-mark", li).dataset.status = "done";
        $(".proc-state", li).textContent = "done";
      });
    });

    processingTL.add(() => {
      showStep("step-result");
      presentResult();
    });
  });


  function presentResult({ showResultPage = true } = {}) {
    clearIngredientRecommendationUI();
    const classNames = {
      akiec: "Actinic keratoses",
      bcc: "Basal cell carcinoma",
      bkl: "Benign keratosis-like lesions",
      df: "Dermatofibroma",
      mel: "Melanoma",
      nv: "Melanocytic nevi",
      vasc: "Vascular lesions",
      "Redness": "Redness",
      "dark spots": "Dark spots",
      "inflammatory acne": "Inflammatory acne",
      "non inflammatory acne black heads": "Blackheads",
      "non inflammatory acne white heads": "Whiteheads",
      "pigmentation": "Pigmentation",
      "other pigmentation": "Other pigmentation",
      "melasma": "Melasma",
      "pores": "Visible pores",
      "wrinkles": "Wrinkles",
    };
    const responseMode = predictionResult?.mode || predictionResult?.category || "";
    const responseCategories = [predictionResult?.mode, predictionResult?.category]
      .filter((category) => typeof category === "string" && category.length > 0);
    const responseIsSkincare = scanMode === "skincare" && responseCategories.length > 0 &&
      responseCategories.every((category) => category === "skincare");
    const dualResult = ["skincare", "condition"].includes(scanMode) &&
      responseMode === scanMode &&
      Boolean(predictionResult?.disease && predictionResult?.cosmetic);
    const selectedResult = dualResult
      ? scanMode === "condition" ? predictionResult.disease : predictionResult.cosmetic
      : null;
    const confidence = predictionResult
      ? Math.round((selectedResult?.confidence ?? predictionResult.confidence) * 100)
      : 0;
    const isUnknown = dualResult
      ? !selectedResult.is_known
      : Boolean(predictionResult && predictionResult.is_known === false);
    const displayLabel = (label) =>
      classNames[label] || String(label || "Unknown / uncertain").replace(/[_-]+/g, " ");
    const modeResultLabel = scanMode === "hair"
      ? "Hair & scalp condition:"
      : scanMode === "nail" ? "Nail condition:" : "Skin condition:";
    let predictedName = "No prediction available";
    if (dualResult) {
      const targetResult = scanMode === "condition" ? predictionResult.disease : predictionResult.cosmetic;
      const rawLabel = targetResult.is_known
        ? targetResult.label
        : (targetResult.candidate_label || targetResult.label);
      predictedName = displayLabel(rawLabel);
    } else if (predictionResult) {
      const rawLabel = predictionResult.is_known !== false
        ? (predictionResult.predicted_class || predictionResult.candidate_class)
        : (predictionResult.candidate_class || predictionResult.predicted_class);
      predictedName = displayLabel(rawLabel);
    }
    $("#result-prediction-label").textContent = modeResultLabel;
    $("#result-prediction-value").textContent = predictedName;
    if (dualResult) {
      $("#result-prediction").textContent = scanMode === "condition"
        ? `Closest skin-mark pattern: ${predictedName}. This image pattern is informational, not a diagnosis.`
        : `Highlighted skin condition: ${predictedName}. This image output is informational, not a diagnosis.`;
      $("#result-confidence-detail").textContent = predictionResult.safety?.message || predictionResult.disclaimer;
    } else {
      $("#result-prediction").textContent = predictionResult
        ? `Model prediction: ${predictedName}.`
        : "No live prediction available. Upload a photo to run an analysis.";
      $("#result-confidence-detail").textContent = predictionResult
        ? `Top-class model score: ${confidence}%. This score is not a probability of disease.`
        : "Confidence will appear here after analysis.";
    }
    const matchedClass = dualResult
      ? (selectedResult?.is_known
        ? selectedResult.label
        : selectedResult?.candidate_label || selectedResult?.label || selectedResult?.candidate_class)
      : (predictionResult?.predicted_class || predictionResult?.candidate_class);
    const recognizedLesionClass = scanMode === "condition" &&
      ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"].includes(matchedClass);
    const lesionConfidenceExplanation = selectedResult?.uncertainty_reason === "below_threshold" &&
      Number.isFinite(selectedResult.threshold)
      ? `The model score (${confidence}%) is below its acceptance threshold (${Math.round(selectedResult.threshold * 100)}%).`
      : `The lesion model has no calibrated acceptance threshold yet, so this candidate remains uncertain (model score: ${confidence}%).`;
    const highRiskClass = scanMode === "condition" && ["bcc", "mel", "akiec", "Acral_Lentiginous_Melanoma"]
      .includes(matchedClass);
    const highConcern = highRiskClass || (dualResult
      ? Boolean(predictionResult.safety?.professional_review_recommended)
      : Boolean(predictionResult && (
        ["changing", "worsening"].includes(predictionResult.context_change) ||
        (scanMode === "condition" && ["mel", "bcc", "akiec", "Acral_Lentiginous_Melanoma"].includes(predictionResult.predicted_class || predictionResult.candidate_class)) ||
        (scanMode === "nail" && /melanoma/i.test(predictionResult.predicted_class || predictionResult.candidate_class || ""))
      )));
    $("#result-summary").textContent = `${modeTitle(scanMode)} · Results ready`;
    const urgentGuidance = `This image shares visual features with a potentially serious skin condition (${predictedName}). Skincare products cannot treat this—please have a qualified dermatologist examine this spot in person as soon as possible. (Informational AI output only, not a medical diagnosis.)`;
    updateResultWarning(highConcern, false, highRiskClass ? urgentGuidance : predictionResult.safety?.message || "");
    const tipsList = $("#skincare-tips");
    tipsList.replaceChildren();
    const imageSkincareTips = dualResult && scanMode === "skincare" && Array.isArray(predictionResult.skincare_tips)
      ? predictionResult.skincare_tips.filter((tip) => typeof tip === "string" && tip.trim())
      : [];
    const skincareTips = imageSkincareTips;
    skincareTips.forEach((tip) => {
      const item = document.createElement("li");
      item.textContent = tip;
      tipsList.append(item);
    });
    tipsList.hidden = skincareTips.length === 0;
    const productContainer = $("#analysis-products");
    productContainer.replaceChildren();
    const productDisclaimer = $("#product-disclaimer");
    const recommendationsSuppressed = Boolean(
      predictionResult?.suppress_ingredients || predictionResult?.ingredients_suppressed
    );
    const recommendationData = dualResult && responseIsSkincare
      ? predictionResult.ingredient_recommendations : null;
    const availableRecommendations = !recommendationsSuppressed && !isUnknown && !highConcern &&
      Array.isArray(recommendationData)
      ? recommendationData.filter((recommendation) =>
        recommendation && typeof recommendation.ingredient === "string" && recommendation.ingredient.trim()
      )
      : [];
    const recommendedIngredients = availableRecommendations;
    recommendedIngredients.forEach((recommendation) => {
      productContainer.append(createIngredientCard(recommendation, "Skincare ingredient"));
    });
    refreshAnalysisProductCarousel();
    $("#product-results-title").hidden = recommendedIngredients.length === 0;
    if (recommendedIngredients.length) {
      $("#product-results-title").textContent = "Ingredients to look for";
      productDisclaimer.textContent = predictionResult.recommendation_disclaimer || "Ingredient information is general and non-medical, not a diagnosis or treatment plan.";
      productDisclaimer.hidden = false;
    } else {
      clearIngredientRecommendationUI();
      productDisclaimer.hidden = true;
    }
    if (isUnknown) {
      $("#result-guidance-title").textContent = highRiskClass
        ? "Skincare Recommendations Withheld — See a Dermatologist"
        : recognizedLesionClass
          ? "Uncertain Lesion Match — Skincare Tips Withheld"
        : scanMode === "hair"
        ? "Uncertain scalp result"
        : scanMode === "nail" ? "Uncertain nail result" : "No supported class recognized";
      $("#result-guidance-note").textContent = highRiskClass
        ? urgentGuidance
        : recognizedLesionClass
          ? `This image most closely matches a skin-mark pattern (${predictedName}), but the match is uncertain. ${lesionConfidenceExplanation} Because this is a lesion pattern rather than a cosmetic facial concern, tailored skincare ingredients are withheld. A dermatologist should evaluate any new or changing spot. This AI output is informational only, not a diagnosis.`
        : highConcern
        ? (predictionResult.safety?.message || "A model signal warrants professional review. Ingredient suggestions are withheld.")
        : scanMode === "hair"
          ? "This image does not clearly match a supported scalp class. Use gentle, fragrance-free scalp care, avoid acne spot treatments, and consult a dermatologist if the area persists or changes."
          : scanMode === "nail"
            ? "This image does not clearly match a supported nail class. Avoid irritating products and consult a qualified clinician about persistent or changing nail changes."
            : "This model has not accepted the selected output. No tailored skincare tips are shown; contact a qualified clinician about a changing or concerning area.";
    } else if (highConcern) {
      $("#result-guidance-title").textContent = highRiskClass
        ? "Skincare Recommendations Withheld — See a Dermatologist"
        : "Professional assessment recommended";
      $("#result-guidance-note").textContent = highRiskClass ? urgentGuidance : predictionResult.safety?.message ||
        (["changing", "worsening"].includes(predictionResult.context_change)
          ? "You reported that this area is new, changing, or worsening. Consider professional assessment. This image result is not a diagnosis."
          : "A model signal warrants professional review. It is not a diagnosis or cancer probability; ingredient suggestions are withheld.");
    } else {
      $("#result-guidance-title").textContent = scanMode === "hair"
        ? "Hair & scalp information"
        : scanMode === "nail" ? "Nail image information" : "General skincare tips";
      $("#result-guidance-note").textContent = scanMode === "hair"
        ? "This dataset-label prediction is educational, not a diagnosis or treatment recommendation. A clinician can assess hair loss or scalp symptoms."
        : scanMode === "nail"
          ? "This dataset-label prediction is educational, not a diagnosis or treatment recommendation. Ask a qualified clinician about a new or changing nail mark."
          : predictionResult.disclaimer || "General information only; these tips are not a diagnosis or treatment plan.";
    }
    const historyLabel = predictedName;
    $("#result-guidance-doctor-button").hidden = !(
      isUnknown && recognizedLesionClass && !highRiskClass
    );
    const historyEntry = {
      id: Number.isInteger(predictionResult?.analysis_id) ? String(predictionResult.analysis_id) : createScanId(),
      mode: scanMode,
      label: historyLabel,
      confidence,
      createdAt: new Date().toISOString(),
      tracked: false,
      concern: Boolean(highConcern || isUnknown),
      symptoms: {
        change: predictionResult.context?.change === "worsening" ? "Getting worse"
          : predictionResult.context?.change === "changing" ? "New or changing"
            : predictionResult.context?.change === "stable" ? "Stable" : "",
        duration: predictionResult.context?.duration || predictionResult.context_duration || ""
      },
      guidanceTitle: $("#result-guidance-title").textContent,
      guidanceNote: $("#result-guidance-note").textContent,
      skincareTips,
      productTitle: recommendedIngredients.length ? $("#product-results-title").textContent : "",
      ingredients: availableRecommendations.map((recommendation) => ({
        ingredient: recommendation.ingredient || "",
        why: recommendation.why || "",
        tag: recommendation.tag || "",
        search_terms: Array.isArray(recommendation.search_terms) ? recommendation.search_terms : []
      })),
      productDisclaimer: availableRecommendations.length
        ? predictionResult.recommendation_disclaimer || "Ingredient information is general and non-medical, not a diagnosis or treatment plan."
        : ""
    };
    if (userSettings.privateScanPhotos) {
      const preview = $("#drop-preview");
      if (preview?.complete && preview.naturalWidth) {
        const scale = Math.min(1, 320 / Math.max(preview.naturalWidth, preview.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(preview.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(preview.naturalHeight * scale));
        const context = canvas.getContext("2d");
        context?.drawImage(preview, 0, 0, canvas.width, canvas.height);
        try { historyEntry.photoThumbnail = canvas.toDataURL("image/jpeg", 0.62); }
        catch { /* The text analysis remains saveable if photo storage is unavailable. */ }
      }
    }
    if (predictionResult) {
      activeHistoryEntryId = historyEntry.id;
      saveScan(historyEntry);
      if (historyEntry.followUpOf && historyReturnParentId === historyEntry.followUpOf) {
        const analysisNumber = getScans().filter(
          (scan) => scan.followUpOf === historyEntry.followUpOf
        ).length + 1;
        $("#result-summary").textContent = `${modeTitle(scanMode)} · Analysis ${analysisNumber}`;
        $("#history-return-button").textContent = "← View tracked history";
        $("#history-return-button").hidden = false;
      }
    }
    $("#result-confidence").dataset.count = String(confidence);
    $("#result-confidence").dataset.suffix = "%";
    if (showResultPage) {
      runCounters($("#step-result"));
      drawRing($(".ring-result", $("#step-result")), confidence, 0.3);
      gsap.fromTo($(".result-check"), { scale: 0, rotate: -90 }, { scale: 1, rotate: 0, duration: 0.6, delay: 0.15, ease: "back.out(2)" });
      gsap.fromTo($$("#step-result .result-section"), { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.12, delay: 0.2, ease: "power3.out" });
    }
  }

  /* ---------------- overview charts ---------------- */
  const SVG_NS = "http://www.w3.org/2000/svg";
  const TREND_W = 560;
  const TREND_H = 165;
  const TREND_PAD_X = 14;
  const TREND_PAD_T = 18;
  const TREND_PAD_B = 20;

  /* Scan history lives in the database (skin_analyses). This in-memory list
     mirrors it (scansCache is declared near the top of this file) so the
     rendering code can read scans synchronously. */
  function getScans() {
    return scansCache;
  }

  function authHeaders(extra = {}) {
    const token = auth.storage.getItem("skinwise.access_token");
    return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
  }

  function isStoredScanId(id) {
    return typeof id === "string" && /^[0-9]+$/.test(id);
  }

  function renderScanViews() {
    renderHistory();
    renderOverviewCharts();
  }

  const scanSkeletonTargets = () => ["#pulse-total", "#pulse-latest", "#pulse-last", "#trend-body", "#mix-wrap", "#find-list", "#dashboard-scan-count"].map((sel) => $(sel));
  // Overview data slots start as .is-pending in dashboard.html (see skeleton.css).
  const clearPendingSlots = () => scanSkeletonTargets().forEach((el) => el?.classList.remove("is-pending"));

  // Fast responses should never flash a skeleton, so it only appears once a
  // fresh fetch has taken longer than this.
  const SKELETON_DELAY_MS = 120;

  async function loadScans() {
    let skeletonTimer = 0;
    if (!scansLoaded) {
      // No cached copy to show: wait briefly before showing placeholders.
      skeletonTimer = setTimeout(() => {
        skeletonTimer = 0;
        const list = $("#history-list");
        if (list) {
          list.innerHTML = skeletonHTML("history", 4);
          list.setAttribute("aria-busy", "true");
        }
        const historyNav = $("#history-pagination");
        if (historyNav) historyNav.hidden = true;
        setSkeleton(scanSkeletonTargets(), true);
      }, SKELETON_DELAY_MS);
    }
    try {
      const response = await fetch("/api/me/scans", { headers: authHeaders(), cache: "no-store" });
      if (response.status === 401) return window.skinwiseSession.logout();
      if (!response.ok) throw new Error();
      const data = await response.json();
      clearTimeout(skeletonTimer);
      const unsaved = scansCache.filter((scan) => !isStoredScanId(scan.id));
      scansCache = [...unsaved, ...(Array.isArray(data.scans) ? data.scans : [])];
      scansLoaded = true;
      writeScansSnapshot();
    } catch {
      toast("Your saved analyses could not be loaded. Reload to try again.");
    } finally {
      clearTimeout(skeletonTimer);
      clearPendingSlots();
      setSkeleton(scanSkeletonTargets(), false);
      $("#history-list")?.removeAttribute("aria-busy");
    }
    renderScanViews();
  }

  function replaceCachedScan(scan) {
    const index = scansCache.findIndex((entry) => entry.id === scan.id);
    if (index >= 0) {
      const photoThumbnail = scansCache[index].photoThumbnail;
      scansCache[index] = { ...scan, ...(photoThumbnail ? { photoThumbnail } : {}) };
    }
  }

  async function persistScan(entry) {
    if (!isStoredScanId(entry.id)) {
      toast("This result was not saved to your account. Sign in again to keep future analyses.");
      return;
    }
    try {
      const response = await fetch(`/api/me/scans/${entry.id}`, {
        method: "PUT",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          label: entry.label,
          concern: entry.concern,
          symptoms: entry.symptoms,
          guidance_title: entry.guidanceTitle,
          guidance_note: entry.guidanceNote,
          skincare_tips: entry.skincareTips,
          product_title: entry.productTitle,
          // Ingredients are stored by the server in guidance_text when the scan runs.
          product_disclaimer: entry.productDisclaimer,
          follow_up_of: isStoredScanId(entry.followUpOf) ? Number(entry.followUpOf) : null,
        }),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.scan) {
        replaceCachedScan(data.scan);
        writeScansSnapshot();
        renderScanViews();
      }
    } catch {
      toast("This result could not be saved to your account. It will disappear when you reload.");
    }
  }

  function smoothPath(coords) {
    let d = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
    for (let i = 1; i < coords.length; i += 1) {
      const [px, py] = coords[i - 1];
      const [cx, cy] = coords[i];
      const mx = (px + cx) / 2;
      d += ` C ${mx.toFixed(1)} ${py.toFixed(1)}, ${mx.toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`;
    }
    return d;
  }

  let ghostDrift = null;

  function renderOverviewCharts() {
    const trendBody = $("#trend-body");
    if (!trendBody) return;
    const scans = getScans();

    /* confidence trend — newest 8, plotted oldest → newest */
    const pts = scans.slice(0, 8).reverse();
    const gridG = $("#trend-grid");
    const lineEl = $("#trend-line");
    const areaEl = $("#trend-area");
    const dotsG = $("#trend-dots");
    const xRow = $("#trend-x");

    gridG.innerHTML = "";
    dotsG.innerHTML = "";
    xRow.innerHTML = "";
    lineEl.setAttribute("d", "");
    areaEl.setAttribute("d", "");
    lineEl.classList.remove("is-ghost");
    lineEl.style.strokeDasharray = "";
    lineEl.style.strokeDashoffset = "";
    if (ghostDrift) { ghostDrift.kill(); ghostDrift = null; }

    const innerW = TREND_W - TREND_PAD_X * 2;
    const innerH = TREND_H - TREND_PAD_T - TREND_PAD_B;
    const yFor = (v) => TREND_PAD_T + (1 - v / 100) * innerH;

    [0, 50, 100].forEach((v) => {
      const y = yFor(v);
      const rule = document.createElementNS(SVG_NS, "line");
      rule.setAttribute("x1", TREND_PAD_X);
      rule.setAttribute("x2", TREND_W - TREND_PAD_X);
      rule.setAttribute("y1", y);
      rule.setAttribute("y2", y);
      gridG.appendChild(rule);
      const tag = document.createElementNS(SVG_NS, "text");
      tag.setAttribute("x", TREND_W - TREND_PAD_X);
      tag.setAttribute("y", y - 5);
      tag.setAttribute("text-anchor", "end");
      tag.textContent = v + "%";
      gridG.appendChild(tag);
    });

    const hasTrend = pts.length > 0;
    $("#trend-ghost-note").hidden = hasTrend;
    $("#trend-state").textContent = hasTrend ? "All time" : "Preview";

    if (hasTrend) {
      const confs = pts.map((s) => Math.min(100, Math.max(0, Number(s.confidence) || 0)));
      const xFor = (i) => (pts.length === 1 ? TREND_W / 2 : TREND_PAD_X + (i / (pts.length - 1)) * innerW);
      const coords = confs.map((v, i) => [xFor(i), yFor(v)]);
      const d = smoothPath(coords);
      lineEl.setAttribute("d", d);
      lineEl.style.strokeDasharray = "none";
      lineEl.style.strokeDashoffset = "0";
      const base = TREND_H - TREND_PAD_B;
      areaEl.setAttribute("d", `${d} L ${coords[coords.length - 1][0].toFixed(1)} ${base} L ${coords[0][0].toFixed(1)} ${base} Z`);
      areaEl.style.opacity = "1";

      coords.forEach(([x, y], i) => {
        const dot = document.createElementNS(SVG_NS, "circle");
        dot.setAttribute("cx", x.toFixed(1));
        dot.setAttribute("cy", y.toFixed(1));
        dot.setAttribute("r", "4.6");
        dot.dataset.value = String(Math.round(confs[i]));
        dot.dataset.date = new Date(pts[i].createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
        dot.dataset.label = String(pts[i].label || "");
        dot.style.opacity = "1";
        dotsG.appendChild(dot);
      });

      pts.forEach((s) => {
        const span = document.createElement("span");
        span.textContent = new Date(s.createdAt).toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
        span.style.opacity = "1";
        xRow.appendChild(span);
      });

      const latest = confs[confs.length - 1];
      let note = "your first saved analysis";
      if (confs.length > 1) {
        const diff = Math.round(latest - confs[confs.length - 2]);
        note = diff === 0 ? "unchanged from the previous analysis" : `${diff > 0 ? "+" : ""}${diff} points vs the previous analysis`;
      }
      $("#trend-sub").textContent = `Last 8 analyses · latest model confidence ${Math.round(latest)}%, ${note}.`;
    } else {
      const wave = [];
      for (let i = 0; i <= 5; i += 1) {
        wave.push([TREND_PAD_X + (i / 5) * innerW, TREND_PAD_T + innerH * (0.5 + 0.17 * Math.sin(i * 1.9 + 0.7))]);
      }
      lineEl.setAttribute("d", smoothPath(wave));
      lineEl.classList.add("is-ghost");
      lineEl.style.strokeDasharray = "2 10";
      lineEl.style.strokeDashoffset = "0";
      $("#trend-sub").textContent = "No analyses yet — this line draws itself from your saved scans.";
    }

    /* at-a-glance strip */
    const pulseTotal = $("#pulse-total");
    if (pulseTotal) {
      setCount(pulseTotal, scans.length);
      const newest = scans[0];
      const pulseLatest = $("#pulse-latest");
      const pulseLast = $("#pulse-last");
      if (newest) {
        const score = Math.round(Math.min(100, Math.max(0, Number(newest.confidence) || 0)));
        pulseLatest.classList.add("count");
        pulseLatest.dataset.suffix = "%";
        setCount(pulseLatest, score, "%");
        const when = new Date(newest.createdAt);
        pulseLast.textContent = Number.isNaN(when.getTime())
          ? "Unknown"
          : when.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      } else {
        stopCounter(pulseLatest);
        pulseLatest.classList.remove("count");
        pulseLatest.textContent = "—";
        pulseLast.textContent = "Not yet";
      }
    }

    /* scan mix donut */
    const total = scans.length;
    const condition = scans.filter((s) => s.mode === "condition").length;
    const hair = scans.filter((s) => s.mode === "hair").length;
    const nail = scans.filter((s) => s.mode === "nail").length;
    const care = total - condition - hair - nail;
    const donut = $("#mix-donut");
    donut.classList.toggle("is-empty", total === 0);
    $("#mix-state").textContent = total ? "All time" : "Preview";
    // cumulative segment boundaries (0–1); --mix sweeps the whole ring in
    const p1 = total ? care / total : 0;
    const p2 = total ? (care + condition) / total : 0;
    const p3 = total ? (care + condition + hair) / total : 0;
    donut.style.setProperty("--p1", p1.toFixed(4));
    donut.style.setProperty("--p2", p2.toFixed(4));
    donut.style.setProperty("--p3", p3.toFixed(4));
    const sweepTo = total ? 1 : 0;
    donut.dataset.mix = String(sweepTo);
    donut.style.setProperty("--mix", String(sweepTo));
    setCount($("#mix-total"), total);
    $("#mix-legend").innerHTML = [
      { c: "var(--green)", name: "Skin care & cosmetic", n: care },
      { c: "var(--orange)", name: "Skin condition & risk", n: condition },
      { c: "var(--mix-hair)", name: "Hair & scalp", n: hair },
      { c: "var(--mix-nail)", name: "Nail", n: nail },
    ]
      .map((row) => `<li style="--c:${row.c}"><i></i>${esc(row.name)}<strong>${row.n}</strong></li>`)
      .join("");

    /* most common findings */
    const counts = new Map();
    scans.forEach((s) => {
      const label = String(s.label || "").trim();
      if (label) counts.set(label, (counts.get(label) || 0) + 1);
    });
    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6);
    $("#find-state").textContent = top.length ? "All time" : scans.length ? "No findings" : "No scans";
    const findList = $("#find-list");
    if (top.length) {
      const max = top[0][1];
      findList.innerHTML = top
        .map(([label, n]) => `<div class="find-row">
          <span class="find-name" title="${esc(label)}">${esc(label)}</span>
          <span class="find-track"><span class="find-fill" data-w="${Math.round((n / max) * 100)}%" style="width:${Math.round((n / max) * 100)}%"></span></span>
          <span class="find-count">${n}</span>
        </div>`)
        .join("");
    } else {
      findList.innerHTML = `<p class="find-empty">No scan findings yet. Complete a scan to see your most common patterns here.</p>`;
    }
  }

  function saveScan(entry) {
    const entries = scansCache;
    entries.unshift(entry);
    entries.splice(50);
    persistScan(entry);
    userNotifications.unshift({
        id: createScanId(),
        scanId: entry.id,
        title: "Analysis complete",
        message: entry.concern
          ? "Your result recommends a professional assessment. This is informational, not a diagnosis."
          : "Your analysis has been saved. Open it to review your result.",
        category: modeTitle(entry.mode),
        createdAt: new Date().toISOString(),
        read: false,
    });
    userNotifications = userNotifications.slice(0, 20);
    persistUserNotifications();
    renderUserNotifications();
    renderHistory();
    renderOverviewCharts();
  }

  /* Scan photos: a fresh scan carries an in-memory thumbnail; saved scans load
     their stored photo from /api/me/scans/{id}/photo when it scrolls into view. */
  const scanPhotoUrls = new Map(); // scan id -> object URL, or null when unavailable
  const scanPhotoRequests = new Map();

  function localScanThumbnail(entry) {
    return typeof entry.photoThumbnail === "string" && entry.photoThumbnail.startsWith("data:image/jpeg;base64,")
      ? entry.photoThumbnail
      : "";
  }

  function scanPhotoState(entry) {
    if (!userSettings.privateScanPhotos) return { src: "" };
    const local = localScanThumbnail(entry);
    if (local) return { src: local };
    if (!entry.hasImage || !isStoredScanId(entry.id)) return { src: "" };
    if (scanPhotoUrls.has(entry.id)) return { src: scanPhotoUrls.get(entry.id) || "" };
    return { src: "", pending: true };
  }

  function applyScanPhoto(id, url) {
    $$(`[data-scan-photo="${id}"]`).forEach((img) => {
      img.removeAttribute("data-scan-photo");
      img.classList.remove("sk");
      if (url) {
        img.src = url;
        if (img.dataset.alt) img.alt = img.dataset.alt;
        return;
      }
      if (img.id === "history-detail-photo-image") $("#history-detail-photo").hidden = true;
      else img.remove();
    });
  }

  function loadScanPhoto(id) {
    if (scanPhotoUrls.has(id)) {
      applyScanPhoto(id, scanPhotoUrls.get(id));
      return;
    }
    if (scanPhotoRequests.has(id)) return;
    const request = fetch(`/api/me/scans/${encodeURIComponent(id)}/photo`, { headers: authHeaders() })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => (blob && blob.type.startsWith("image/") ? URL.createObjectURL(blob) : null))
      .catch(() => null)
      .then((url) => {
        scanPhotoUrls.set(id, url);
        scanPhotoRequests.delete(id);
        applyScanPhoto(id, url);
      });
    scanPhotoRequests.set(id, request);
  }

  const scanPhotoObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((records) => {
      records.forEach((record) => {
        if (!record.isIntersecting) return;
        scanPhotoObserver.unobserve(record.target);
        if (record.target.dataset.scanPhoto) loadScanPhoto(record.target.dataset.scanPhoto);
      });
    }, { rootMargin: "200px" })
    : null;

  function watchScanPhotos(root) {
    $$("[data-scan-photo]", root).forEach((img) => {
      if (scanPhotoObserver) scanPhotoObserver.observe(img);
      else loadScanPhoto(img.dataset.scanPhoto);
    });
  }

  function renderHistory() {
    const entries = getScans();
    const list = $("#history-list");
    if (!list) return;
    $("#dashboard-scan-count").textContent = entries.length
      ? `${entries.length} saved ${entries.length === 1 ? "analysis" : "analyses"}`
      : "No analyses saved yet.";
    const savedIds = new Set(entries.map((entry) => entry.id).filter(Boolean));
    const historyEntries = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => !entry.followUpOf || !savedIds.has(entry.followUpOf));
    list.innerHTML = historyEntries.length ? historyEntries.map(({ entry, index }) => {
      const date = new Date(entry.createdAt).toLocaleString();
      const title = entry.mode === "hair"
        ? "Hair & scalp analysis"
        : entry.mode === "nail" ? "Nail analysis"
          : entry.mode === "condition" ? "Skin condition & risk assessment" : "Skin care & cosmetic analysis";
      const followUpCount = entries.filter((scan) => scan.followUpOf === entry.id).length;
      const followUpSummary = followUpCount
        ? `<p>${followUpCount} follow-up ${followUpCount === 1 ? "analysis" : "analyses"}</p>`
        : "";
      const status = entry.concern
        ? "Model signal needs professional assessment. No product suggestions were provided."
        : "Model output is informational only and is not a diagnosis.";
      const photo = scanPhotoState(entry);
      const photoThumbnail = photo.src
        ? `<img class="tl-thumb" src="${esc(photo.src)}" alt="Photo submitted for this analysis" loading="lazy">`
        : photo.pending
          ? `<img class="tl-thumb sk" data-scan-photo="${esc(entry.id)}" data-alt="Photo submitted for this analysis" alt="">`
          : "";
      return `<article class="tl-item"><span class="tl-dot"></span><div class="tl-card" role="button" tabindex="0" data-history-index="${index}" aria-label="View saved analysis result">${photoThumbnail}<div class="tl-card-content"><span class="tl-date">${esc(date)}</span><h3>${esc(title)}</h3><p>${esc(entry.label)} · model confidence ${Number(entry.confidence)}%</p>${followUpSummary}<p>${esc(status)}</p></div></div></article>`;
    }).join("") : '<article class="card"><h3>No saved analyses yet</h3><p>Start an analysis to add your first report here.</p></article>';
    setupPagination(list, $("#history-pagination"), { threshold: 6, pageSize: 6 });
    watchScanPhotos(list);
  }

  function updateHistoryFollowUpSlide(index) {
    const track = $("#history-followups-track");
    const slideCount = track.children.length;
    if (!slideCount) return;

    activeHistoryFollowUpIndex = Math.max(0, Math.min(index, slideCount - 1));
    track.style.transform = `translateX(-${activeHistoryFollowUpIndex * 100}%)`;
    [...track.children].forEach((slide, slideIndex) => {
      slide.setAttribute("aria-hidden", String(slideIndex !== activeHistoryFollowUpIndex));
    });
    $("#history-followups-position").textContent =
      `Analysis ${activeHistoryFollowUpIndex + 2} of ${slideCount + 1}`;
    $("#history-followups-previous").disabled = activeHistoryFollowUpIndex === 0;
    $("#history-followups-next").disabled = activeHistoryFollowUpIndex === slideCount - 1;
    $$(".history-followups-pagination button").forEach((button, buttonIndex) => {
      if (buttonIndex === activeHistoryFollowUpIndex) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    });
  }

  function renderHistoryFollowUps(parent) {
    const section = $("#history-followups");
    const track = $("#history-followups-track");
    const pagination = $("#history-followups-pagination");
    track.replaceChildren();
    pagination.replaceChildren();
    section.hidden = true;

    const followUps = getScans()
      .filter((scan) => scan.followUpOf === parent.id)
      .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime());
    if (!followUps.length) return;

    $("#result-summary").textContent = `${modeTitle(parent.mode)} · Analysis 1 (baseline)`;
    followUps.forEach((scan, index) => {
      const analysisNumber = index + 2;
      const date = new Date(scan.createdAt);
      const slide = document.createElement("article");
      slide.className = "history-followup-slide";
      slide.setAttribute("role", "group");
      slide.setAttribute("aria-label", `Analysis ${analysisNumber} of ${followUps.length + 1}`);

      const header = document.createElement("div");
      header.className = "history-followup-slide-head";
      const number = document.createElement("span");
      number.className = "history-followup-number";
      number.textContent = `Analysis ${analysisNumber}`;
      const dateLabel = document.createElement("time");
      dateLabel.className = "history-followup-date";
      dateLabel.textContent = Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
      if (!Number.isNaN(date.getTime())) dateLabel.dateTime = date.toISOString();
      header.append(number, dateLabel);

      const result = document.createElement("div");
      result.className = "history-followup-result";
      const resultCopy = document.createElement("div");
      const label = document.createElement("h4");
      label.textContent = String(scan.label || "Unknown / uncertain");
      const mode = document.createElement("p");
      mode.className = "history-followup-mode";
      mode.textContent = modeTitle(scan.mode);
      resultCopy.append(label, mode);

      const score = document.createElement("span");
      score.className = "history-followup-score";
      const confidence = Number(scan.confidence);
      const scoreValue = document.createElement("strong");
      scoreValue.textContent = Number.isFinite(confidence)
        ? `${Math.max(0, Math.min(100, Math.round(confidence)))}%`
        : "—";
      const scoreCaption = document.createElement("small");
      scoreCaption.textContent = "Model score";
      score.append(scoreValue, scoreCaption);
      result.append(resultCopy, score);

      const guidance = document.createElement("div");
      guidance.className = "history-followup-guidance";
      const guidanceTitle = document.createElement("strong");
      guidanceTitle.textContent = String(scan.guidanceTitle || "Saved result");
      const guidanceNote = document.createElement("p");
      guidanceNote.textContent = String(
        scan.guidanceNote || "No additional notes were saved for this analysis."
      );
      guidance.append(guidanceTitle, guidanceNote);
      slide.append(header, result, guidance);
      track.append(slide);

      const page = document.createElement("button");
      page.type = "button";
      page.dataset.historyFollowUpPage = String(index);
      page.setAttribute("aria-label", `Show analysis ${analysisNumber}`);
      pagination.append(page);
    });

    section.hidden = false;
    updateHistoryFollowUpSlide(0);
  }

  function openHistoryResult(index) {
    const scans = getScans();
    const entry = scans[index];
    if (!entry || !["skincare", "condition", "hair", "nail"].includes(entry.mode)) return;
    const confidence = Number(entry.confidence);
    if (!Number.isFinite(confidence)) return;

    if (typeof entry.id !== "string" || !entry.id) entry.id = createScanId();
    scanMode = entry.mode;
    scanModeChosen = true;
    updateScanCategoryStatus();
    resetScanFlow();
    activeHistoryEntryId = entry.id;

    const score = Math.max(0, Math.min(100, Math.round(confidence)));
    const label = String(entry.label || "Unknown / uncertain").replace(/^Uncertain\s*·\s*/i, "");
    $("#result-prediction-label").textContent = entry.mode === "hair"
      ? "Hair & scalp condition:"
      : entry.mode === "nail" ? "Nail condition:" : "Skin condition:";
    $("#result-prediction-value").textContent = label;
    $("#result-prediction").textContent = "Saved result from your analysis.";
    $("#result-confidence-detail").textContent = `${score}% model confidence. This is informational only, not a diagnosis.`;
    $("#result-summary").textContent = `${modeTitle(entry.mode)} · Saved result`;
    $("#result-guidance-title").textContent = entry.guidanceTitle || (entry.concern
      ? "Professional assessment recommended"
      : entry.mode === "hair" ? "Hair & scalp information" : entry.mode === "nail" ? "Nail information" : "General care ideas");
    $("#result-guidance-note").textContent = entry.guidanceNote || (entry.concern
      ? "This saved result was flagged for professional assessment. It is not a diagnosis."
      : "Care ideas were not saved for this older analysis. This result is informational and is not a diagnosis.");
    $("#result-guidance-doctor-button").hidden = entry.guidanceTitle !== "Uncertain Lesion Match — Skincare Tips Withheld";
    const reportedWorsening = entry.mode !== "hair" && entry.symptoms?.change === "Getting worse";
    updateResultWarning(
      Boolean(entry.concern),
      reportedWorsening,
      entry.guidanceNote || ""
    );
    const tipsList = $("#skincare-tips");
    tipsList.replaceChildren();
    (Array.isArray(entry.skincareTips) ? entry.skincareTips : []).forEach((tip) => {
      const item = document.createElement("li");
      item.textContent = String(tip);
      tipsList.append(item);
    });
    tipsList.hidden = tipsList.children.length === 0;
    renderSavedRecommendations(entry);
    $("#result-confidence").dataset.count = String(score);
    $("#result-confidence").dataset.suffix = "%";
    renderHistoryFollowUps(entry);
    const detailPhoto = $("#history-detail-photo");
    const detailPhotoImage = $("#history-detail-photo-image");
    const photo = scanPhotoState(entry);
    detailPhoto.hidden = !photo.src && !photo.pending;
    detailPhotoImage.removeAttribute("data-scan-photo");
    detailPhotoImage.classList.toggle("sk", Boolean(photo.pending));
    if (photo.src || photo.pending) {
      const photoAlt = `Photo submitted for ${modeTitle(entry.mode)} analysis`;
      detailPhotoImage.dataset.alt = photoAlt;
      if (photo.src) {
        detailPhotoImage.src = photo.src;
        detailPhotoImage.alt = photoAlt;
      } else {
        detailPhotoImage.removeAttribute("src");
        detailPhotoImage.alt = "";
      }
      if (photo.pending) {
        detailPhotoImage.dataset.scanPhoto = entry.id;
        loadScanPhoto(entry.id);
      }
    } else {
      detailPhotoImage.removeAttribute("src");
      detailPhotoImage.alt = "";
    }

    if (!historyResultHomeParent) {
      historyResultHomeParent = historyResultStep.parentNode;
      historyResultHomeNextSibling = historyResultStep.nextSibling;
    }
    historyDetailSlot.append(historyResultStep);
    historyResultStep.classList.add("is-active");
    historyResultStep.removeAttribute("inert");
    historyResultStep.setAttribute("aria-hidden", "false");
    switchView("history");
    historyReturnParentId = entry.followUpOf || null;
    $("#history-return-button").textContent = "← View tracked history";
    $("#history-return-button").hidden = !historyReturnParentId;
    const savedAt = new Date(entry.createdAt);
    $("#history-detail-title").textContent = Number.isNaN(savedAt.getTime())
      ? modeTitle(entry.mode)
      : `${modeTitle(entry.mode)} · ${savedAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
    // Saved analyses open as a modal over the history list.
    if (historyDetail.hidden) {
      const opener = document.activeElement;
      historyDetailOpener = opener && opener !== document.body ? opener : null;
    }
    clearTimeout(historyDetailCloseTimer);
    historyDetail.classList.remove("is-closing");
    historyDetail.hidden = false;
    document.body.classList.add("history-modal-open");
    $(".history-detail-body", historyDetail).scrollTop = 0;
    runCounters($("#step-result"));
    drawRing($(".ring-result", $("#step-result")), score, 0.3);
    $("[data-close-history-detail]", historyDetail).focus({ preventScroll: true });
  }

  function renderSavedRecommendations(entry) {
    const ingredients = entry.mode === "skincare" && Array.isArray(entry.ingredients)
      ? entry.ingredients : [];
    const productContainer = $("#analysis-products");
    productContainer.replaceChildren();
    const productTitle = $("#product-results-title");
    const productDisclaimer = $("#product-disclaimer");
    ingredients.forEach((recommendation) => {
      if (recommendation && typeof recommendation === "object") {
        productContainer.append(createIngredientCard(recommendation, "Skincare ingredient"));
      }
    });
    refreshAnalysisProductCarousel();
    productTitle.textContent = ingredients.length ? (entry.productTitle || "Ingredients to look for") : "";
    productTitle.hidden = ingredients.length === 0;
    productDisclaimer.textContent = ingredients.length ? (entry.productDisclaimer || "") : "";
    productDisclaimer.hidden = ingredients.length === 0 || !entry.productDisclaimer;
  }

  const historyList = $("#history-list");
  const historyDetail = $("#history-detail");
  const historyDetailSlot = $("#history-detail-slot");
  const historyResultStep = $("#step-result");
  let historyResultHomeParent = null;
  let historyResultHomeNextSibling = null;
  let historyDetailOpener = null;
  let historyDetailCloseTimer = 0;

  function restoreHistoryResultToScan() {
    if (historyResultHomeParent) {
      if (historyResultHomeNextSibling?.parentNode === historyResultHomeParent) {
        historyResultHomeParent.insertBefore(historyResultStep, historyResultHomeNextSibling);
      } else {
        historyResultHomeParent.append(historyResultStep);
      }
      historyResultHomeParent = null;
      historyResultHomeNextSibling = null;
    }
    historyResultStep.classList.remove("is-active");
    historyResultStep.setAttribute("aria-hidden", "true");
    historyResultStep.setAttribute("inert", "");
  }

  function returnToHistoryList() {
    clearTimeout(historyDetailCloseTimer);
    restoreHistoryResultToScan();
    historyDetail.hidden = true;
    historyDetail.classList.remove("is-closing");
    document.body.classList.remove("history-modal-open");
    historyList.hidden = false;
    $("#history-return-button").hidden = true;
    historyReturnParentId = null;
    renderHistory();
    const opener = historyDetailOpener;
    historyDetailOpener = null;
    if (currentView !== "history") return;
    // renderHistory rebuilds the list, so refocus the matching card when possible.
    const index = opener?.dataset?.historyIndex;
    const target = (index != null && $(`[data-history-index="${index}"]`, historyList))
      || (opener?.isConnected ? opener : null)
      || $("[data-history-index]", historyList);
    target?.focus({ preventScroll: true });
  }

  // User-initiated close: let the modal fade out before its content moves back.
  function closeHistoryDetail() {
    if (historyDetail.hidden || historyDetail.classList.contains("is-closing")) return;
    historyDetail.classList.add("is-closing");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    historyDetailCloseTimer = setTimeout(returnToHistoryList, reduce ? 0 : 220);
  }

  $("[data-close-history-detail]", historyDetail).addEventListener("click", closeHistoryDetail);
  historyDetail.addEventListener("click", (event) => {
    if (event.target === historyDetail) closeHistoryDetail();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !historyDetail.hidden) closeHistoryDetail();
  });

  $("#history-return-button").addEventListener("click", () => {
    if (historyReturnParentId) {
      const parentIndex = getScans().findIndex((scan) => scan.id === historyReturnParentId);
      if (parentIndex >= 0) {
        openHistoryResult(parentIndex);
        return;
      }
    }
    returnToHistoryList();
  });
  $("#history-followups-previous").addEventListener("click", () => {
    updateHistoryFollowUpSlide(activeHistoryFollowUpIndex - 1);
  });
  $("#history-followups-next").addEventListener("click", () => {
    updateHistoryFollowUpSlide(activeHistoryFollowUpIndex + 1);
  });
  $("#history-followups-pagination").addEventListener("click", (event) => {
    const page = event.target.closest("[data-history-follow-up-page]");
    if (page) updateHistoryFollowUpSlide(Number(page.dataset.historyFollowUpPage));
  });
  historyList.addEventListener("click", (event) => {
    const item = event.target.closest("[data-history-index]");
    if (item) openHistoryResult(Number(item.dataset.historyIndex));
  });
  historyList.addEventListener("keydown", (event) => {
    const item = event.target.closest("[data-history-index]");
    if (!item || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    openHistoryResult(Number(item.dataset.historyIndex));
  });
  // With a cached copy, draw the real numbers now; without one, leave the
  // markup as is so the empty state does not flash before data arrives.
  if (scansLoaded) {
    clearPendingSlots();
    renderScanViews();
  }
  loadScans();
  setupPhotoPrivacySetting();

  async function setupPhotoPrivacySetting() {
    const toggle = $("#setting-photos-private");
    if (!toggle) return;
    const row = toggle.closest(".switch-row");
    setSkeleton([row], true);
    try {
      const response = await fetch("/api/me/settings", { headers: authHeaders(), cache: "no-store" });
      if (!response.ok) throw new Error();
      toggle.checked = Boolean((await response.json()).scan_photos_private);
      toggle.disabled = false;
    } catch {
      toggle.title = "This setting could not be loaded. Reload to try again.";
      return;
    } finally {
      setSkeleton([row], false);
    }
    toggle.addEventListener("change", async () => {
      const wanted = toggle.checked;
      toggle.disabled = true;
      try {
        const response = await fetch("/api/me/settings", {
          method: "PATCH",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ scan_photos_private: wanted }),
        });
        if (!response.ok) throw new Error();
        toast(wanted
          ? "Your scan photos are now private. Admins can't view them."
          : "Admins can now view your scan photos when reviewing a scan.");
      } catch {
        toggle.checked = !wanted;
        toast("Your photo privacy setting could not be saved. Please try again.");
      } finally {
        toggle.disabled = false;
      }
    });
  }

  /* ---------------- bubble menu bridge ---------------- */
  // The React Bits bubble menu (bubble-menu.js) drives navigation through this hook.
  window.skinwiseNav = { switchView, toast, currentView: () => currentView, logout };

  /* ---------------- entrance ---------------- */
  setupPagination($(".product-grid"), $("#products-pagination"), {
    threshold: 8,
    pageSize: 8,
  });
  loadProductCategories();
  if ($("#doctor-grid")) loadDoctors();

  // Components are already in the DOM by this point, so run immediately
  // rather than waiting for the window load event.
  (function enter() {
    // The top bar and overview are painted from the page markup, so they get
    // no entrance fade here: hiding them again would cause a pop-in.
    const initial = location.hash.replace("#", "");
    if (initial === "scan-start") beginScan();
    else if (initial === "progress") switchView("history");
    else if (initial === "sample-report") {
      beginScan();
      showStep("step-result");
      presentResult();
    }
    else if (initial.startsWith("product-")) openProduct(initial.slice(8));
    else if (initial && initial !== "overview" && $("#view-" + initial)) switchView(initial);
    else animateViewIn($("#view-overview"), { firstPaint: true });
  })();

  window.skinwiseReady = true;
  document.dispatchEvent(new CustomEvent("skinwise:ready"));
})();
