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

  const resetDialog = document.querySelector("#reset-dialog");
  const resetForm = document.querySelector("#reset-form");
  const resetEmail = document.querySelector("#reset-email");
  const resetStatus = document.querySelector("#reset-status");

  forgotPassword.addEventListener("click", () => {
    resetEmail.value = document.querySelector("#email").value.trim();
    resetStatus.hidden = true;
    resetStatus.textContent = "";
    resetDialog.showModal();
    resetEmail.focus();
  });

  document.querySelectorAll("[data-reset-close]").forEach((button) => {
    button.addEventListener("click", () => resetDialog.close());
  });

  resetDialog.addEventListener("click", (event) => {
    if (event.target === resetDialog) resetDialog.close();
  });

  resetDialog.addEventListener("close", () => forgotPassword.focus());

  resetEmail.addEventListener("input", () => {
    resetStatus.hidden = true;
    resetStatus.textContent = "";
  });

  function dashboardForRole(role) {
    if (role === "admin") return "../Admin/dashboard.html";
    if (role === "moderator") return "../Moderator/dashboard.html";
    return "../User/dashboard.html";
  }

  async function resumeRememberedLogin() {
    const token = localStorage.getItem("skinwise.access_token");
    if (!token || isSignUp || params.size || sessionStorage.getItem("skinwise.pendingOtp")) return;
    try {
      const result = await fetch("/api/auth/session", {
        headers: {Authorization: "Bearer " + token}, cache: "no-store",
      });
      if (token !== localStorage.getItem("skinwise.access_token")) return;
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
  resumeRememberedLogin();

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
  const verifyButton = document.querySelector("#verify-code");
  const resendButton = document.querySelector("#resend-code");
  const otpStatus = document.querySelector("#otp-status");
  const newPassword = document.querySelector("#new-password");
  const pendingKey = "skinwise.pendingOtp";
  let pending;
  let timer;
  let busy = false;

  async function post(path, body) {
    const response = await fetch("/api/auth/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (payload.detail?.locked_until) {
        const time = new Date(payload.detail.locked_until).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
        throw new Error("Too many failed attempts. You can try again at " + time + ".");
      }
      throw new Error(apiErrorMessage(payload, response.status));
    }
    return payload;
  }

  function tick() {
    const left = Math.max(0, Math.ceil((Date.parse(pending.expires_at) - Date.now()) / 1000));
    document.querySelector("#otp-timer").textContent = left
      ? "Code expires in " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
      : "Your code expired. Request a new code.";
    verifyButton.disabled = busy || !left;
    resendButton.disabled = busy || left > 0;
  }

  function showChallenge(payload, purpose, email, remember) {
    pending = {challenge: payload.challenge, expires_at: payload.expires_at, purpose, email, remember};
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    authForm.hidden = true;
    forgotTab.hidden = true;
    switchText.hidden = true;
    otpForm.hidden = false;
    title.textContent = "Check your email";
    const at = email.lastIndexOf("@");
    const masked = email.slice(0, 1) + "***" + email.slice(at);
    intro.textContent = purpose === "reset_password"
      ? "If an account exists for " + masked + ", check your email for a code."
      : "Enter the 6-digit code sent to " + masked + ".";
    verifyButton.textContent = {login: "Verify and sign in", registration: "Verify email", reset_password: "Reset password"}[purpose];
    newPassword.required = purpose === "reset_password";
    document.querySelector("#new-password-group").hidden = !newPassword.required;
    code.value = "";
    code.focus();
    clearInterval(timer);
    tick();
    timer = setInterval(tick, 500);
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
    }
  });

  resetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = resetForm.querySelector("[type=submit]");
    button.disabled = true;
    try {
      const email = resetEmail.value.trim();
      const result = await post("forgot-password", {email});
      resetDialog.close();
      showChallenge(result, "reset_password", email, false);
    } catch (error) {
      resetStatus.hidden = false;
      resetStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  async function submitChallenge(resend) {
    if (busy) return;
    busy = true;
    tick();
    try {
      if (resend) {
        const result = await post("resend", {challenge: pending.challenge});
        showChallenge(result, pending.purpose, pending.email, pending.remember);
        otpStatus.textContent = "We sent a new code. Use the latest email.";
      } else {
        const body = {challenge: pending.challenge, code: code.value};
        if (pending.purpose === "login") body.remember_me = Boolean(pending.remember);
        if (newPassword.required) body.new_password = newPassword.value;
        const result = await post("verify", body);
        sessionStorage.removeItem(pendingKey);
        if (result.access_token) finishLogin(result);
        else window.location.assign("login.html?verified=" + encodeURIComponent(result.purpose));
      }
    } catch (error) {
      otpStatus.textContent = error.message;
    } finally {
      busy = false;
      tick();
    }
  }

  otpForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitChallenge(false);
  });
  resendButton.addEventListener("click", () => submitChallenge(true));
  document.querySelector("#back-to-login").addEventListener("click", () => sessionStorage.removeItem(pendingKey));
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
}
