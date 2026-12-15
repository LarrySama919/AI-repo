window.skinwiseSession = (() => {
  const key = "skinwise.access_token";
  const login = "../login/login.html";
  const storage = sessionStorage.getItem(key) ? sessionStorage : localStorage;
  const token = storage.getItem(key);
  const headers = { Authorization: "Bearer " + token };

  function loginUrl(continueToScan = false) {
    return login + (continueToScan && location.hash === "#scan-start" ? "?next=scan-start" : "");
  }

  function end(continueToScan = false) {
    if (storage.getItem(key) === token) {
      storage.removeItem(key);
      storage.removeItem("skinwise.user");
    }
    // Drop cached dashboard data so the next account on this tab never sees it.
    try {
      for (const name of Object.keys(sessionStorage)) {
        if (name.startsWith("skinwise.scans.")) sessionStorage.removeItem(name);
      }
    } catch {
      // Storage blocked: nothing was cached.
    }
    location.replace(loginUrl(continueToScan));
  }

  async function open(role) {
    if (!token) {
      end(true);
      return false;
    }
    const requestController = new AbortController();
    const requestTimeout = setTimeout(() => requestController.abort(), 15000);
    try {
      const result = await fetch("/api/auth/session", {
        headers,
        cache: "no-store",
        signal: requestController.signal,
      });
      if (result.status === 401) {
        end(true);
        return false;
      }
      if (!result.ok) throw new Error();
      const session = await result.json();
      if (session.user.role !== role) {
        location.replace(login);
        return false;
      }
      storage.setItem("skinwise.user", JSON.stringify(session.user));
      let expiryTimer;
      function scheduleExpiry(expiry) {
        clearTimeout(expiryTimer);
        if (!expiry) return;
        expiryTimer = setTimeout(end, Math.max(0, Date.parse(expiry) - Date.now()));
      }
      scheduleExpiry(session.expires_at);
      if (role === "admin") {
        let pending = false;
        async function recordActivity(event) {
          if (!event.isTrusted || document.hidden || pending) return;
          pending = true;
          try {
            const response = await fetch("/api/auth/session", { headers, cache: "no-store" });
            if (response.status === 401) return end();
            if (response.ok) scheduleExpiry((await response.json()).expires_at);
          } catch {
            // Keep the last server-confirmed deadline when offline.
          } finally {
            setTimeout(() => { pending = false; }, 1000);
          }
        }
        for (const event of ["pointerdown", "keydown", "wheel", "touchmove"]) {
          window.addEventListener(event, recordActivity, { passive: true });
        }
      }
      window.addEventListener("pageshow", event => {
        if (event.persisted) location.reload();
      });
      return true;
    } catch {
      document.body.textContent = requestController.signal.aborted
        ? "Session check timed out. Check your connection and reload."
        : "Unable to check your session. Reload to try again.";
      return false;
    } finally {
      clearTimeout(requestTimeout);
    }
  }

  async function logout() {
    try {
      const result = await fetch("/api/auth/logout", { method: "POST", headers });
      if (!result.ok && result.status !== 401) throw new Error();
      end();
    } catch {
      window.alert("Sign-out could not be confirmed. Please try again.");
    }
  }
  return { open, logout, authHeaders: () => ({ ...headers }), end };
})();
