(() => {
  const doctorsData = [];
  const apiBase = (window.SKINWISE_ADMIN_API_BASE || window.location.origin).replace(/\/+$/, "");
  const authStorage = sessionStorage.getItem("skinwise.access_token") ? sessionStorage : localStorage;
  const accessToken = authStorage.getItem("skinwise.access_token");
  window.doctorsData = doctorsData;
  const section = document.querySelector("#dermatologist-management-section");
  if (!section) return;

  const role = window.CURRENT_USER_ROLE;
  const isAdmin = role === "Admin";
  const feedback = section.querySelector("#doctor-feedback");
  const cardGrid = section.querySelector("#doctor-card-grid");
  const formDialog = section.querySelector("#doctor-form-dialog");
  const form = section.querySelector("#doctor-form");
  const previousPageButton = section.querySelector("#doctor-prev-page");
  const nextPageButton = section.querySelector("#doctor-next-page");
  const pageButtons = section.querySelector("#doctor-page-buttons");
  const pageSize = 6;
  let currentPage = 1;
  let editingDoctorId = null;
  let loadingState = "loading";

  async function doctorApi(path, options = {}) {
    const controller = new AbortController();
    const requestTimeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`${apiBase}${path}`, {
        ...options,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(options.headers || {}),
          Authorization: `Bearer ${accessToken || ""}`,
        },
      });
      if (response.status === 401 || response.status === 403) {
        authStorage.removeItem("skinwise.access_token");
        authStorage.removeItem("skinwise.user");
        window.location.replace("../login/login.html");
        throw new Error("Your admin session has ended. Please sign in again.");
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.detail || "The doctor directory request could not be completed.");
      }
      if (response.status === 204) return null;
      return await response.json();
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("The doctor directory request timed out. Check the connection and try again.");
      }
      throw error;
    } finally {
      window.clearTimeout(requestTimeout);
    }
  }

  function normalizeDoctor(record) {
    const specialties = String(record.specialties || "").trim();
    return {
      id: String(record.doctor_id),
      fullName: record.display_name,
      specialties,
      specializations: specialties.split("·").map((item) => item.trim()).filter(Boolean),
      bio: record.special_interests || "",
      clinicName: record.clinic_name,
      city: record.city,
      township: record.township || "",
      clinicAddress: record.address,
      phoneNumber: record.phone || "",
      consultationHours: record.consultation_hours || "",
      sourceUrl: record.source_url || "",
      listingKey: record.listing_key || "",
      clinicEmail: record.clinic_email || "",
      clinicWebsite: record.clinic_website || "",
    };
  }

  function showFeedback(message, isError = false) {
    feedback.textContent = message;
    feedback.classList.toggle("text-danger", isError);
    feedback.classList.toggle("text-success", !isError);
    feedback.hidden = false;
  }

  function showFormError(message) {
    form.querySelector("#doctor-form-error").textContent = message;
  }

  function setText(selector, value) {
    const element = section.querySelector(selector);
    if (element) element.textContent = value;
  }

  function addActionButton(cell, label, action, className = "btn btn-sm btn-outline-primary") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = isAdmin ? `${className} doctor-action-button doctor-action-${action}` : className;
    button.dataset.doctorAction = action;
    if (!isAdmin) {
      button.textContent = label;
      cell.append(button);
      return button;
    }

    button.setAttribute("aria-label", label);
    button.title = label;

    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", action === "delete"
      ? "M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"
      : "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z");
    icon.append(path);

    const text = document.createElement("span");
    text.className = "doctor-action-label";
    text.textContent = label;
    button.append(icon, text);
    cell.append(button);
    return button;
  }

  function renderFilters() {
    const townshipFilter = section.querySelector("#doctor-township-filter");
    const selectedLocation = townshipFilter.value;
    const locations = [...new Set(doctorsData.map((doctor) => (
      [doctor.city, doctor.township].filter(Boolean).join(" / ")
    )).filter(Boolean))].sort((first, second) => first.localeCompare(second));
    townshipFilter.replaceChildren(new Option("All townships", ""));
    locations.forEach((location) => townshipFilter.add(new Option(location, location)));
    townshipFilter.value = locations.includes(selectedLocation) ? selectedLocation : "";

    const menu = section.querySelector("#doctor-township-options");
    const selectedLabel = section.querySelector("#doctor-township-value");
    menu.replaceChildren();
    [...townshipFilter.options].forEach((option) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "doctor-location-option";
      item.setAttribute("role", "option");
      item.dataset.locationValue = option.value;
      item.textContent = option.textContent;
      item.setAttribute("aria-selected", String(option.value === townshipFilter.value));
      menu.append(item);
      if (option.value === townshipFilter.value) selectedLabel.textContent = option.textContent;
    });
  }

  function closeTownshipMenu() {
    const trigger = section.querySelector("#doctor-township-trigger");
    const menu = section.querySelector("#doctor-township-options");
    trigger.setAttribute("aria-expanded", "false");
    menu.hidden = true;
    section.querySelector(".doctor-township-field").classList.remove("doctor-township-field--open");
  }

  function renderSummary() {
    const totalCount = doctorsData.length;
    const cityCount = new Set(doctorsData.map((doctor) => doctor.city).filter(Boolean)).size;
    const clinicCount = new Set(doctorsData.map((doctor) => doctor.clinicName).filter(Boolean)).size;
    setText("#doctor-total-count", String(totalCount));
    setText("#doctor-city-count", String(cityCount));
    setText("#doctor-clinic-count", String(clinicCount));
  }

  function doctorAvatarFallback(fullName) {
    const initials = fullName
      .replace(/^Dr\.?\s*/i, "")
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] || "")
      .join("")
      .toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
      <defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#e7eee6"/><stop offset="1" stop-color="#c9d9cf"/></linearGradient></defs>
      <rect width="96" height="96" rx="48" fill="url(#bg)"/>
      <path d="M29 37c0-16 8-25 20-25 13 0 20 10 19 25l-4 9H33z" fill="#3c302b"/>
      <circle cx="48" cy="39" r="17" fill="#c98f71"/>
      <path d="M15 96c2-22 13-35 33-35s31 13 33 35" fill="#f8f7f1"/>
      <path d="m31 64 17 13 17-13 9 7 8 25H14l8-25z" fill="#385d4e"/>
      <path d="m40 65 8 12 8-12-8-4z" fill="#f4eee3"/>
      <text x="48" y="91" text-anchor="middle" font-family="Arial,sans-serif" font-size="9" font-weight="700" fill="#29483d">${initials}</text>
    </svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  }

  function setDoctorAvatar(image, doctor) {
    image.hidden = false;
    image.alt = `${doctor.fullName} profile picture`;
    image.onerror = () => {
      image.onerror = null;
      image.src = doctorAvatarFallback(doctor.fullName);
    };
    image.src = doctor.avatarUrl || doctorAvatarFallback(doctor.fullName);
  }

  function visibleDoctors() {
    const query = section.querySelector("#doctor-search").value.trim().toLowerCase();
    const locationFilter = section.querySelector("#doctor-township-filter").value;
    return doctorsData.filter((doctor) => {
      const searchable = [
        doctor.fullName,
        doctor.specialties,
        doctor.bio,
        doctor.clinicName,
        doctor.city,
        doctor.township,
        doctor.clinicAddress,
        doctor.phoneNumber,
        doctor.consultationHours,
        doctor.clinicEmail,
        doctor.clinicWebsite,
        doctor.sourceUrl,
        doctor.listingKey,
      ].join(" ").toLowerCase();
      const location = [doctor.city, doctor.township].filter(Boolean).join(" / ");
      return (!query || searchable.includes(query))
        && (!locationFilter || location === locationFilter);
    });
  }

  function makeDoctorDetail(label, value, className = "", iconName = "") {
    const detail = document.createElement("div");
    detail.className = `doctor-detail${className ? ` ${className}` : ""}`;
    const labelElement = document.createElement("span");
    labelElement.className = "doctor-detail-label";
    labelElement.textContent = label;
    const valueElement = document.createElement("span");
    valueElement.className = "doctor-detail-value";
    valueElement.textContent = value || "—";
    valueElement.title = value || "—";

    if (!isAdmin) {
      detail.append(labelElement, valueElement);
      return detail;
    }

    if (iconName) {
      const iconPaths = {
        address: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM12 10a2 2 0 1 0 0 .01Z",
        clinic: "M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M9 9h.01M15 9h.01",
        hours: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
        phone: "M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72l.45 3.01a2 2 0 0 1-.57 1.7L7.1 10.3a16 16 0 0 0 6 6l1.87-1.89a2 2 0 0 1 1.7-.57l3.01.45a2 2 0 0 1 1.72 2Z",
      };
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.classList.add("doctor-detail-icon");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", iconPaths[iconName] || iconPaths.clinic);
      icon.append(path);
      detail.append(icon);
    }

    const copy = document.createElement("span");
    copy.className = "doctor-detail-copy";
    copy.append(labelElement, valueElement);
    detail.append(copy);
    return detail;
  }

  function renderDoctors() {
    cardGrid.replaceChildren();
    const matches = visibleDoctors();
    const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
    currentPage = Math.min(currentPage, pageCount);
    const firstItem = matches.length ? (currentPage - 1) * pageSize + 1 : 0;
    const lastItem = Math.min(currentPage * pageSize, matches.length);
    const pageDoctors = matches.slice(firstItem - 1, lastItem);

    setText("#doctor-page-summary", matches.length
      ? `Showing ${firstItem}-${lastItem} of ${matches.length} dermatologists · Page ${currentPage} of ${pageCount}`
      : `Showing 0 dermatologists · Page ${currentPage} of ${pageCount}`);
    setText("#doctor-page-current", `Page ${currentPage} of ${pageCount}`);
    previousPageButton.disabled = currentPage <= 1;
    nextPageButton.disabled = currentPage >= pageCount;
    section.querySelector("#doctor-pagination").hidden = pageCount <= 1;

    pageButtons.replaceChildren();
    let visiblePages;
    if (pageCount <= 7) {
      visiblePages = Array.from({ length: pageCount }, (_, index) => index + 1);
    } else if (currentPage <= 4) {
      visiblePages = [1, 2, 3, 4, 5, "ellipsis", pageCount];
    } else if (currentPage >= pageCount - 3) {
      visiblePages = [1, "ellipsis", ...Array.from({ length: 5 }, (_, index) => pageCount - 4 + index)];
    } else {
      visiblePages = [1, "ellipsis", currentPage - 1, currentPage, currentPage + 1, "ellipsis", pageCount];
    }

    visiblePages.forEach((page) => {
      if (page === "ellipsis") {
        const ellipsis = document.createElement("span");
        ellipsis.className = "doctor-page-ellipsis";
        ellipsis.textContent = "…";
        ellipsis.setAttribute("aria-hidden", "true");
        pageButtons.append(ellipsis);
        return;
      }

      const button = document.createElement("button");
      button.type = "button";
      button.className = "doctor-page-button";
      button.dataset.doctorPage = String(page);
      button.textContent = String(page);
      button.setAttribute("aria-label", `Page ${page}`);
      if (page === currentPage) button.setAttribute("aria-current", "page");
      pageButtons.append(button);
    });

    pageDoctors.forEach((doctor) => {
      const column = document.createElement("div");
      column.className = "col-12 col-md-6 col-xl-4";
      const card = document.createElement("article");
      card.className = "doctor-profile-card glass-card";
      card.dataset.doctorId = doctor.id;
      card.setAttribute("aria-label", `${doctor.fullName} dermatologist profile`);

      const header = document.createElement("div");
      header.className = "doctor-card-header";
      const identity = document.createElement("div");
      identity.className = "doctor-card-identity";
      const avatar = document.createElement("img");
      avatar.className = "doctor-avatar";
      setDoctorAvatar(avatar, doctor);

      const identityCopy = document.createElement("div");
      identityCopy.className = "doctor-card-identity-copy";
      const name = document.createElement("h3");
      name.className = "doctor-card-name";
      name.textContent = doctor.fullName;
      name.title = doctor.fullName;
      const location = document.createElement("p");
      location.className = "doctor-card-qualifications";
      location.textContent = isAdmin
        ? doctor.specialties || "Specialty not provided"
        : [doctor.city, doctor.township].filter(Boolean).join(" · ") || "Location not provided";
      location.title = location.textContent;
      identityCopy.append(name, location);
      identity.append(avatar, identityCopy);
      header.append(identity);
      card.append(header);

      const conditionsSection = document.createElement("section");
      conditionsSection.className = "doctor-card-section doctor-card-section--treats";
      const conditionsTitle = document.createElement("h3");
      conditionsTitle.textContent = "Treats";
      const conditionsCell = document.createElement("div");
      conditionsCell.className = "doctor-condition-cell";
      const locationLabel = [doctor.city, doctor.township].filter(Boolean).join(" / ") || "Location not provided";
      const visibleSpecializations = isAdmin ? [locationLabel] : doctor.specializations.slice(0, 3);
      visibleSpecializations.forEach((condition) => {
        const badge = document.createElement("span");
        badge.className = "badge rounded-pill doctor-condition-badge";
        badge.textContent = condition;
        badge.title = condition;
        conditionsCell.append(badge);
      });
      if (!isAdmin && doctor.specializations.length > 3) {
        const remaining = doctor.specializations.slice(3);
        conditionsCell.classList.add("has-overflow");
        const more = document.createElement("span");
        more.className = "doctor-condition-more";
        more.textContent = `+${remaining.length}`;
        more.title = remaining.join(", ");
        conditionsCell.append(more);
      }
      conditionsSection.append(conditionsTitle, conditionsCell);
      card.append(conditionsSection);

      const clinicSection = document.createElement("section");
      clinicSection.className = "doctor-card-section doctor-card-section--practice";
      const clinicTitle = document.createElement("h3");
      clinicTitle.textContent = isAdmin ? "Practice" : "Practice details";
      const clinicDetails = document.createElement("div");
      clinicDetails.className = "doctor-clinic-details";
      const clinicDetail = makeDoctorDetail(
        "Clinic",
        doctor.clinicName,
        "doctor-detail--clinic",
        "clinic",
      );
      const locationDetail = makeDoctorDetail(
        "Address",
        doctor.clinicAddress || "Address not provided",
        "doctor-detail--address",
        "address",
      );
      const hoursDetail = makeDoctorDetail(
        "Hours",
        doctor.consultationHours,
        "doctor-detail--hours",
        "hours",
      );
      const phoneDetail = makeDoctorDetail(
        "Phone",
        doctor.phoneNumber,
        "doctor-detail--phone",
        "phone",
      );
      const emailDetail = makeDoctorDetail(
        "Clinic email",
        doctor.clinicEmail,
        "doctor-detail--email",
        "clinic",
      );
      const websiteDetail = makeDoctorDetail(
        "Website",
        doctor.clinicWebsite,
        "doctor-detail--website",
        "clinic",
      );
      clinicDetails.append(
        clinicDetail,
        locationDetail,
        hoursDetail,
        phoneDetail,
        emailDetail,
        websiteDetail,
      );
      clinicSection.append(clinicTitle, clinicDetails);
      card.append(clinicSection);

      const footer = document.createElement("div");
      footer.className = "doctor-card-footer";
      const actionsCell = document.createElement("div");
      actionsCell.className = "doctor-card-actions";
      addActionButton(actionsCell, "Edit", "edit", "btn btn-sm btn-outline-primary");
      if (isAdmin) addActionButton(actionsCell, "Delete", "delete", "btn btn-sm btn-outline-danger");
      footer.append(actionsCell);
      card.append(footer);
      column.append(card);
      cardGrid.append(column);
    });

    const emptyState = section.querySelector("#doctor-empty-state");
    emptyState.textContent = doctorsData.length
      ? "No doctor listings match these filters."
      : "No doctor listings are available in the database.";
    emptyState.hidden = cardGrid.children.length !== 0 || loadingState !== "ready";
  }

  function render() {
    renderFilters();
    renderSummary();
    renderDoctors();
  }

  async function loadDoctors({ showLoading = false } = {}) {
    if (showLoading) {
      loadingState = "loading";
      showFeedback("Loading doctor listings from the database.");
      render();
    }

    try {
      const result = await doctorApi("/api/admin/doctors");
      if (!Array.isArray(result.doctors)) {
        throw new Error("The doctor directory response was invalid.");
      }
      doctorsData.splice(0, doctorsData.length, ...result.doctors.map(normalizeDoctor));
      loadingState = "ready";
      render();
      if (showLoading) feedback.hidden = true;
      return true;
    } catch (error) {
      loadingState = doctorsData.length ? "ready" : "error";
      showFeedback(
        doctorsData.length
          ? `Could not refresh doctor listings: ${error.message}`
          : `Could not load doctor listings: ${error.message}`,
        true,
      );
      render();
      return false;
    }
  }

  function openForm(doctor = null) {
    form.reset();
    editingDoctorId = doctor?.id || null;
    showFormError("");
    setText("#doctor-form-title", doctor ? "Edit dermatologist" : "Add dermatologist");
    setText("#doctor-form-submit", doctor ? "Save changes" : "Add doctor");
    form.elements.namedItem("fullName").value = doctor?.fullName || "";
    form.elements.namedItem("specialties").value = doctor?.specialties || "";
    form.elements.namedItem("bio").value = doctor?.bio || "";
    form.elements.namedItem("clinicName").value = doctor?.clinicName || "";
    form.elements.namedItem("city").value = doctor?.city || "";
    form.elements.namedItem("township").value = doctor?.township || "";
    form.elements.namedItem("clinicAddress").value = doctor?.clinicAddress || "";
    form.elements.namedItem("consultationHours").value = doctor?.consultationHours || "";
    form.elements.namedItem("phoneNumber").value = doctor?.phoneNumber || "";
    form.elements.namedItem("clinicEmail").value = doctor?.clinicEmail || "";
    form.elements.namedItem("clinicWebsite").value = doctor?.clinicWebsite || "";
    form.elements.namedItem("sourceUrl").value = doctor?.sourceUrl || "";
    form.elements.namedItem("listingKey").value = doctor?.listingKey || "";
    formDialog.showModal();
  }

  function closeDialog(dialog) {
    if (dialog.open) dialog.close();
  }

  if (!isAdmin && role !== "Moderator") {
    showFeedback('Set window.CURRENT_USER_ROLE to "Admin" or "Moderator" before loading this script.', true);
    return;
  }

  render();
  setText("#doctor-role-note", isAdmin
    ? "Doctor details and changes are stored in the shared directory database."
    : "Doctor directory data is loaded from the shared database.");

  section.querySelector("#doctor-add-button").addEventListener("click", () => openForm());
  const townshipTrigger = section.querySelector("#doctor-township-trigger");
  const townshipMenu = section.querySelector("#doctor-township-options");
  const townshipSelect = section.querySelector("#doctor-township-filter");
  townshipTrigger.addEventListener("click", () => {
    const isOpen = townshipTrigger.getAttribute("aria-expanded") === "true";
    townshipTrigger.setAttribute("aria-expanded", String(!isOpen));
    townshipMenu.hidden = isOpen;
  section.querySelector(".doctor-township-field").classList.toggle("doctor-township-field--open", !isOpen);
  });
  townshipMenu.addEventListener("click", (event) => {
    const option = event.target.closest("[data-location-value]");
    if (!option) return;
    townshipSelect.value = option.dataset.locationValue;
    townshipSelect.dispatchEvent(new Event("change", { bubbles: true }));
    renderFilters();
    closeTownshipMenu();
    townshipTrigger.focus();
  });
  townshipMenu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeTownshipMenu();
      townshipTrigger.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (!section.querySelector(".doctor-township-field").contains(event.target)) closeTownshipMenu();
  });
  ["#doctor-search", "#doctor-township-filter"]
    .forEach((selector) => section.querySelector(selector).addEventListener(
      selector === "#doctor-search" ? "input" : "change",
      () => {
        currentPage = 1;
        renderDoctors();
      },
    ));
  previousPageButton.addEventListener("click", () => {
  if (currentPage <= 1) return;
  currentPage -= 1;
  renderDoctors();
  });
  nextPageButton.addEventListener("click", () => {
  const pageCount = Math.max(1, Math.ceil(visibleDoctors().length / pageSize));
  if (currentPage >= pageCount) return;
  currentPage += 1;
  renderDoctors();
  });
  pageButtons.addEventListener("click", (event) => {
    const button = event.target.closest("[data-doctor-page]");
    if (!button) return;
    const page = Number(button.dataset.doctorPage);
    const pageCount = Math.max(1, Math.ceil(visibleDoctors().length / pageSize));
    if (page >= 1 && page <= pageCount && page !== currentPage) {
      currentPage = page;
      renderDoctors();
    }
  });

  section.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-doctor-action]");
    if (!button || button.disabled) return;
    const card = button.closest("[data-doctor-id]");
    const doctor = doctorsData.find((item) => item.id === card?.dataset.doctorId);
    if (!doctor) return;

    const action = button.dataset.doctorAction;
    if (action === "edit") {
      openForm(doctor);
      return;
    }
    if (action === "delete" && isAdmin) {
      if (!window.confirm(`Delete ${doctor.fullName} from the doctor directory? This cannot be undone.`)) return;
      button.disabled = true;
      showFeedback(`Deleting ${doctor.fullName}...`);
      try {
        await doctorApi(`/api/admin/doctors/${encodeURIComponent(doctor.id)}`, { method: "DELETE" });
        doctorsData.splice(doctorsData.indexOf(doctor), 1);
        render();
        const refreshed = await loadDoctors();
        showFeedback(refreshed
          ? `${doctor.fullName} was deleted from the database.`
          : `${doctor.fullName} was deleted, but the directory could not be refreshed.`,
        !refreshed);
      } catch (error) {
        showFeedback(error.message || "The doctor listing could not be deleted.", true);
      } finally {
        button.disabled = false;
      }
    }
  });

  section.querySelector("#doctor-form-close").addEventListener("click", () => closeDialog(formDialog));
  section.querySelector("#doctor-form-cancel").addEventListener("click", () => closeDialog(formDialog));

  formDialog.addEventListener("click", (event) => {
    if (event.target === formDialog) closeDialog(formDialog);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const formData = new FormData(form);
    const optionalValue = (name) => {
      const value = String(formData.get(name) || "").trim();
      return value || null;
    };
    const doctorPayload = {
      display_name: String(formData.get("fullName") || "").trim(),
      specialties: String(formData.get("specialties") || "").trim(),
      special_interests: optionalValue("bio"),
      clinic_name: String(formData.get("clinicName") || "").trim(),
      city: String(formData.get("city") || "").trim(),
      address: String(formData.get("clinicAddress") || "").trim(),
      phone: optionalValue("phoneNumber"),
      consultation_hours: optionalValue("consultationHours"),
      township: optionalValue("township"),
      source_url: optionalValue("sourceUrl"),
      listing_key: optionalValue("listingKey"),
      clinic_email: optionalValue("clinicEmail"),
      clinic_website: optionalValue("clinicWebsite"),
    };
    const doctorId = editingDoctorId;
    const submitButton = form.querySelector('[type="submit"]');
    submitButton.disabled = true;
    showFormError("");
    showFeedback(doctorId ? "Saving doctor changes..." : "Adding doctor listing...");
    try {
      await doctorApi(
        doctorId ? `/api/admin/doctors/${encodeURIComponent(doctorId)}` : "/api/admin/doctors",
        {
          method: doctorId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(doctorPayload),
        },
      );
      closeDialog(formDialog);
      currentPage = 1;
      const refreshed = await loadDoctors();
      showFeedback(
        refreshed
          ? doctorId ? "Doctor listing updated in the database." : "Doctor listing added to the database."
          : "The change was saved, but the doctor list could not be refreshed.",
        !refreshed,
      );
    } catch (error) {
      showFormError(error.message || "The doctor listing could not be saved.");
    } finally {
      submitButton.disabled = false;
    }
  });

  loadDoctors({ showLoading: true });
})();
