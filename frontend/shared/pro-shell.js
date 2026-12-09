(() => {
  const themeKey = "skinwise-theme";
  const root = document.documentElement;
  const savedTheme = localStorage.getItem(themeKey);
  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  const applyTheme = (theme) => {
    root.dataset.theme = theme;
    const dashboard = document.querySelector(".app[data-profile-role]");
    if (dashboard) dashboard.dataset.theme = theme;
    const toggle = document.querySelector(".app[data-profile-role] .glass-theme-toggle");
    if (toggle) {
      const dark = theme === "dark";
      toggle.setAttribute("aria-pressed", String(dark));
      toggle.setAttribute("aria-label", `Switch to ${dark ? "light" : "dark"} mode`);
      toggle.title = `Switch to ${dark ? "light" : "dark"} mode`;
    }
  };
  applyTheme(savedTheme === "dark" || savedTheme === "light" ? savedTheme : (systemTheme.matches ? "dark" : "light"));

  const app = document.querySelector(".app[data-profile-role]");
  if (!app) return;

  const role = app.dataset.profileRole;
  const topbarActions = app.querySelector(".topbar-actions");
  const navItems = Array.from(app.querySelectorAll(".side-item[data-view]"));
  const commandDialog = document.createElement("dialog");
  const commandSearch = document.createElement("input");
  const commandList = document.createElement("div");
  const commandTrigger = document.createElement("button");
  const commandClose = document.createElement("button");
  const themeTrigger = app.querySelector(".glass-theme-toggle");

  if (themeTrigger) {
    themeTrigger.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      localStorage.setItem(themeKey, next);
      applyTheme(next);
    });
    systemTheme.addEventListener?.("change", (event) => {
      if (!localStorage.getItem(themeKey)) applyTheme(event.matches ? "dark" : "light");
    });
  }

  // Admin's usage chart has an empty mount point; give it an honest sample series
  // until live usage data is available.
  const usageChart = app.querySelector("#view-overview .chart-bars[aria-label]");
  if (usageChart && !usageChart.children.length) {
    const values = [18, 26, 22, 34, 29, 43, 38];
    const points = values.map((value, index) => `${30 + index * 90},${136 - value * 2.1}`);
    const coordinates = points.map((point) => point.split(",").map(Number));
    const linePath = coordinates.reduce((path, [x, y], index) => {
      if (index === 0) return `M${x},${y}`;
      const [previousX, previousY] = coordinates[index - 1];
      const third = (x - previousX) / 3;
      return `${path} C${previousX + third},${previousY} ${x - third},${y} ${x},${y}`;
    }, "");
    usageChart.classList.add("pro-area-chart");
    usageChart.setAttribute("role", "img");
    usageChart.setAttribute("aria-label", "Sample data: platform activity over the last seven days");
    usageChart.innerHTML = `<div class="pro-chart-caption"><span>Sample data</span><small>Daily activity · last 7 days</small></div><div class="pro-chart-plot"><svg viewBox="0 0 600 170" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="pro-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".34"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs><path class="pro-chart-area" d="${linePath} L570,160 L30,160 Z"/><path class="pro-chart-line" d="${linePath}"/>${points.map((point, index) => `<circle class="pro-chart-point" cx="${point.split(",")[0]}" cy="${point.split(",")[1]}" r="4"><title>${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][index]}: ${values[index]} sample events</title></circle>`).join("")}</svg><div class="pro-chart-labels"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div></div>`;
  }

  commandDialog.className = "pro-command-dialog";
  commandDialog.id = "pro-command-dialog";
  commandDialog.setAttribute("aria-label", "Command palette");
  commandSearch.type = "search";
  commandSearch.className = "pro-command-search";
  commandSearch.placeholder = "Search dashboard pages and actions";
  commandSearch.setAttribute("aria-label", "Search dashboard pages and actions");
  commandClose.type = "button";
  commandClose.className = "pro-command-close";
  commandClose.setAttribute("aria-label", "Close command search");
  commandClose.title = "Close search";
  commandClose.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-close"></use></svg>';
  commandList.className = "pro-command-list";
  commandList.setAttribute("role", "group");
  commandList.setAttribute("aria-label", "Dashboard commands");
  commandTrigger.type = "button";
  commandTrigger.className = "pro-command-trigger";
  commandTrigger.setAttribute("aria-label", "Open command palette");
  commandTrigger.setAttribute("aria-haspopup", "dialog");
  commandTrigger.setAttribute("aria-controls", commandDialog.id);
  commandTrigger.setAttribute("aria-expanded", "false");
  const shortcutLabel = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
  commandTrigger.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#i-search"></use></svg><span>Commands</span><kbd>${shortcutLabel}</kbd>`;

  const searchFrame = document.createElement("div");
  searchFrame.className = "pro-command-search-frame";
  searchFrame.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-search"></use></svg>';
  searchFrame.append(commandSearch, commandClose);
  const commandHeading = document.createElement("p");
  commandHeading.className = "pro-command-heading";
  commandHeading.textContent = "Navigate";
  const commandFooter = document.createElement("p");
  commandFooter.className = "pro-command-footer";
  commandFooter.textContent = "Press Esc to close";
  commandDialog.append(searchFrame, commandHeading, commandList, commandFooter);
  app.append(commandDialog);
  topbarActions.prepend(commandTrigger);

  const commands = navItems.map((item) => ({
    label: item.querySelector("span:last-child").textContent.trim(),
    category: "Page",
    run: () => item.click(),
  }));
  const addProduct = app.querySelector('[data-action="add-product"]');
  if (addProduct) {
    commands.push({
      label: "Add product",
      category: "Quick action",
      run: () => addProduct.click(),
    });
  }

  function renderCommands(query = "") {
    commandList.replaceChildren();
    const needle = query.trim().toLocaleLowerCase();
    const filtered = commands.filter((command) =>
      `${command.label} ${command.category}`.toLocaleLowerCase().includes(needle)
    );

    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "pro-command-empty";
      empty.textContent = "No matching pages or actions.";
      commandList.append(empty);
      return;
    }

    filtered.forEach((command) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pro-command-item";
      const label = document.createElement("span");
      label.textContent = command.label;
      const category = document.createElement("small");
      category.textContent = command.category;
      button.append(label, category);
      button.addEventListener("click", () => {
        commandDialog.close();
        command.run();
        commandTrigger.focus();
      });
      commandList.append(button);
    });
  }

  function openCommandPalette() {
    if (commandDialog.open) return;
    renderCommands();
    commandDialog.showModal();
    commandTrigger.setAttribute("aria-expanded", "true");
    commandSearch.value = "";
    commandSearch.focus();
  }

  function closeCommandPalette() {
    if (commandDialog.open) commandDialog.close();
  }

  commandTrigger.addEventListener("click", openCommandPalette);
  commandClose.addEventListener("click", closeCommandPalette);
  commandSearch.addEventListener("input", () => renderCommands(commandSearch.value));
  commandDialog.addEventListener("click", (event) => {
    if (event.target !== commandDialog) return;
    const bounds = commandDialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) {
      closeCommandPalette();
    }
  });
  commandDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeCommandPalette();
  });
  commandDialog.addEventListener("close", () => {
    commandTrigger.setAttribute("aria-expanded", "false");
    commandTrigger.focus();
  });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openCommandPalette();
    }
  });
})();
