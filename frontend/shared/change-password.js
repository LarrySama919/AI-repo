/* Change password modal, shared by the User and Admin dashboards.
   Any element with [data-change-password] opens it. Sends
   POST /api/auth/change-password with the signed-in session token. */
window.skinwiseChangePassword = (() => {
  // Same rules as the API (auth_api.password_problems).
  const MIN_LENGTH = 8;
  const RULES = [
    [/[a-z]/, "a lowercase letter"],
    [/[A-Z]/, "an uppercase letter"],
    [/[0-9]/, "a number"],
    [/[^A-Za-z0-9\s]/, "a special character"],
  ];
  const RULES_HINT = `${MIN_LENGTH}+ characters, A–Z, a–z, 0–9 and a symbol`;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let dialog = null;
  let returnFocus = null;
  // Field state that the inputs alone cannot tell: the current password the
  // server last rejected, which fields were left at least once, and Caps Lock.
  let rejectedCurrent = null;
  const touched = new Set();
  const capsOn = {};

  // Lucide icons: lock, key-round, shield-check, eye, eye-off, check, x, circle-alert, arrow-up.
  const svg = (body, extra = "") =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
  const ICONS = {
    key: svg('<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>'),
    lock: svg('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    shield: svg('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>'),
    eye: svg('<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>', 'class="cpw-eye-on"'),
    eyeOff: svg('<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>', 'class="cpw-eye-off"'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'),
    close: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    alert: svg('<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>'),
    caps: svg('<path d="M9 18v-6H5l7-7 7 7h-4v6H9z"/>'),
  };

  const field = (name, label, icon, autocomplete, index) => `
    <div class="cpw-field" data-field="${name}" style="--i:${index}">
      <div class="cpw-input-wrap">
        <span class="cpw-field-icon">${icon}</span>
        <input class="cpw-input" id="cpw-${name}" name="${name}" type="password" placeholder=" "
          autocomplete="${autocomplete}" maxlength="128" spellcheck="false" autocapitalize="off" required
          aria-describedby="cpw-${name}-hint" aria-invalid="false" />
        <label class="cpw-label" for="cpw-${name}">${label}</label>
        <span class="cpw-state"><span class="cpw-state-ok">${ICONS.check}</span><span class="cpw-state-bad">${ICONS.close}</span></span>
        <button class="cpw-eye" type="button" aria-label="Show ${label.toLowerCase()}" aria-pressed="false" aria-controls="cpw-${name}">${ICONS.eye}${ICONS.eyeOff}</button>
      </div>
      <p class="cpw-hint" id="cpw-${name}-hint" hidden></p>
    </div>`;

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "cpw";
    dialog.setAttribute("aria-labelledby", "cpw-title");
    dialog.setAttribute("aria-describedby", "cpw-sub");
    dialog.innerHTML = `
      <div class="cpw-rim">
        <div class="cpw-panel">
          <button class="cpw-close" type="button" data-cpw-close aria-label="Close">${ICONS.close}</button>

          <div class="cpw-view cpw-main">
            <div class="cpw-emblem" aria-hidden="true">
              <span class="cpw-orbit"></span><span class="cpw-orbit is-inner"></span>
              <span class="cpw-emblem-core"></span>
              <svg class="cpw-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path class="cpw-lock-shackle" d="M7 11V7a5 5 0 0 1 10 0v4"/>
                <rect class="cpw-lock-body" x="3.5" y="11" width="17" height="10.5" rx="2.5"/>
                <rect x="3.5" y="11" width="17" height="10.5" rx="2.5"/>
                <path class="cpw-lock-hole" d="M12 15v2.5"/>
              </svg>
            </div>
            <h2 class="cpw-title" id="cpw-title">Change your password</h2>
            <p class="cpw-sub" id="cpw-sub">Confirm your current password, then choose a new one. Other devices will be signed out.</p>

            <div class="cpw-progress" aria-hidden="true"><span></span><span></span><span></span></div>

            <form class="cpw-form" novalidate>
              ${field("current", "Current password", ICONS.lock, "current-password", 0)}
              ${field("next", "New password", ICONS.key, "new-password", 1)}
              <div class="cpw-strength" data-score="0" aria-hidden="true"><i></i><i></i><i></i><i></i><b>${RULES_HINT}</b></div>
              ${field("confirm", "Confirm new password", ICONS.shield, "new-password", 2)}

              <div class="cpw-alert" role="alert" hidden>${ICONS.alert}<span></span></div>
              <p class="cpw-sr" aria-live="polite" data-cpw-live></p>

              <div class="cpw-actions">
                <button class="cpw-btn" type="button" data-cpw-close>Cancel</button>
                <button class="cpw-btn is-primary" type="submit" disabled><span class="cpw-spinner" aria-hidden="true"></span><span data-cpw-submit-label>Update password</span></button>
              </div>
            </form>
          </div>

          <div class="cpw-view cpw-success" hidden>
            <div class="cpw-seal" aria-hidden="true">
              <span class="cpw-seal-ring"></span><span class="cpw-seal-ring"></span><span class="cpw-seal-ring"></span>
              <span class="cpw-seal-core"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
            </div>
            <h2 class="cpw-title" tabindex="-1" data-cpw-success-title>Password updated</h2>
            <p class="cpw-sub" data-cpw-success-text>Use your new password the next time you sign in.</p>
            <div class="cpw-actions"><button class="cpw-btn is-primary" type="button" data-cpw-close>Done</button></div>
          </div>
        </div>
      </div>`;
    document.body.append(dialog);
    wire();
  }

  const $ = (selector) => dialog.querySelector(selector);
  const input = (name) => $(`#cpw-${name}`);

  function missing(password) {
    const gaps = [...password].length < MIN_LENGTH ? [`at least ${MIN_LENGTH} characters`] : [];
    return gaps.concat(RULES.filter(([re]) => !re.test(password)).map(([, label]) => label));
  }

  const listItems = (items) => (items.length < 2 ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

  function score(password) {
    if (!password) return 0;
    const met = RULES.length + 1 - missing(password).length;
    return met === RULES.length + 1 ? 4 : Math.min(3, Math.max(1, met - 1));
  }

  function setHint(name, error) {
    const hint = $(`#cpw-${name}-hint`);
    const text = error || (capsOn[name] ? "Caps Lock is on" : "");
    if (!text) {
      hint.hidden = true;
      hint.textContent = "";
      return;
    }
    const isError = Boolean(error);
    if (!hint.hidden && hint.dataset.text === text) return;
    hint.hidden = false;
    hint.dataset.text = text;
    hint.classList.toggle("is-error", isError);
    hint.innerHTML = `${isError ? ICONS.alert : ICONS.caps}<span></span>`;
    hint.querySelector("span").textContent = text;
  }

  function evaluate() {
    const current = input("current").value;
    const next = input("next").value;
    const confirm = input("confirm").value;

    const currentWrong = rejectedCurrent !== null && current === rejectedCurrent;
    const nextSame = next.length > 0 && next === current;
    const nextMissing = missing(next);
    const nextWeak = nextMissing.length > 0;
    // Mark the confirmation wrong as soon as it stops matching the start of the
    // new password, or once the person leaves it with a different value.
    const confirmWrong = confirm.length > 0
      && (!next.startsWith(confirm) || (touched.has("confirm") && confirm !== next));

    const valid = {
      current: current.length > 0 && !currentWrong,
      next: !nextWeak && !nextSame,
      confirm: confirm.length > 0 && confirm === next && !nextWeak && !nextSame,
    };
    const errors = {
      current: currentWrong ? "Incorrect password" : "",
      next: nextSame ? "Must be different from your current password"
        : nextWeak && next.length > 0 && touched.has("next") ? `Add ${listItems(nextMissing)}` : "",
      confirm: confirmWrong ? "Passwords do not match" : "",
    };

    const strength = score(next);
    const meter = $(".cpw-strength");
    meter.dataset.score = String(strength);
    meter.querySelector("b").textContent = !next ? RULES_HINT
      // When the field hint already lists the missing rules, keep the meter short.
      : nextWeak ? (errors.next ? ["", "Weak", "Fair", "Almost"][strength] : `Needs ${listItems(nextMissing)}`)
        : "Strong";

    Object.keys(valid).forEach((name) => {
      const box = $(`[data-field="${name}"]`);
      const bad = Boolean(errors[name]);
      if (bad && !box.classList.contains("is-invalid")) {
        // Restart the shake each time a field turns wrong.
        void box.offsetWidth;
      }
      box.classList.toggle("is-invalid", bad);
      box.classList.toggle("is-valid", valid[name] && !bad);
      input(name).setAttribute("aria-invalid", String(bad));
      setHint(name, errors[name]);
    });

    const steps = Object.values(valid);
    dialog.querySelectorAll(".cpw-progress span").forEach((dot, index) => dot.classList.toggle("is-done", steps[index]));
    $(".cpw-progress").style.setProperty("--cpw-progress", String(steps.filter(Boolean).length / steps.length));
    dialog.classList.toggle("is-unlocked", valid.current);
    $('button[type="submit"]').disabled = !steps.every(Boolean) || dialog.classList.contains("is-busy");
    return valid;
  }

  function showError(message) {
    const alert = $(".cpw-alert");
    alert.hidden = false;
    alert.querySelector("span").textContent = message;
    // Restart the slide-in so a repeated error is still noticed.
    alert.style.animation = "none";
    void alert.offsetWidth;
    alert.style.animation = "";
    dialog.classList.remove("is-error");
    void dialog.offsetWidth;
    dialog.classList.add("is-error");
  }

  function markCurrentWrong() {
    rejectedCurrent = input("current").value;
    evaluate();
    $("[data-cpw-live]").textContent = "Current password is incorrect.";
    input("current").focus();
    input("current").select();
  }

  function clearError() {
    $(".cpw-alert").hidden = true;
    dialog.classList.remove("is-error");
  }

  function setBusy(busy) {
    dialog.classList.toggle("is-busy", busy);
    $("[data-cpw-submit-label]").textContent = busy ? "Updating…" : "Update password";
    dialog.querySelectorAll(".cpw-input, .cpw-eye").forEach((el) => { el.disabled = busy; });
    evaluate();
  }

  function ripple(button, event) {
    if (reduceMotion.matches) return;
    const box = button.getBoundingClientRect();
    const dot = document.createElement("span");
    dot.className = "cpw-ripple";
    dot.style.left = `${(event.clientX || box.left + box.width / 2) - box.left}px`;
    dot.style.top = `${(event.clientY || box.top + box.height / 2) - box.top}px`;
    button.append(dot);
    dot.addEventListener("animationend", () => dot.remove());
  }

  async function submit(event) {
    event.preventDefault();
    ["current", "next", "confirm"].forEach((name) => touched.add(name));
    const valid = evaluate();
    if (!valid.current || !valid.next || !valid.confirm) return;
    clearError();
    setBusy(true);
    const headers = window.skinwiseSession?.authHeaders?.() || {};
    let response = null;
    let data = {};
    try {
      response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          current_password: input("current").value,
          new_password: input("next").value,
          confirm_password: input("confirm").value,
        }),
      });
      data = await response.json().catch(() => ({}));
    } catch {
      response = null;
    }
    // Re-enable the fields before an error tries to focus one of them.
    setBusy(false);
    if (!response) {
      showError("Could not reach the server. Check your connection and try again.");
      return;
    }
    if (response.status === 401) {
      showError("Your session ended. Sign in again to change your password.");
      setTimeout(() => window.skinwiseSession?.end?.(), 1800);
      return;
    }
    if (response.status === 400) {
      markCurrentWrong();
      return;
    }
    if (!response.ok) {
      const detail = typeof data.detail === "string" ? data.detail
        : Array.isArray(data.detail) ? `Your new password needs ${RULES_HINT}.`
          : "Your password could not be changed. Try again.";
      showError(detail);
      return;
    }
    showSuccess(Number(data.other_sessions_signed_out) || 0);
  }

  function showSuccess(signedOut) {
    dialog.classList.remove("is-unlocked");
    $(".cpw-main").hidden = true;
    const success = $(".cpw-success");
    $("[data-cpw-success-text]").textContent = signedOut > 0
      ? `${signedOut} other ${signedOut === 1 ? "device was" : "devices were"} signed out. Use your new password the next time you sign in.`
      : "Use your new password the next time you sign in.";
    success.hidden = false;
    $("[data-cpw-live]").textContent = "Password updated.";
    $("[data-cpw-success-title]").focus();
  }

  function reset() {
    dialog.querySelector("form").reset();
    dialog.querySelectorAll(".cpw-field").forEach((box) => box.classList.remove("is-valid", "is-invalid"));
    dialog.querySelectorAll(".cpw-eye").forEach((eye) => {
      eye.setAttribute("aria-pressed", "false");
      const name = eye.getAttribute("aria-controls");
      document.getElementById(name).type = "password";
      eye.setAttribute("aria-label", `Show ${eye.closest(".cpw-field").querySelector(".cpw-label").textContent.toLowerCase()}`);
    });
    rejectedCurrent = null;
    touched.clear();
    Object.keys(capsOn).forEach((name) => { capsOn[name] = false; });
    $(".cpw-main").hidden = false;
    $(".cpw-success").hidden = true;
    $("[data-cpw-live]").textContent = "";
    clearError();
    dialog.classList.remove("is-busy", "is-unlocked", "is-closing");
    evaluate();
  }

  function close() {
    if (!dialog?.open || dialog.classList.contains("is-closing")) return;
    const finish = () => {
      dialog.close();
      dialog.classList.remove("is-closing");
      // Clear typed passwords from the page as soon as the modal is gone.
      dialog.querySelector("form").reset();
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
      returnFocus = null;
    };
    if (reduceMotion.matches) return finish();
    dialog.classList.add("is-closing");
    setTimeout(finish, 280);
  }

  function open(trigger) {
    if (!dialog) build();
    returnFocus = trigger || document.activeElement;
    reset();
    dialog.showModal();
    // Replay the staggered field entrance on every open.
    dialog.querySelectorAll(".cpw-field").forEach((box) => {
      box.style.animation = "none";
      void box.offsetWidth;
      box.style.animation = "";
    });
    requestAnimationFrame(() => input("current").focus());
  }

  function wire() {
    const form = dialog.querySelector("form");
    form.addEventListener("submit", submit);
    form.addEventListener("input", (event) => {
      clearError();
      evaluate();
    });
    form.querySelectorAll(".cpw-input").forEach((el) => {
      const name = el.name;
      const caps = (event) => {
        if (typeof event.getModifierState !== "function") return;
        const on = event.getModifierState("CapsLock");
        if (capsOn[name] === on) return;
        capsOn[name] = on;
        evaluate();
      };
      el.addEventListener("keyup", caps);
      el.addEventListener("keydown", caps);
      el.addEventListener("blur", () => {
        capsOn[name] = false;
        if (el.value) touched.add(name);
        evaluate();
      });
    });
    dialog.querySelectorAll(".cpw-eye").forEach((eye) => {
      eye.addEventListener("click", () => {
        const target = document.getElementById(eye.getAttribute("aria-controls"));
        const showing = eye.getAttribute("aria-pressed") === "true";
        target.type = showing ? "password" : "text";
        eye.setAttribute("aria-pressed", String(!showing));
        const label = eye.closest(".cpw-field").querySelector(".cpw-label").textContent.toLowerCase();
        eye.setAttribute("aria-label", `${showing ? "Show" : "Hide"} ${label}`);
        target.focus({ preventScroll: true });
        const end = target.value.length;
        target.setSelectionRange(end, end);
      });
    });
    dialog.querySelectorAll(".cpw-btn").forEach((button) => button.addEventListener("pointerdown", (event) => ripple(button, event)));
    dialog.querySelectorAll("[data-cpw-close]").forEach((button) => button.addEventListener("click", close));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      if (!dialog.classList.contains("is-busy")) close();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog || dialog.classList.contains("is-busy")) return;
      close();
    });
    // Gentle 3D tilt of the lock emblem following the pointer.
    const emblem = $(".cpw-emblem");
    dialog.addEventListener("pointermove", (event) => {
      if (reduceMotion.matches || event.pointerType !== "mouse") return;
      const box = emblem.getBoundingClientRect();
      const dx = (event.clientX - (box.left + box.width / 2)) / window.innerWidth;
      const dy = (event.clientY - (box.top + box.height / 2)) / window.innerHeight;
      emblem.style.setProperty("--cpw-tilt-y", `${(dx * 40).toFixed(2)}deg`);
      emblem.style.setProperty("--cpw-tilt-x", `${(-dy * 40).toFixed(2)}deg`);
    });
  }

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-change-password]");
    if (!trigger) return;
    event.preventDefault();
    open(trigger);
  });

  return { open, close };
})();
