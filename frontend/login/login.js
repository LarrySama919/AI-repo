const authForm = document.querySelector("#auth-form");

if (authForm) {
  const params = new URLSearchParams(window.location.search);
  const isSignUp = params.get("mode") === "signup";
  const title = document.querySelector("#auth-title");
  const intro = document.querySelector("#auth-intro");
  const submitLabel = document.querySelector("#submit-label");
  const switchText = document.querySelector("#auth-switch");
  const nameGroup = document.querySelector("#name-group");
  const confirmGroup = document.querySelector("#confirm-group");
  const confirmPassword = document.querySelector("#confirm-password");
  const rememberRow = document.querySelector("#remember-row");
  const forgotPassword = document.querySelector("#forgot-password");
  const forgotTab = document.querySelector("#forgot-tab");
  const password = document.querySelector("#password");
  const message = document.querySelector("#form-message");
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function animateOnce(element, frames, options) {
    if (prefersReducedMotion || !element || typeof element.animate !== "function") return;
    const animation = element.animate(frames, { fill: "both", ...options });
    animation.addEventListener("finish", () => animation.cancel(), { once: true });
  }

  function showMessage(text, type = "") {
    message.className = type ? `form-message is-${type}` : "form-message";
    message.textContent = text;
    animateOnce(
      message,
      [
        { opacity: 0, transform: "translateY(-5px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 230, easing: "ease-out" },
    );
  }

  if (isSignUp) {
    document.title = "Create an account — Skinwise";
    title.textContent = "Create your account";
    intro.textContent = "Save your check-ins and revisit them whenever you need.";
    submitLabel.textContent = "Create account";
    nameGroup.hidden = false;
    document.querySelector("#full-name").required = true;
    confirmGroup.hidden = false;
    confirmPassword.required = true;
    confirmPassword.minLength = 12;
    confirmPassword.maxLength = 128;
    password.autocomplete = "new-password";
    password.placeholder = "Create a password";
    password.minLength = 12;
    password.maxLength = 128;
    rememberRow.hidden = true;
    forgotTab.hidden = true;
    switchText.innerHTML = 'Already have an account? <a href="login.html">Sign in</a>';
  }

  const panel = document.querySelector(".auth-panel");
  const footer = document.querySelector(".auth-footer");

  animateOnce(
    document.querySelector(".auth-wave--top"),
    [
      { opacity: 0, transform: "translate(-50%, -105%)" },
      { opacity: 1, transform: "translate(-50%, 0)" },
    ],
    { duration: 1250, easing: "cubic-bezier(.2,.8,.2,1)" },
  );
  animateOnce(
    document.querySelector(".auth-wave--bottom"),
    [
      { opacity: 0, transform: "translate(-50%, 105%)" },
      { opacity: 1, transform: "translate(-50%, 0)" },
    ],
    { duration: 1370, delay: 120, easing: "cubic-bezier(.2,.8,.2,1)" },
  );
  animateOnce(
    document.querySelector(".auth-brand"),
    [
      { opacity: 0, transform: "translateY(-8px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 520, delay: 690, easing: "cubic-bezier(.2,.8,.2,1)" },
  );
  animateOnce(
    document.querySelector(".back-link"),
    [
      { opacity: 0, transform: "translateY(-7px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 520, delay: 790, easing: "cubic-bezier(.2,.8,.2,1)" },
  );
  animateOnce(
    panel,
    [
      { opacity: 0, transform: "translateY(20px) scale(.985)" },
      { opacity: 1, transform: "translateY(0) scale(1)" },
    ],
    { duration: 650, delay: 150, easing: "cubic-bezier(.2,.8,.2,1)" },
  );

  const visibleFields = [...authForm.querySelectorAll(".field-group:not([hidden])")];
  visibleFields.forEach((field, index) => {
    animateOnce(
      field,
      [
        { opacity: 0, transform: "translateY(10px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 360, delay: 170 + index * 65, easing: "ease-out" },
    );
  });

  const finishingElements = [
    rememberRow,
    document.querySelector(".submit-button"),
    document.querySelector(".auth-switch"),
    document.querySelector(".auth-footnote"),
    isSignUp ? null : forgotPassword,
  ].filter((element) => element && !element.hidden && !element.closest("[hidden]"));

  finishingElements.forEach((element, index) => {
    animateOnce(
      element,
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 340, delay: 360 + index * 55, easing: "ease-out" },
    );
  });

  animateOnce(
    footer,
    [
      { opacity: 0, transform: "translateY(5px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 420, delay: 250, easing: "ease-out" },
  );

  window.clearTimeout(window.authMotionFallback);
  document.documentElement.classList.remove("auth-motion-pending");

  document.querySelectorAll("[data-password-toggle]").forEach((toggle) => {
    toggle.addEventListener("click", () => {
      const target = toggle.closest(".password-wrap").querySelector("input");
      const shouldShow = target.type === "password";
      target.type = shouldShow ? "text" : "password";
      toggle.textContent = shouldShow ? "Hide" : "Show";
      toggle.setAttribute("aria-label", shouldShow ? "Hide password" : "Show password");
      toggle.setAttribute("aria-pressed", String(shouldShow));
      animateOnce(
        toggle,
        [
          { opacity: 0.45, transform: "translateY(-50%) scale(.94)" },
          { opacity: 1, transform: "translateY(-50%) scale(1)" },
        ],
        { duration: 180, easing: "ease-out" },
      );
    });
  });

  function dashboardForRole(role) {
    if (role === "admin") return "../Admin/dashboard.html";
    if (role === "moderator") return "../Moderator/dashboard.html";
    return "../User/dashboard.html";
  }

  async function resumeRememberedLogin() {
    const token = localStorage.getItem("skinwise.access_token");
    if (!token || isSignUp || params.size || pending) return;
    try {
      const result = await fetch("/api/auth/session", {
        headers: {Authorization: "Bearer " + token}, cache: "no-store",
      });
      if (token !== localStorage.getItem("skinwise.access_token") || resetDialog.open || authForm.hidden) return;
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

  const otpForm = document.querySelector("#otp-form");
  const code = document.querySelector("#otp-code");
  const otpSlots = [...document.querySelectorAll(".otp-slot")];
  const otpSlotsGroup = document.querySelector(".otp-slots");
  const verifyButton = document.querySelector("#verify-code");
  const resendButton = document.querySelector("#resend-code");
  const otpStatus = document.querySelector("#otp-status");
  const otpProgress = document.querySelector("#otp-progress");
  const otpRestart = document.querySelector("#otp-restart");
  const otpTimer = document.querySelector("#otp-timer");
  const resetDialog = document.querySelector("#reset-dialog");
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
  const savePassword = document.querySelector("#save-password");
  const passwordRestart = newPasswordForm.querySelector("[data-reset-restart]");
  const pendingKey = "skinwise.pendingOtp";
  let pending;
  let timer;
  let busy = false;
  let resetRequest;
  let verifiedReset;
  let resetExpiryTimer;

  async function post(path, body) {
    let response;
    try {
      response = await fetch("/api/auth/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Couldn’t connect. Check your connection and try again.");
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (payload.detail?.locked_until) {
        const time = new Date(payload.detail.locked_until).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
        throw new Error("Too many failed attempts. You can try again at " + time + ".");
      }
      const error = new Error(apiErrorMessage(payload, response.status));
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function showRecoveryStatus(element, text, isError = false) {
    element.classList.toggle("is-error", isError);
    element.textContent = text;
  }

  function showInputError(element, text, input) {
    showRecoveryStatus(element, text, true);
    input.setAttribute("aria-invalid", "true");
    input.focus();
  }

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
          { transform: "scale(.97)" },
          { transform: "scale(1)" },
        ], { duration: 120, easing: "ease-out" });
      }
    });
  }

  function updateOtpCode() {
    const digits = code.value.replace(/\D/g, "").slice(0, otpSlots.length);
    if (code.value !== digits) {
      const position = code.value.slice(0, code.selectionStart).replace(/\D/g, "").length;
      code.value = digits;
      code.setSelectionRange(position, position);
    }
    code.removeAttribute("aria-invalid");
    showRecoveryStatus(otpStatus, "");
    renderOtpSlots();
  }

  function showOtpError(text) {
    showInputError(otpStatus, text, code);
    animateOnce(otpSlotsGroup, [
      { transform: "translateX(0)" },
      { transform: "translateX(-2px)" },
      { transform: "translateX(2px)" },
      { transform: "translateX(0)" },
    ], { duration: 150, easing: "ease-out" });
  }

  for (const eventName of ["focus", "blur", "select", "selectionchange", "keyup"]) {
    code.addEventListener(eventName, renderOtpSlots);
  }
  code.addEventListener("input", updateOtpCode);
  code.addEventListener("paste", (event) => {
    if (code.readOnly) return;
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    const digits = text.replace(/\D/g, "");
    if (!digits) return;
    const wholeCode = digits.length >= otpSlots.length;
    const start = wholeCode ? 0 : code.selectionStart;
    const end = wholeCode ? code.value.length : code.selectionEnd;
    const space = otpSlots.length - (code.value.length - (end - start));
    if (!space) return;
    code.setRangeText(digits.slice(0, space), start, end, "end");
    updateOtpCode();
  });
  code.addEventListener("click", (event) => {
    if (event.detail !== 1 || code.selectionStart !== code.selectionEnd) return;
    const index = otpSlots.findIndex((slot) => event.clientX < slot.getBoundingClientRect().right);
    const start = index < 0 ? code.value.length : Math.min(index, code.value.length);
    code.setSelectionRange(start, Math.min(start + 1, code.value.length));
    renderOtpSlots();
  });

  function tick() {
    if (!pending) return;
    const left = Math.max(0, Math.ceil((Date.parse(pending.expires_at) - Date.now()) / 1000));
    const timerText = left
      ? "Expires in " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
      : "Code expired";
    if (otpTimer.textContent !== timerText) otpTimer.textContent = timerText;
    verifyButton.disabled = busy || !left;
    resendButton.disabled = busy || left > 0;
    otpRestart.disabled = busy;
  }

  function showChallenge(payload, purpose, email, remember) {
    clearTimeout(resetExpiryTimer);
    verifiedReset = undefined;
    newPasswordForm.reset();
    newPasswordForm.hidden = true;
    pending = {challenge: payload.challenge, expires_at: payload.expires_at, purpose, email, remember};
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    authForm.hidden = true;
    forgotTab.hidden = true;
    switchText.hidden = true;
    panel.classList.add("auth-panel--otp");
    otpForm.hidden = false;
    title.textContent = "Check your email";
    const at = email.lastIndexOf("@");
    const masked = email.slice(0, 1) + "***" + email.slice(at);
    intro.textContent = purpose === "reset_password"
      ? "If " + masked + " is registered, you’ll get a reset code there."
      : "We sent a code to " + masked + ".";
    verifyButton.textContent = {login: "Verify and sign in", registration: "Verify email", reset_password: "Verify code"}[purpose];
    otpRestart.hidden = purpose !== "reset_password";
    showRecoveryStatus(otpStatus, "");
    code.value = "";
    code.removeAttribute("aria-invalid");
    code.focus();
    renderOtpSlots();
    clearInterval(timer);
    tick();
    timer = setInterval(tick, 500);
  }

  function expireVerifiedReset(message) {
    clearTimeout(resetExpiryTimer);
    verifiedReset = undefined;
    newPasswordForm.reset();
    savePassword.disabled = true;
    showRecoveryStatus(newPasswordStatus, message, true);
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
    otpForm.hidden = true;
    panel.classList.remove("auth-panel--otp");
    verifiedReset = result.reset_token;
    title.textContent = "Choose a new password";
    intro.textContent = "Code verified. Use 12 to 128 characters for your new password.";
    showRecoveryStatus(newPasswordStatus, "");
    newPassword.removeAttribute("aria-invalid");
    newPasswordConfirm.removeAttribute("aria-invalid");
    savePassword.disabled = false;
    newPasswordForm.hidden = false;
    newPassword.focus();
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

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSignUp && password.value !== confirmPassword.value) {
      showMessage("Those passwords do not match.", "error");
      return;
    }
    const button = authForm.querySelector(".submit-button");
    button.disabled = true;
    forgotPassword.disabled = true;
    const data = new FormData(authForm);
    const body = {email: data.get("email").trim(), password: password.value};
    if (isSignUp) body.full_name = data.get("name").trim();
    try {
      showMessage("Sending your code…");
      const result = await post(isSignUp ? "register" : "login", body);
      showChallenge(result, isSignUp ? "registration" : "login", body.email, !!data.get("remember"));
      password.value = confirmPassword.value = "";
    } catch (error) {
      showMessage(error.message, "error");
    } finally {
      button.disabled = false;
      forgotPassword.disabled = false;
    }
  });

  function setResetSending(sending) {
    sendCodeButton.disabled = sending;
    resetEmail.readOnly = sending;
    sendCodeLabel.textContent = sending ? "Sending…" : "Send reset code";
    if (sending) sendCodeButton.setAttribute("aria-busy", "true");
    else sendCodeButton.removeAttribute("aria-busy");
    resetProgress.textContent = sending ? "Sending a reset code." : "";
  }

  function openResetDialog(email) {
    resetRequest = undefined;
    setResetSending(false);
    resetEmail.value = email;
    resetEmail.removeAttribute("aria-invalid");
    showRecoveryStatus(resetStatus, "");
    resetDialog.showModal();
    resetEmail.focus();
  }

  forgotPassword.addEventListener("click", () => {
    const email = document.querySelector("#email").value.trim();
    openResetDialog(email);
    if (email) resetForm.requestSubmit();
  });

  document.querySelectorAll("[data-reset-close]").forEach((button) => {
    button.addEventListener("click", () => resetDialog.close());
  });

  resetDialog.addEventListener("click", (event) => {
    if (event.target === resetDialog) resetDialog.close();
  });

  for (const button of [otpRestart, passwordRestart]) {
    button.addEventListener("click", () => openResetDialog(pending?.email ?? resetEmail.value));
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
    const email = resetEmail.value.trim();
    if (!resetEmail.validity.valid || email.length > 255) {
      showInputError(resetStatus, "Enter a valid email address.", resetEmail);
      return;
    }
    const request = Symbol();
    resetRequest = request;
    showRecoveryStatus(resetStatus, "");
    setResetSending(true);
    try {
      const result = await post("forgot-password", {email});
      if (resetRequest !== request || !resetDialog.open) return;
      resetDialog.close();
      showChallenge(result, "reset_password", email, false);
    } catch (error) {
      if (resetRequest === request && resetDialog.open) {
        showRecoveryStatus(resetStatus, error.message, true);
      }
    } finally {
      if (resetRequest === request) {
        resetRequest = undefined;
        setResetSending(false);
      }
    }
  });

  async function submitChallenge(resend) {
    if (busy || !pending || (resend ? resendButton.disabled : verifyButton.disabled)) return;
    const enteredCode = code.value.trim();
    if (!resend && !/^[0-9]{6}$/.test(enteredCode)) {
      showOtpError("Enter the 6-digit code from your email.");
      return;
    }
    const action = resend ? resendButton : verifyButton;
    const actionLabel = action.textContent;
    busy = true;
    code.readOnly = true;
    action.textContent = resend ? "Sending…" : "Verifying…";
    action.setAttribute("aria-busy", "true");
    tick();
    showRecoveryStatus(otpStatus, "");
    otpProgress.textContent = resend ? "Sending a new code." : "Verifying code.";
    try {
      if (resend) {
        const result = await post("resend", {challenge: pending.challenge});
        showChallenge(result, pending.purpose, pending.email, pending.remember);
        showRecoveryStatus(otpStatus, "New code sent. Check your email.");
      } else {
        const body = {challenge: pending.challenge, code: enteredCode};
        if (pending.purpose === "login") body.remember_me = Boolean(pending.remember);
        const result = await post("verify", body);
        if (pending.purpose === "reset_password") {
          showNewPassword(result);
        } else {
          sessionStorage.removeItem(pendingKey);
          if (result.access_token) finishLogin(result);
          else window.location.assign("login.html?verified=" + encodeURIComponent(result.purpose));
        }
      }
    } catch (error) {
      if (!resend && [400, 401].includes(error.status)) {
        showOtpError(error.message);
        code.select();
        renderOtpSlots();
      } else {
        showRecoveryStatus(otpStatus, error.message, true);
      }
    } finally {
      busy = false;
      code.readOnly = false;
      action.textContent = actionLabel;
      action.removeAttribute("aria-busy");
      otpProgress.textContent = "";
      tick();
    }
  }

  otpForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitChallenge(false);
  });
  resendButton.addEventListener("click", () => submitChallenge(true));
  document.querySelector("#back-to-login").addEventListener("click", () => sessionStorage.removeItem(pendingKey));

  newPasswordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!verifiedReset || savePassword.disabled) return;
    const passwordLength = [...newPassword.value].length;
    if (passwordLength < 12 || passwordLength > 128) {
      showInputError(newPasswordStatus, "Enter a new password with 12 to 128 characters.", newPassword);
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
    showRecoveryStatus(newPasswordStatus, "Updating your password…");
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
      savePassword.disabled = !verifiedReset;
      passwordRestart.disabled = false;
    }
  });

  const saved = sessionStorage.getItem(pendingKey);
  if (saved) {
    try {
      const previous = JSON.parse(saved);
      showChallenge(previous, previous.purpose, previous.email, previous.remember);
    } catch {
      sessionStorage.removeItem(pendingKey);
    }
  } else if (params.get("verified") === "registration") {
    showMessage("Email verified. Sign in to continue.");
  } else if (params.get("verified") === "reset_password") {
    showMessage("Password updated. Sign in with your new password.");
  }
  resumeRememberedLogin();
}
