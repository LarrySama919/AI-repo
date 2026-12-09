/* Admin "Scan results" view: per-type stats, two single-series charts,
   the saved-scan table and on-demand scan photos. Data: /api/admin/scan-results. */
(() => {
  const view = document.querySelector("#view-scan-results");
  if (!view) return;

  const TYPE_LABELS = { skincare: "Skin care", condition: "Skin condition", hair: "Hair & scalp", nail: "Nail" };
  const tooltip = view.querySelector("#sr-tooltip");
  const errorBox = view.querySelector("#scan-results-error");
  let activeType = "skincare";
  let requestId = 0;
  let loadedOnce = false;
  const photoUrls = new Set();

  const api = () => window.skinwiseAdmin;
  const percent = (value) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "—");
  const count = (value) => (api()?.numberFormat ? api().numberFormat.format(value) : String(value));
  const shortDate = (iso) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${iso}T12:00:00Z`));

  /* ---------- tooltip (shared by both charts) ---------- */
  function showTooltip(target, lines) {
    tooltip.replaceChildren(...lines.map((text, index) => {
      const line = document.createElement(index ? "span" : "strong");
      line.textContent = text;
      return line;
    }));
    tooltip.hidden = false;
    const box = target.getBoundingClientRect();
    const viewBox = view.getBoundingClientRect();
    const tipBox = tooltip.getBoundingClientRect();
    const left = Math.min(
      Math.max(box.left + box.width / 2 - tipBox.width / 2 - viewBox.left, 0),
      viewBox.width - tipBox.width,
    );
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${box.top - viewBox.top - tipBox.height - 8}px`;
  }
  function hideTooltip() { tooltip.hidden = true; }
  function bindTooltip(element, lines) {
    element.tabIndex = 0;
    element.setAttribute("aria-label", lines.join(", "));
    element.addEventListener("mouseenter", () => showTooltip(element, lines));
    element.addEventListener("focus", () => showTooltip(element, lines));
    element.addEventListener("mouseleave", hideTooltip);
    element.addEventListener("blur", hideTooltip);
  }

  /* ---------- charts ---------- */
  function renderDaily(daily) {
    const chart = view.querySelector("#sr-daily-chart");
    const max = Math.max(1, ...daily.map((day) => day.total));
    chart.replaceChildren();
    const plot = document.createElement("div");
    plot.className = "sr-daily-plot";
    const axis = document.createElement("div");
    axis.className = "sr-daily-axis";
    const top = document.createElement("span");
    top.textContent = count(max);
    const zero = document.createElement("span");
    zero.textContent = "0";
    axis.append(top, zero);
    daily.forEach((day, index) => {
      const column = document.createElement("div");
      column.className = "sr-daily-col";
      const bar = document.createElement("i");
      bar.style.setProperty("--h", day.total ? `${Math.max(3, (day.total / max) * 100)}%` : "0%");
      column.append(bar);
      bindTooltip(column, [shortDate(day.date), `${count(day.total)} ${day.total === 1 ? "scan" : "scans"}`]);
      const last = index === daily.length - 1;
      if ((index % 7 === 0 && index < daily.length - 4) || last) {
        const label = document.createElement("small");
        if (last) label.classList.add("sr-daily-last");
        label.textContent = shortDate(day.date);
        column.append(label);
      }
      plot.append(column);
    });
    chart.append(axis, plot);
    const total = daily.reduce((sum, day) => sum + day.total, 0);
    chart.setAttribute("aria-label", `Scans per day, last 30 days: ${total} in total, busiest day ${max}.`);
  }

  function renderMix(results) {
    const chart = view.querySelector("#sr-mix-chart");
    chart.replaceChildren();
    if (!results.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No saved results for this type yet.";
      chart.append(empty);
      return;
    }
    const max = Math.max(...results.map((item) => item.total));
    const shown = results.slice(0, 10);
    shown.forEach((item) => {
      const row = document.createElement("div");
      row.className = "sr-mix-row";
      const label = document.createElement("span");
      label.className = "sr-mix-label";
      label.textContent = item.label;
      const track = document.createElement("span");
      track.className = "sr-mix-track";
      const bar = document.createElement("i");
      bar.style.setProperty("--w", `${Math.max(2, (item.total / max) * 100)}%`);
      track.append(bar);
      const value = document.createElement("span");
      value.className = "sr-mix-value";
      value.textContent = count(item.total);
      row.append(label, track, value);
      bindTooltip(row, [
        item.label,
        `${count(item.total)} ${item.total === 1 ? "scan" : "scans"}`,
        `Average model score ${percent(item.average_confidence)}`,
      ]);
      chart.append(row);
    });
    if (results.length > shown.length) {
      const more = document.createElement("p");
      more.className = "muted sr-mix-more";
      const rest = results.slice(shown.length).reduce((sum, item) => sum + item.total, 0);
      more.textContent = `${results.length - shown.length} other results · ${count(rest)} scans`;
      chart.append(more);
    }
  }

  /* ---------- stats & tabs ---------- */
  function renderStats(summary) {
    const set = (key, text) => { view.querySelector(`[data-sr-stat="${key}"]`).textContent = text; };
    set("total", count(summary.total));
    set("last_30_days", count(summary.last_30_days));
    set("average_confidence", percent(summary.average_confidence));
    set("review_flagged", count(summary.review_flagged));
    set("photos", `${count(summary.photos_available)} / ${count(summary.photos_private)}`);
  }

  function renderTabs(types) {
    types.forEach(({ type, total }) => {
      const tab = view.querySelector(`[data-sr-type="${type}"]`);
      if (tab) tab.querySelector(".sr-tab-count").textContent = count(total);
    });
  }

  /* ---------- table & photos ---------- */
  function pill(text, tone) {
    const element = document.createElement("span");
    element.className = `pill pill-${tone}`;
    element.textContent = text;
    return element;
  }

  function cell(row, content, secondary = "") {
    const td = document.createElement("td");
    if (content instanceof Node) td.append(content);
    else {
      const span = document.createElement("span");
      span.textContent = content == null || content === "" ? "—" : String(content);
      td.append(span);
    }
    if (secondary) {
      const small = document.createElement("small");
      small.textContent = secondary;
      td.append(small);
    }
    row.append(td);
    return td;
  }

  async function loadPhoto(scan, holder) {
    try {
      const response = await api().adminApi(
        `/api/admin/scan-records/${encodeURIComponent(scan.analysis_id)}/photo`,
        { headers: { Accept: "image/*" } },
      );
      const url = URL.createObjectURL(await response.blob());
      photoUrls.add(url);
      const image = document.createElement("img");
      image.src = url;
      image.alt = `Scan photo for SC-${scan.analysis_id}`;
      holder.replaceChildren(image);
      holder.classList.remove("is-loading");
    } catch (error) {
      holder.classList.remove("is-loading");
      holder.classList.add("is-failed");
      holder.textContent = "Not loaded";
      holder.title = error.message || "The photo could not be loaded.";
    }
  }

  // Load thumbnails only when their row scrolls into view. The row is observed,
  // not the cell, because the Photo column can sit off to the side of the
  // horizontally scrolling table on narrow screens.
  const photoObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        photoObserver.unobserve(entry.target);
        const holder = entry.target.querySelector(".sr-photo");
        if (holder) loadPhoto(holder._scan, holder);
      });
    }, { rootMargin: "200px" })
    : null;

  function photoCellContent(scan) {
    if (scan.photo_status === "private") {
      const locked = document.createElement("span");
      locked.className = "sr-photo-locked";
      locked.title = "The user keeps scan photos private";
      locked.setAttribute("role", "img");
      locked.setAttribute("aria-label", "Private photo");
      locked.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-lock"/></svg>';
      return locked;
    }
    if (scan.photo_status !== "available") {
      const none = document.createElement("span");
      none.className = "sr-photo-none";
      none.textContent = "No photo";
      return none;
    }
    const holder = document.createElement("button");
    holder.type = "button";
    holder.className = "sr-photo is-loading";
    holder.title = "Open scan details";
    holder.setAttribute("aria-label", `Open details for SC-${scan.analysis_id}`);
    holder._scan = scan;
    holder.addEventListener("click", () => openDetails(scan));
    if (!photoObserver) loadPhoto(scan, holder);
    return holder;
  }

  function openDetails(scan) {
    api().showScanDetails({ analysis_id: scan.analysis_id, created_at: scan.created_at });
  }

  function renderTable(scans, total) {
    const body = view.querySelector("#scan-results-rows");
    photoObserver?.disconnect();
    body.replaceChildren();
    photoUrls.forEach((url) => URL.revokeObjectURL(url));
    photoUrls.clear();
    view.querySelector("#sr-table-caption").textContent = total > scans.length
      ? `Newest ${scans.length} of ${count(total)}`
      : "Newest first";
    if (!scans.length) {
      const row = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 8;
      td.className = "muted";
      td.textContent = `No saved ${TYPE_LABELS[activeType].toLowerCase()} scans yet.`;
      row.append(td);
      body.append(row);
      return;
    }
    scans.forEach((scan) => {
      const row = document.createElement("tr");
      const id = document.createElement("strong");
      id.textContent = `SC-${scan.analysis_id}`;
      cell(row, id);
      cell(row, scan.user_name || `User ${scan.user_id}`);
      cell(row, scan.result_label || "Not recorded");
      cell(row, percent(scan.result_confidence));
      const flags = document.createElement("span");
      flags.className = "sr-flags";
      if (scan.professional_review) flags.append(pill("Professional review", "warn"));
      if (scan.is_uncertain) flags.append(pill("Below threshold", "soft"));
      if (!flags.childElementCount) flags.append(pill("None", "soft"));
      cell(row, flags);
      cell(row, api().formatDate(scan.created_at, true));
      const photoCell = document.createElement("td");
      photoCell.append(photoCellContent(scan));
      row.append(photoCell);
      if (photoObserver && scan.photo_status === "available") photoObserver.observe(row);
      const actions = document.createElement("td");
      const details = document.createElement("button");
      details.type = "button";
      details.className = "btn-ghost";
      details.textContent = "View details";
      details.addEventListener("click", () => openDetails(scan));
      actions.append(details);
      row.append(actions);
      body.append(row);
    });
  }

  /* ---------- loading ---------- */
  async function load(type = activeType) {
    if (!api()) return;
    activeType = type;
    view.querySelectorAll("[data-sr-type]").forEach((tab) => {
      tab.setAttribute("aria-selected", String(tab.dataset.srType === type));
    });
    const current = ++requestId;
    // Full page skeleton on the first load; later tab switches just dim the old data.
    const finishSkeleton = loadedOnce ? () => {} : api().beginPageLoading(view);
    view.classList.add("sr-loading");
    errorBox.hidden = true;
    try {
      const response = await api().adminApi(`/api/admin/scan-results?type=${encodeURIComponent(type)}`);
      const data = await response.json();
      if (current !== requestId) return;
      renderTabs(data.types);
      renderStats(data.summary);
      renderDaily(data.daily);
      renderMix(data.results);
      renderTable(data.scans, data.summary.total);
      loadedOnce = true;
    } catch (error) {
      if (current !== requestId) return;
      errorBox.textContent = error.message || "Scan results could not be loaded.";
      errorBox.hidden = false;
    } finally {
      finishSkeleton();
      if (current === requestId) view.classList.remove("sr-loading");
    }
  }

  view.querySelectorAll("[data-sr-type]").forEach((tab) => {
    tab.addEventListener("click", () => load(tab.dataset.srType));
  });
  view.querySelector(".sr-tabs").addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const tabs = [...view.querySelectorAll("[data-sr-type]")];
    const index = tabs.findIndex((tab) => tab.dataset.srType === activeType);
    const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    load(next.dataset.srType);
  });
  view.querySelector("#scan-results-refresh").addEventListener("click", () => load());

  document.addEventListener("skinwise:admin-view", (event) => {
    if (event.detail?.name === "scan-results") load();
  });
  document.addEventListener("skinwise:admin-ready", () => {
    if (view.classList.contains("is-active") && !loadedOnce) load();
  });
  if (api() && view.classList.contains("is-active") && !loadedOnce) load();
})();
