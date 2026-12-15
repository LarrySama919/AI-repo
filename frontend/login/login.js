const authForm = document.querySelector("#auth-form");

if (authForm) {
  const PASSWORD_MIN = 8;
  // Same rules as the API (auth_api.password_problems): 8+ characters with a
  // lowercase letter, an uppercase letter, a number and a special character.
  const PASSWORD_RULES = [
    [/[a-z]/, "a lowercase letter"],
    [/[A-Z]/, "an uppercase letter"],
    [/[0-9]/, "a number"],
    [/[^A-Za-z0-9\s]/, "a special character"],
  ];
  const PASSWORD_HINT = `Use ${PASSWORD_MIN}+ characters with upper and lowercase letters, a number and a special character`;

  const params = new URLSearchParams(window.location.search);
  const initialParamCount = [...params.keys()].length;
  let isSignUp = params.get("mode") === "signup";
  let view = "login";

  const body = document.body;
  const panel = document.querySelector(".auth-panel");
  const cap = document.querySelector(".auth-card-cap");
  const formWrap = document.querySelector("#auth-form-wrap");
  const title = document.querySelector("#auth-title");
  const intro = document.querySelector("#auth-intro");
  const submitLabel = document.querySelector("#submit-label");
  const submitButton = authForm.querySelector(".submit-button");
  const switchRow = document.querySelector("#auth-switch");
  const switchText = document.querySelector("#auth-switch-text");
  const switchLink = document.querySelector("#auth-switch-link");
  const nameGroup = document.querySelector("#name-group");
  const fullName = document.querySelector("#full-name");
  const email = document.querySelector("#email");
  const confirmGroup = document.querySelector("#confirm-group");
  const confirmPassword = document.querySelector("#confirm-password");
  const rememberRow = document.querySelector("#remember-row");
  const forgotTab = document.querySelector("#forgot-tab");
  const forgotPassword = document.querySelector("#forgot-password");
  const backToLoginButton = document.querySelector("#back-to-login");
  const password = document.querySelector("#password");
  const message = document.querySelector("#form-message");
  const signupStrength = document.querySelector('[data-strength-for="password"]');

  const otpForm = document.querySelector("#otp-form");
  const code = document.querySelector("#otp-code");
  const otpSlots = [...document.querySelectorAll(".otp-slot")];
  const otpSlotsGroup = document.querySelector(".otp-slots");
  const verifyButton = document.querySelector("#verify-code");
  const verifyLabel = verifyButton.querySelector(".btn-label");
  const resendButton = document.querySelector("#resend-code");
  const otpStatus = document.querySelector("#otp-status");
  const otpProgress = document.querySelector("#otp-progress");
  const otpRestart = document.querySelector("#otp-restart");
  const otpTimer = document.querySelector("#otp-timer");
  const otpClock = document.querySelector(".otp-clock");
  const otpClockFill = document.querySelector("#otp-clock-fill");
  const resetForm = document.querySelector("#reset-form");
  const resetEmail = document.querySelector("#reset-email");
  const resetStatus = document.querySelector("#reset-status");
  const resetProgress = document.querySelector("#reset-progress");
  const sendCodeButton = resetForm.querySelector("[type=submit]");
  const sendCodeLabel = document.querySelector("#send-code-label");
  const newPasswordForm = document.querySelector("#new-password-form");
  const newPassword = document.querySelector("#new-password");
  const newPasswordConfirm = document.querySelector("#new-password-confirm");
  const newPasswordStatus = document.querySelector("#new-password-status");
  const newStrength = document.querySelector('[data-strength-for="new-password"]');
  const savePassword = document.querySelector("#save-password");
  const passwordRestart = newPasswordForm.querySelector("[data-reset-restart]");
  const pendingKey = "skinwise.pendingOtp";

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EASE = "cubic-bezier(.22, 1, .36, 1)";

  let pending;
  let linkCode;
  let handingOff = false;
  let timer;
  let busy = false;
  let resetRequest;
  let verifiedReset;
  let resetExpiryTimer;
  let ready = false;

  // ---------- Motion helpers ----------
  function animateOnce(element, frames, options) {
    if (prefersReducedMotion || !element || typeof element.animate !== "function") return null;
    const animation = element.animate(frames, { fill: "both", ...options });
    animation.addEventListener("finish", () => animation.cancel(), { once: true });
    return animation;
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, prefersReducedMotion ? 0 : ms));

  function restartClass(element, className) {
    if (prefersReducedMotion) return;
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
    element.addEventListener("animationend", () => element.classList.remove(className), { once: true });
  }

  function shake(element) {
    animateOnce(element, [
      { transform: "translateX(0)" },
      { transform: "translateX(-6px)" },
      { transform: "translateX(5px)" },
      { transform: "translateX(-3px)" },
      { transform: "translateX(2px)" },
      { transform: "translateX(0)" },
    ], { duration: 360, easing: "ease-out" });
  }

  // A small squash of the cap tab when something goes wrong.
  function signalError() {
    restartClass(cap, "is-bumping");
    window.authBg?.pulse("error");
  }

  function setTitle(text) {
    if (title.textContent === text) return;
    title.textContent = text;
    if (ready) restartClass(title, "is-flipping");
  }

  // Stagger in what is visible in the card.
  function enterItems(direction = 0) {
    if (prefersReducedMotion) return;
    const form = formWrap.querySelector(".auth-form:not([hidden])");
    const items = [
      document.querySelector("#auth-eyebrow"),
      intro,
      ...(form ? [...form.children] : []),
      switchRow,
    ].filter((el) => el && !el.hidden && !el.classList.contains("auth-announcement") && el.getClientRects().length);
    items.forEach((el, index) => {
      // On first load the card itself is already rising, so content only fades in.
      const from = ready ? "translateY(8px)" : "none";
      el.animate([
        { opacity: 0, transform: from },
        { opacity: 1, transform: "none" },
      ], { duration: ready ? 420 : 500, delay: (ready ? 40 : 250) + index * 40, easing: EASE, fill: "backwards" });
    });
  }

  // Run a DOM change, then glide the card to its new height and bring the new content in.
  function transition(update, direction = 1) {
    const before = formWrap.getBoundingClientRect().height;
    update();
    if (prefersReducedMotion) return;
    const after = formWrap.getBoundingClientRect().height;
    if (ready && Math.abs(after - before) > 2) {
      formWrap.style.overflowY = "clip"; // vertical only, so field edges and focus rings are never cut at the sides
      const resize = formWrap.animate([{ height: before + "px" }, { height: after + "px" }], { duration: 440, easing: EASE });
      const done = () => { formWrap.style.overflowY = ""; };
      resize.addEventListener("finish", done, { once: true });
      resize.addEventListener("cancel", done, { once: true });
    }
    enterItems(direction);
  }

  // ---------- Views: login, signup, reset, otp, newpass ----------
  // The bottom tab stays put; only its button changes, with a quick cross-fade.
  function setTab(name) {
    const showForgot = name === "login";
    const showBack = name === "reset" || name === "otp" || name === "newpass";
    const changed = forgotPassword.hidden === showForgot || backToLoginButton.hidden === showBack;
    forgotPassword.hidden = !showForgot;
    backToLoginButton.hidden = !showBack;
    forgotTab.hidden = !showForgot && !showBack;
    if (!changed || !ready || forgotTab.hidden) return;
    animateOnce(showForgot ? forgotPassword : backToLoginButton, [
      { opacity: 0 },
      { opacity: 1 },
    ], { duration: 260, delay: 120, easing: "ease-out" });
  }

  function setView(name) {
    view = name;
    body.dataset.view = name;
    const isAuth = name === "login" || name === "signup";
    authForm.hidden = !isAuth;
    resetForm.hidden = name !== "reset";
    otpForm.hidden = name !== "otp";
    newPasswordForm.hidden = name !== "newpass";
    switchRow.hidden = !isAuth;
    setTab(name);
  }

  function applyMode(signup) {
    isSignUp = signup;
    document.title = signup ? "Create an account — Skinwise" : "Sign in — Skinwise";
    setTitle(signup ? "Create your account" : "Welcome back");
    intro.textContent = signup
      ? "Save your check-ins and revisit them whenever you need."
      : "Sign in to continue to your personal skin space.";
    submitLabel.textContent = signup ? "Create account" : "Sign in";
    nameGroup.hidden = !signup;
    fullName.required = signup;
    confirmGroup.hidden = !signup;
    confirmPassword.required = signup;
    password.autocomplete = signup ? "new-password" : "current-password";
    password.placeholder = signup ? "Create a password" : "Enter your password";
    password.minLength = signup ? PASSWORD_MIN : 1;
    password.maxLength = 128;
    rememberRow.hidden = signup;
    signupStrength.hidden = !signup;
    switchText.textContent = signup ? "Already have an account?" : "New to Skinwise?";
    switchLink.textContent = signup ? "Sign in" : "Create an account";
    switchLink.href = signup ? "login.html" : "login.html?mode=signup";
    updateStrength(password, signupStrength);
    updateMatch(password, confirmPassword);
    showMessage("");
    setView(signup ? "signup" : "login");
  }

  // Switch between sign in and create account without a reload.
  switchLink.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    event.preventDefault();
    const signup = !isSignUp;
    history.replaceState(null, "", signup ? "login.html?mode=signup" : "login.html");
    transition(() => applyMode(signup), signup ? 1 : -1);
    (signup ? fullName : email).focus({ preventScroll: true });
  });

  // ---------- Messages ----------
  function showMessage(text, type = "") {
    message.className = type ? `form-message is-${type}` : "form-message";
    message.textContent = text;
    if (!text) return;
    animateOnce(message, [
      { opacity: 0, transform: "translateY(-5px)" },
      { opacity: 1, transform: "translateY(0)" },
    ], { duration: 230, easing: "ease-out" });
  }

  function showRecoveryStatus(element, text, isError = false) {
    element.classList.toggle("is-error", isError);
    element.textContent = text;
  }

  function showInputError(element, text, input) {
    showRecoveryStatus(element, text, true);
    input.setAttribute("aria-invalid", "true");
    input.focus();
    shake(input.parentElement);
    signalError();
  }

  // ---------- Password helpers ----------
  document.querySelectorAll("[data-password-toggle]").forEach((toggle) => {
    toggle.addEventListener("click", () => {
      const target = toggle.closest(".password-wrap").querySelector("input");
      const shouldShow = target.type === "password";
      target.type = shouldShow ? "text" : "password";
      toggle.textContent = shouldShow ? "Hide" : "Show";
      toggle.setAttribute("aria-label", shouldShow ? "Hide password" : "Show password");
      toggle.setAttribute("aria-pressed", String(shouldShow));
      animateOnce(toggle, [
        { opacity: 0.4, transform: "translateY(-50%) scale(.9)" },
        { opacity: 1, transform: "translateY(-50%) scale(1)" },
      ], { duration: 220, easing: "cubic-bezier(.34,1.56,.64,1)" });
    });
  });

  document.querySelectorAll('input[type="password"]').forEach((input) => {
    const hint = input.closest(".field-group")?.querySelector(".caps-hint");
    if (!hint) return;
    const check = (event) => {
      if (typeof event.getModifierState === "function") hint.hidden = !event.getModifierState("CapsLock");
    };
    input.addEventListener("keydown", check);
    input.addEventListener("keyup", check);
    input.addEventListener("blur", () => { hint.hidden = true; });
  });

  function passwordMissing(value) {
    const missing = [...value].length < PASSWORD_MIN ? [`at least ${PASSWORD_MIN} characters`] : [];
    return missing.concat(PASSWORD_RULES.filter(([pattern]) => !pattern.test(value)).map(([, label]) => label));
  }

  function listItems(items) {
    return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  function passwordError(value) {
    const missing = passwordMissing(value);
    return missing.length ? `Your password needs ${listItems(missing)}.` : "";
  }

  function scorePassword(value) {
    if (!value) return 0;
    const met = PASSWORD_RULES.length + 1 - passwordMissing(value).length;
    return met === PASSWORD_RULES.length + 1 ? 4 : Math.min(3, Math.max(1, met - 1));
  }

  function updateStrength(input, meter) {
    if (!meter) return;
    const length = [...input.value].length;
    const score = scorePassword(input.value);
    meter.dataset.score = String(score);
    const missing = passwordMissing(input.value);
    let label = PASSWORD_HINT;
    if (length > 128) label = "Use 128 characters or fewer";
    else if (length && missing.length) label = `Add ${listItems(missing)}`;
    else if (length) label = "Strong password";
    const text = meter.querySelector(".strength-text");
    if (text.textContent !== label) text.textContent = label;
  }

  function updateMatch(first, second) {
    second.closest(".password-wrap").classList.toggle("is-match", !!second.value && second.value === first.value);
  }

  password.addEventListener("input", () => {
    if (isSignUp) updateStrength(password, signupStrength);
    updateMatch(password, confirmPassword);
  });
  confirmPassword.addEventListener("input", () => updateMatch(password, confirmPassword));
  newPassword.addEventListener("input", () => {
    updateStrength(newPassword, newStrength);
    updateMatch(newPassword, newPasswordConfirm);
  });
  newPasswordConfirm.addEventListener("input", () => updateMatch(newPassword, newPasswordConfirm));
  authForm.addEventListener("input", (event) => event.target.removeAttribute("aria-invalid"));

  // ---------- Session ----------
  function dashboardForRole(role) {
    if (role === "admin") return "../Admin/dashboard.html";
    if (role === "moderator") return "../Moderator/dashboard.html";
    return "../User/dashboard.html" + (params.get("next") === "scan-start" ? "#scan-start" : "");
    return "../User/dashboard.html";
  }

  async function resumeRememberedLogin() {
    const token = localStorage.getItem("skinwise.access_token");
    if (!token || isSignUp || initialParamCount || pending || handingOff) return;
    try {
      const result = await fetch("/api/auth/session", {
        headers: { Authorization: "Bearer " + token }, cache: "no-store",
      });
      if (token !== localStorage.getItem("skinwise.access_token") || view !== "login") return;
      if (result.ok) {
        const session = await result.json();
        localStorage.setItem("skinwise.user", JSON.stringify(session.user));
        window.location.replace(dashboardForRole(session.user.role));
      } else if (result.status === 401) {
        localStorage.removeItem("skinwise.access_token");
        localStorage.removeItem("skinwise.user");
      }
    } catch {
      // Keep the sign-in form available when the session check is offline.
    }
  }

  function apiErrorMessage(payload, status) {
    if (typeof payload?.detail === "string") return payload.detail;
    if (Array.isArray(payload?.detail)) {
      return payload.detail.map((item) => item.msg).filter(Boolean).join(" ");
    }
    if (status === 409) return "An account with this email already exists.";
    if (status === 401) return "Invalid email or password.";
    return "The request could not be completed. Please try again.";
  }

  async function post(path, payloadBody) {
    let response;
    try {
      response = await fetch("/api/auth/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadBody),
      });
    } catch {
      throw new Error("Couldn’t connect. Check your connection and try again.");
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (payload.detail?.locked_until) {
        const time = new Date(payload.detail.locked_until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        throw new Error("Too many failed attempts. You can try again at " + time + ".");
      }
      const error = new Error(apiErrorMessage(payload, response.status));
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function setBusy(button, isBusy, label) {
    const target = button.querySelector(".btn-label") || button;
    if (isBusy) {
      button.dataset.idleLabel = target.textContent;
      target.textContent = label;
      button.setAttribute("aria-busy", "true");
    } else {
      if (button.dataset.idleLabel) target.textContent = button.dataset.idleLabel;
      button.removeAttribute("aria-busy");
    }
  }

  // ---------- One-time code ----------
  function renderOtpSlots() {
    const focused = document.activeElement === code;
    const start = code.selectionStart;
    const end = code.selectionEnd;
    const active = Math.min(start, otpSlots.length - 1);
    otpSlots.forEach((slot, index) => {
      slot.classList.toggle("is-active", focused && start === end && index === active);
      slot.classList.toggle("is-selected", focused && index >= start && index < end);
      const digit = code.value[index] || "";
      if (slot.textContent === digit) return;
      slot.textContent = digit;
      if (digit) {
        animateOnce(slot, [
          { transform: "translateY(5px) scale(.9)", opacity: 0.4 },
          { transform: "translateY(-2px) scale(1.05)", opacity: 1, offset: 0.6 },
          { transform: "none", opacity: 1 },
        ], { duration: 260, easing: "ease-out" });
      }
    });
  }

  function updateOtpCode(event) {
    const digits = code.value.replace(/\D/g, "").slice(0, otpSlots.length);
    if (code.value !== digits) {
      const position = code.value.slice(0, code.selectionStart).replace(/\D/g, "").length;
      code.value = digits;
      code.setSelectionRange(position, position);
    }
    code.removeAttribute("aria-invalid");
    showRecoveryStatus(otpStatus, "");
    renderOtpSlots();
    // Verify as soon as the sixth digit is typed or pasted.
    if (event && digits.length === otpSlots.length && !busy && !verifyButton.disabled) submitChallenge(false);
  }

  function showOtpError(text) {
    showRecoveryStatus(otpStatus, text, true);
    code.setAttribute("aria-invalid", "true");
    code.focus();
    shake(otpSlotsGroup);
    signalError();
  }

  for (const eventName of ["focus", "blur", "select", "selectionchange", "keyup"]) {
    code.addEventListener(eventName, renderOtpSlots);
  }
  code.addEventListener("input", updateOtpCode);
  function insertOtpText(text, event) {
    const digits = String(text || "").replace(/\D/g, "");
    if (!digits) return false;
    const wholeCode = digits.length >= otpSlots.length;
    const start = wholeCode ? 0 : code.selectionStart;
    const end = wholeCode ? code.value.length : code.selectionEnd;
    const space = otpSlots.length - (code.value.length - (end - start));
    if (!space) return false;
    code.setRangeText(digits.slice(0, space), start, end, "end");
    updateOtpCode(event);
    return true;
  }

  code.addEventListener("paste", (event) => {
    if (code.readOnly) return;
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    insertOtpText(text, event);
  });

  // "Paste code" button: reads a code copied from the email (needs Clipboard API).
  const pasteButton = document.querySelector("#paste-code");
  if (pasteButton && navigator.clipboard?.readText) {
    pasteButton.hidden = false;
    pasteButton.addEventListener("click", async (event) => {
      if (code.readOnly || busy) return;
      let text = "";
      try {
        text = await navigator.clipboard.readText();
      } catch {
        showRecoveryStatus(otpStatus, "Clipboard access was blocked. Long-press the box to paste instead.", true);
        code.focus();
        return;
      }
      const match = text.match(/\b\d{6}\b/) || [text.replace(/\D/g, "")];
      if (match[0].length !== otpSlots.length) {
        showRecoveryStatus(otpStatus, "No 6-digit code found on your clipboard.", true);
        code.focus();
        return;
      }
      code.value = "";
      code.focus();
      insertOtpText(match[0], event);
    });
  }
  code.addEventListener("click", (event) => {
    if (event.detail !== 1 || code.selectionStart !== code.selectionEnd) return;
    const index = otpSlots.findIndex((slot) => event.clientX < slot.getBoundingClientRect().right);
    const start = index < 0 ? code.value.length : Math.min(index, code.value.length);
    code.setSelectionRange(start, Math.min(start + 1, code.value.length));
    renderOtpSlots();
  });

  function tick() {
    if (!pending) return;
    const leftMs = Math.max(0, Date.parse(pending.expires_at) - Date.now());
    const left = Math.ceil(leftMs / 1000);
    const timerText = left
      ? "Expires in " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
      : "Code expired";
    if (otpTimer.textContent !== timerText) otpTimer.textContent = timerText;
    const total = pending.total || leftMs || 1;
    otpClockFill.style.transform = `scaleX(${Math.min(1, leftMs / total)})`;
    otpClock.classList.toggle("is-low", left <= 30);
    verifyButton.disabled = busy || !left;
    resendButton.disabled = busy || left > 0;
    otpRestart.disabled = busy;
  }

  // Reads the one-tap link from the code email (#c=…&code=…&p=…&e=…), then
  // clears it from the address bar so the code isn't left in history.
  function readEmailLink() {
    if (!window.location.hash) return null;
    const link = new URLSearchParams(window.location.hash.slice(1));
    const challenge = link.get("c");
    const linkedCode = link.get("code");
    const purpose = link.get("p");
    if (!challenge || !/^[0-9]{6}$/.test(linkedCode || "")
      || !["login", "registration", "reset_password"].includes(purpose)) return null;
    history.replaceState(null, "", window.location.pathname + window.location.search);
    return { challenge, code: linkedCode, purpose, expires_at: link.get("e") || new Date(Date.now() + 60000).toISOString() };
  }

  function maskEmail(address) {
    const at = address.lastIndexOf("@");
    return address.slice(0, 1) + "***" + address.slice(at);
  }

  function showChallenge(payload, purpose, address, remember) {
    clearTimeout(resetExpiryTimer);
    verifiedReset = undefined;
    newPasswordForm.reset();
    const leftMs = Date.parse(payload.expires_at) - Date.now();
    const total = payload.total || (Number.isFinite(leftMs) && leftMs > 0 ? leftMs : undefined);
    pending = { challenge: payload.challenge, expires_at: payload.expires_at, purpose, email: address, remember, total };
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    const sameView = view === "otp";
    const update = () => {
      setView("otp");
      setTitle("Check your email");
      intro.textContent = !address
        ? "Confirming the code from your email."
        : purpose === "reset_password"
          ? "If " + maskEmail(address) + " is registered, you’ll get a reset code there."
          : "We sent a code to " + maskEmail(address) + ".";
      verifyLabel.textContent = { login: "Verify and sign in", registration: "Verify email", reset_password: "Verify code" }[purpose];
      otpRestart.hidden = purpose !== "reset_password";
      otpSlotsGroup.classList.remove("is-verified");
      showRecoveryStatus(otpStatus, "");
      code.value = "";
      code.readOnly = false;
      code.removeAttribute("aria-invalid");
      if (linkCode) {
        // Opened from the email button: fill the code and verify without typing.
        code.value = linkCode;
        linkCode = undefined;
        renderOtpSlots();
        setTimeout(() => submitChallenge(false), 450);
      }
    };
    if (sameView) update();
    else transition(update, 1);
    code.focus({ preventScroll: true });
    renderOtpSlots();
    clearInterval(timer);
    tick();
    timer = setInterval(tick, 500);
  }

  function expireVerifiedReset(text) {
    clearTimeout(resetExpiryTimer);
    verifiedReset = undefined;
    newPasswordForm.reset();
    updateStrength(newPassword, newStrength);
    updateMatch(newPassword, newPasswordConfirm);
    savePassword.disabled = true;
    showRecoveryStatus(newPasswordStatus, text, true);
  }

  function showNewPassword(result) {
    const expires = Date.parse(result.expires_at);
    if (!result.reset_token || !Number.isFinite(expires)) {
      throw new Error("Couldn’t start the password reset. Request a new code and try again.");
    }
    resetEmail.value = pending.email;
    clearInterval(timer);
    pending = undefined;
    sessionStorage.removeItem(pendingKey);
    code.value = "";
    renderOtpSlots();
    verifiedReset = result.reset_token;
    transition(() => {
      setView("newpass");
      setTitle("Choose a new password");
      intro.textContent = `Code verified. ${PASSWORD_HINT}.`;
      showRecoveryStatus(newPasswordStatus, "");
      newPassword.removeAttribute("aria-invalid");
      newPasswordConfirm.removeAttribute("aria-invalid");
      updateStrength(newPassword, newStrength);
      updateMatch(newPassword, newPasswordConfirm);
      savePassword.disabled = false;
    }, 1);
    newPassword.focus({ preventScroll: true });
    resetExpiryTimer = setTimeout(() => {
      expireVerifiedReset("Your password reset expired. Request a new code.");
    }, Math.max(0, expires - Date.now()));
  }

  function finishLogin(payload) {
    const storage = payload.remember_me ? localStorage : sessionStorage;
    const other = payload.remember_me ? sessionStorage : localStorage;
    other.removeItem("skinwise.access_token");
    other.removeItem("skinwise.user");
    storage.setItem("skinwise.access_token", payload.access_token);
    storage.setItem("skinwise.user", JSON.stringify(payload.user));
    window.location.assign(dashboardForRole(payload.user.role));
  }

  function backToLogin() {
    clearInterval(timer);
    clearTimeout(resetExpiryTimer);
    pending = undefined;
    verifiedReset = undefined;
    resetRequest = undefined;
    setResetSending(false);
    sessionStorage.removeItem(pendingKey);
    newPasswordForm.reset();
    code.value = "";
    renderOtpSlots();
    history.replaceState(null, "", "login.html");
    transition(() => applyMode(false), -1);
    email.focus({ preventScroll: true });
  }

  backToLoginButton.addEventListener("click", backToLogin);

  // ---------- Sign in / create account ----------
  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const weakPassword = isSignUp && passwordError(password.value);
    if (weakPassword) {
      showMessage(weakPassword, "error");
      password.setAttribute("aria-invalid", "true");
      shake(password.parentElement);
      signalError();
      password.focus();
      return;
    }
    if (isSignUp && password.value !== confirmPassword.value) {
      showMessage("Those passwords do not match.", "error");
      confirmPassword.setAttribute("aria-invalid", "true");
      shake(confirmPassword.parentElement);
      signalError();
      confirmPassword.focus();
      return;
    }
    submitButton.disabled = true;
    forgotPassword.disabled = true;
    setBusy(submitButton, true, isSignUp ? "Creating…" : "Signing in…");
    const data = new FormData(authForm);
    const requestBody = { email: data.get("email").trim(), password: password.value };
    if (isSignUp) requestBody.full_name = data.get("name").trim();
    try {
      showMessage("Sending your code…");
      const result = await post(isSignUp ? "register" : "login", requestBody);
      showChallenge(result, isSignUp ? "registration" : "login", requestBody.email, !!data.get("remember"));
      showMessage("");
      password.value = confirmPassword.value = "";
      updateStrength(password, signupStrength);
      updateMatch(password, confirmPassword);
    } catch (error) {
      showMessage(error.message, "error");
      signalError();
    } finally {
      setBusy(submitButton, false);
      submitButton.disabled = false;
      forgotPassword.disabled = false;
    }
  });

  // ---------- Forgot password ----------
  function setResetSending(sending) {
    sendCodeButton.disabled = sending;
    resetEmail.readOnly = sending;
    sendCodeLabel.textContent = sending ? "Sending…" : "Send code";
    if (sending) sendCodeButton.setAttribute("aria-busy", "true");
    else sendCodeButton.removeAttribute("aria-busy");
    resetProgress.textContent = sending ? "Sending a reset code." : "";
  }

  function openReset(address) {
    clearInterval(timer);
    pending = undefined;
    sessionStorage.removeItem(pendingKey);
    clearTimeout(resetExpiryTimer);
    verifiedReset = undefined;
    resetRequest = undefined;
    setResetSending(false);
    resetEmail.value = address || "";
    resetEmail.removeAttribute("aria-invalid");
    showRecoveryStatus(resetStatus, "");
    transition(() => {
      setView("reset");
      setTitle("Reset your password");
      intro.textContent = "We’ll email you a code to reset your password.";
    }, 1);
    (resetEmail.value ? sendCodeButton : resetEmail).focus({ preventScroll: true });
  }

  forgotPassword.addEventListener("click", () => openReset(email.value.trim()));
  for (const button of [otpRestart, passwordRestart]) {
    button.addEventListener("click", () => openReset(pending?.email ?? resetEmail.value));
  }

  [
    [resetEmail, resetStatus],
    [newPassword, newPasswordStatus],
    [newPasswordConfirm, newPasswordStatus],
  ].forEach(([input, status]) => {
    input.addEventListener("input", () => {
      input.removeAttribute("aria-invalid");
      if (input === newPassword || input === newPasswordConfirm) {
        newPasswordConfirm.removeAttribute("aria-invalid");
        if (!verifiedReset) return;
      }
      showRecoveryStatus(status, "");
    });
  });

  resetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (resetRequest) return;
    const address = resetEmail.value.trim();
    if (!resetEmail.validity.valid || !address || address.length > 255) {
      showInputError(resetStatus, "Enter a valid email address.", resetEmail);
      return;
    }
    const request = Symbol();
    resetRequest = request;
    showRecoveryStatus(resetStatus, "");
    setResetSending(true);
    try {
      const result = await post("forgot-password", { email: address });
      if (resetRequest !== request || view !== "reset") return;
      showChallenge(result, "reset_password", address, false);
    } catch (error) {
      if (resetRequest === request && view === "reset") {
        showRecoveryStatus(resetStatus, error.message, true);
        signalError();
      }
    } finally {
      if (resetRequest === request) {
        resetRequest = undefined;
        setResetSending(false);
      }
    }
  });

  // ---------- Verify / resend ----------
  async function submitChallenge(resend) {
    if (busy || !pending || (resend ? resendButton.disabled : verifyButton.disabled)) return;
    const enteredCode = code.value.trim();
    if (!resend && !/^[0-9]{6}$/.test(enteredCode)) {
      showOtpError("Enter the 6-digit code from your email.");
      return;
    }
    busy = true;
    code.readOnly = true;
    if (resend) {
      resendButton.dataset.idleLabel = resendButton.textContent;
      resendButton.textContent = "Sending…";
      resendButton.setAttribute("aria-busy", "true");
    } else {
      setBusy(verifyButton, true, "Verifying…");
    }
    tick();
    showRecoveryStatus(otpStatus, "");
    otpProgress.textContent = resend ? "Sending a new code." : "Verifying code.";
    let keepLocked = false;
    try {
      if (resend) {
        const result = await post("resend", { challenge: pending.challenge });
        showChallenge(result, pending.purpose, pending.email, pending.remember);
        showRecoveryStatus(otpStatus, "New code sent. Check your email.");
      } else {
        const requestBody = { challenge: pending.challenge, code: enteredCode };
        if (pending.purpose === "login") requestBody.remember_me = Boolean(pending.remember);
        const result = await post("verify", requestBody);
        otpSlotsGroup.classList.add("is-verified");
        window.authBg?.pulse("ok");
        otpProgress.textContent = "Code verified.";
        reportHandoff("done");
        await wait(650);
        if (pending.purpose === "reset_password") {
          showNewPassword(result);
        } else {
          keepLocked = true;
          sessionStorage.removeItem(pendingKey);
          if (result.access_token) finishLogin(result);
          else window.location.assign("login.html?verified=" + encodeURIComponent(result.purpose));
        }
      }
    } catch (error) {
      if (!resend) reportHandoff("failed", error.message);
      otpSlotsGroup.classList.remove("is-verified");
      if (!resend && [400, 401].includes(error.status)) {
        code.readOnly = false;
        showOtpError(error.message);
        code.select();
        renderOtpSlots();
      } else {
        showRecoveryStatus(otpStatus, error.message, true);
      }
    } finally {
      busy = keepLocked;
      code.readOnly = keepLocked;
      if (resend) {
        resendButton.textContent = resendButton.dataset.idleLabel || "Resend code";
        resendButton.removeAttribute("aria-busy");
      } else if (!keepLocked) {
        setBusy(verifyButton, false);
      }
      if (!keepLocked) otpProgress.textContent = "";
      tick();
    }
  }

  // ---------- Email button opened in a new tab: hand the code to the waiting tab ----------
  // Email apps always open links in a new tab. If this browser already has a
  // Skinwise tab waiting for this code, that tab fills it in and signs in; the
  // new tab only says so and tries to close itself.
  const otpChannel = "BroadcastChannel" in window ? new BroadcastChannel("skinwise-otp") : null;

  // Set while this (waiting) tab verifies a code another tab handed over, so the
  // result can be reported back to that tab.
  let handoffChallenge;

  function reportHandoff(type, detail) {
    if (!handoffChallenge) return;
    otpChannel?.postMessage({ type, challenge: handoffChallenge, detail });
    handoffChallenge = undefined;
  }

  otpChannel?.addEventListener("message", (event) => {
    const msg = event.data || {};
    if (msg.type !== "code" || !pending || msg.challenge !== pending.challenge) return;
    if (busy || view !== "otp" || verifyButton.disabled || !/^[0-9]{6}$/.test(msg.code || "")) return;
    otpChannel.postMessage({ type: "claimed", challenge: msg.challenge });
    handoffChallenge = msg.challenge;
    code.value = msg.code;
    renderOtpSlots();
    showRecoveryStatus(otpStatus, "Code received from your email.");
    submitChallenge(false);
  });

  // Ask a waiting tab to take the code. Resolves true if one claimed it.
  function handOffCode(link) {
    if (!otpChannel) return Promise.resolve(false);
    return new Promise((resolve) => {
      const finish = (claimed) => {
        clearTimeout(timeout);
        otpChannel.removeEventListener("message", onReply);
        resolve(claimed);
      };
      const onReply = (event) => {
        if (event.data?.type === "claimed" && event.data.challenge === link.challenge) finish(true);
      };
      const timeout = setTimeout(() => finish(false), 1500);
      otpChannel.addEventListener("message", onReply);
      otpChannel.postMessage({ type: "code", challenge: link.challenge, code: link.code });
    });
  }

  // This (email) tab: wait for the waiting tab's result, then get out of the way.
  function showHandedOff(link) {
    setView("handoff");
    setTitle("Signing you in");
    intro.textContent = "Finishing in the Skinwise tab where you started…";
    enterItems(0);
    const onResult = (event) => {
      const msg = event.data || {};
      if (msg.challenge !== link.challenge || (msg.type !== "done" && msg.type !== "failed")) return;
      otpChannel.removeEventListener("message", onResult);
      clearTimeout(giveUp);
      if (msg.type === "failed") {
        setTitle("Couldn’t sign in");
        intro.textContent = (msg.detail || "The code didn’t work.") + " Go back to your other Skinwise tab to try again.";
        return;
      }
      setTitle("You’re signed in");
      intro.textContent = "Signed in on your other Skinwise tab. This tab will close.";
      window.close();
      // Some browsers refuse to close a tab that came through a redirect (Gmail
      // links do). Then leave a clear note instead of a working sign-in page.
      setTimeout(() => {
        intro.textContent = "Signed in on your other Skinwise tab. You can close this tab.";
      }, 400);
    };
    const giveUp = setTimeout(() => {
      otpChannel.removeEventListener("message", onResult);
      intro.textContent = "Check your other Skinwise tab to finish signing in. You can close this tab.";
    }, 15000);
    otpChannel.addEventListener("message", onResult);
  }

  otpForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitChallenge(false);
  });
  resendButton.addEventListener("click", () => submitChallenge(true));

  // ---------- New password ----------
  newPasswordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!verifiedReset || savePassword.disabled) return;
    const weakPassword = [...newPassword.value].length > 128
      ? "Use 128 characters or fewer." : passwordError(newPassword.value);
    if (weakPassword) {
      showInputError(newPasswordStatus, weakPassword, newPassword);
      return;
    }
    if (!newPasswordConfirm.value) {
      showInputError(newPasswordStatus, "Confirm your new password.", newPasswordConfirm);
      return;
    }
    if (newPassword.value !== newPasswordConfirm.value) {
      showInputError(newPasswordStatus, "Your passwords don’t match.", newPasswordConfirm);
      return;
    }
    savePassword.disabled = true;
    passwordRestart.disabled = true;
    setBusy(savePassword, true, "Updating…");
    showRecoveryStatus(newPasswordStatus, "");
    try {
      const result = await post("reset-password", {
        reset_token: verifiedReset,
        new_password: newPassword.value,
        confirm_password: newPasswordConfirm.value,
      });
      if (!result.verified) throw new Error("Couldn’t confirm that your password was updated. Please try again.");
      clearTimeout(resetExpiryTimer);
      verifiedReset = undefined;
      newPasswordForm.reset();
      window.location.assign("login.html?verified=reset_password");
    } catch (error) {
      if (error.status === 400) expireVerifiedReset(error.message);
      else if (verifiedReset) showRecoveryStatus(newPasswordStatus, error.message, true);
    } finally {
      setBusy(savePassword, false);
      savePassword.disabled = !verifiedReset;
      passwordRestart.disabled = false;
    }
  });

  // ---------- Start ----------
  applyMode(isSignUp);
  const saved = sessionStorage.getItem(pendingKey);
  const fromLink = readEmailLink();
  if (fromLink) {
    handingOff = true;
    setView("handoff");
    setTitle("Check your email");
    intro.textContent = "Confirming the code from your email.";
    handOffCode(fromLink).then((claimed) => {
      handingOff = false;
      if (claimed) {
        showHandedOff(fromLink);
        return;
      }
      // No waiting tab in this browser (e.g. opened on another device): verify here.
      let previous;
      try { previous = JSON.parse(saved || "null"); } catch { previous = null; }
      const same = previous?.challenge === fromLink.challenge ? previous : null;
      linkCode = fromLink.code;
      showChallenge({ challenge: fromLink.challenge, expires_at: fromLink.expires_at, total: same?.total },
        fromLink.purpose, same?.email, same?.remember);
    });
  } else if (saved) {
    try {
      const previous = JSON.parse(saved);
      showChallenge(previous, previous.purpose, previous.email, previous.remember);
    } catch {
      sessionStorage.removeItem(pendingKey);
    }
  } else {
    enterItems(0);
    if (params.get("verified") === "registration") {
      showMessage("Email verified. Sign in to continue.");
    } else if (params.get("verified") === "reset_password") {
      showMessage("Password updated. Sign in with your new password.");
    }
  }
  ready = true;
  resumeRememberedLogin();
}
