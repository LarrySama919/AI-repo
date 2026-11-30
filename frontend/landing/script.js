const menuToggle = document.querySelector(".menu-toggle");
const mainNav = document.querySelector(".main-nav");
const sampleToast = document.querySelector("#sample-toast");
let toastTimer;

function showToast(message) {
  if (!sampleToast) return;
  const originalMessage = sampleToast.dataset.defaultMessage ?? sampleToast.textContent ?? "";
  sampleToast.dataset.defaultMessage = originalMessage;
  sampleToast.textContent = message;
  sampleToast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    sampleToast.classList.remove("is-visible");
    sampleToast.textContent = originalMessage;
  }, 3200);
}

menuToggle?.addEventListener("click", () => {
  const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", String(!isOpen));
  menuToggle.setAttribute("aria-label", isOpen ? "Open menu" : "Close menu");
  mainNav?.classList.toggle("is-open", !isOpen);
});

mainNav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    menuToggle?.setAttribute("aria-expanded", "false");
    menuToggle?.setAttribute("aria-label", "Open menu");
    mainNav.classList.remove("is-open");
  });
});

(() => {
  const profileLink = mainNav?.querySelector(".header-profile");
  if (!profileLink) return;

  const guestLinks = mainNav.querySelectorAll(".header-sign-in, .header-sign-up");
  const profileName = profileLink.querySelector(".header-profile-name");
  const avatar = profileLink.querySelector(".header-profile-avatar");
  const tokenKey = "skinwise.access_token";
  let expiryTimer;

  function rememberedToken() {
    // The dashboard uses the tab's session first when both tokens exist.
    return sessionStorage.getItem(tokenKey) ? null : localStorage.getItem(tokenKey);
  }

  function showProfile(name = "") {
    const parts = name.split(/\s+/);
    const initials = parts.length > 1 ? `${parts[0][0]}${parts.at(-1)[0]}` : parts[0].slice(0, 2);
    avatar.textContent = initials.toLocaleUpperCase();
    profileName.textContent = name;
    profileLink.setAttribute("aria-label", name ? `Open dashboard for ${name}` : "Open dashboard");
    profileLink.hidden = !name;
    guestLinks.forEach((link) => { link.hidden = Boolean(name); });
  }

  async function refreshProfile() {
    window.clearTimeout(expiryTimer);
    showProfile();
    try {
      const token = rememberedToken();
      if (!token) return;

      const response = await fetch("/api/auth/session", {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      if (token !== rememberedToken()) return;
      if (response.status === 401) {
        localStorage.removeItem(tokenKey);
        localStorage.removeItem("skinwise.user");
        showProfile();
        return;
      }
      if (!response.ok) return;

      const { user, expires_at } = await response.json();
      const remaining = Date.parse(expires_at) - Date.now();
      if (token !== rememberedToken() || user?.role !== "user" || !(remaining > 0)) return;

      showProfile(user.full_name.trim() || "My dashboard");
      window.clearTimeout(expiryTimer);
      expiryTimer = window.setTimeout(showProfile, remaining);
    } catch {
      // Keep the public navigation available if storage or the session check fails.
    }
  }

  window.addEventListener("storage", (event) => {
    if (event.key === tokenKey || event.key === null) refreshProfile();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refreshProfile();
  });
  refreshProfile();
})();

document.querySelectorAll("[data-notice]").forEach((button) => {
  button.addEventListener("click", () => {
    showToast(button.dataset.notice ?? "");
    menuToggle?.setAttribute("aria-expanded", "false");
    menuToggle?.setAttribute("aria-label", "Open menu");
    mainNav?.classList.remove("is-open");
  });
});

const modeCaption = document.querySelector("#mode-caption");
const heroArt = document.querySelector(".hero-art");
document.querySelectorAll(".scan-choice").forEach((choice) => {
  choice.addEventListener("click", () => {
    document.querySelectorAll(".scan-choice").forEach((button) => {
      const selected = button === choice;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    if (modeCaption) {
      modeCaption.textContent = choice.dataset.mode === "body" ? "Body check-in" : "Facial check-in";
    }
    heroArt?.setAttribute("data-mode", choice.dataset.mode ?? "face");
  });
});

const sampleButton = document.querySelector("#sample-button");
const sampleResult = document.querySelector("#sample-result");

sampleButton?.addEventListener("click", () => {
  sampleResult?.scrollIntoView({ behavior: "smooth", block: "center" });
  showToast("This is an illustrative sample screen, not a live skin analysis.");
});
