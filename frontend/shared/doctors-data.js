(() => {
  const conditions = [
    "Acne",
    "Eczema",
    "Fungal Infection",
    "Psoriasis",
    "Melasma",
    "Rosacea",
    "Vitiligo",
    "Contact Dermatitis",
    "Atopic Dermatitis",
    "Hair Loss",
  ];

  const doctorsData = [
    {
      id: "dr-mya-thandar",
      fullName: "Dr. Mya Thandar",
      avatarUrl: "https://i.pravatar.cc/96?img=47",
      qualifications: "MBBS, M.Med.Sc (Dermatology)",
      licenseNumber: "MMC-DER-2014-0831",
      experienceYears: 12,
      specializations: ["Acne", "Melasma", "Rosacea"],
      bio: "Dermatologist focused on evidence-based care for acne, pigmentation, and sensitive skin.",
      clinicName: "Golden Lotus Skin Clinic",
      township: "Bahan",
      clinicAddress: "No. 18, Shwe Taung Kyar Street, Bahan Township, Yangon",
      consultationHours: "Mon-Fri, 09:00-16:00",
      phoneNumber: "+95 9 420 110 821",
      status: "Approved",
      isActive: true,
      addedBy: "Admin",
    },
    {
      id: "dr-kyaw-min",
      fullName: "Dr. Kyaw Min Htet",
      avatarUrl: "https://i.pravatar.cc/96?img=12",
      qualifications: "MBBS, Dip. Dermatology",
      licenseNumber: "MMC-DER-2018-1274",
      experienceYears: 8,
      specializations: ["Eczema", "Atopic Dermatitis", "Contact Dermatitis"],
      bio: "Provides practical treatment plans for eczema and allergic skin conditions.",
      clinicName: "River View Dermatology Centre",
      township: "Sanchaung",
      clinicAddress: "No. 64, Pyay Road, Sanchaung Township, Yangon",
      consultationHours: "Tue-Sat, 10:00-17:00",
      phoneNumber: "+95 9 421 208 644",
      status: "Approved",
      isActive: true,
      addedBy: "Admin",
    },
    {
      id: "dr-hnin-yu",
      fullName: "Dr. Hnin Yu Lwin",
      avatarUrl: "https://i.pravatar.cc/96?img=44",
      qualifications: "MBBS, M.Med.Sc (Dermatology), MRCP",
      licenseNumber: "MMC-DER-2011-0618",
      experienceYears: 15,
      specializations: ["Psoriasis", "Eczema", "Vitiligo"],
      bio: "Special interest in long-term care for inflammatory and pigment-related skin disorders.",
      clinicName: "Shwe Pyi Thar Specialist Clinic",
      township: "Kamayut",
      clinicAddress: "No. 9, Inya Road, Kamayut Township, Yangon",
      consultationHours: "Mon-Thu, 08:30-15:30",
      phoneNumber: "+95 9 420 334 950",
      status: "Pending",
      isActive: true,
      addedBy: "Moderator",
    },
    {
      id: "dr-aung-ko",
      fullName: "Dr. Aung Ko Ko",
      avatarUrl: "https://i.pravatar.cc/96?img=60",
      qualifications: "MBBS, Dip. Dermatology, MRCGP",
      licenseNumber: "MMC-DER-2020-1542",
      experienceYears: 6,
      specializations: ["Fungal Infection", "Acne", "Hair Loss"],
      bio: "Treats common skin and scalp concerns with a patient-first approach.",
      clinicName: "North Dagon Medical Hub",
      township: "North Dagon",
      clinicAddress: "No. 25, Pinlon Road, North Dagon Township, Yangon",
      consultationHours: "Mon-Sat, 13:00-19:00",
      phoneNumber: "+95 9 421 779 203",
      status: "Approved",
      isActive: false,
      addedBy: "Admin",
    },
    {
      id: "dr-may-thiri",
      fullName: "Dr. May Thiri Aung",
      avatarUrl: "https://i.pravatar.cc/96?img=49",
      qualifications: "MBBS, M.Med.Sc (Dermatology)",
      licenseNumber: "MMC-DER-2016-0993",
      experienceYears: 10,
      specializations: ["Melasma", "Rosacea", "Acne"],
      bio: "Experienced in dermatology consultations for adults and adolescents.",
      clinicName: "WellSpring Skin & Laser Clinic",
      township: "Yankin",
      clinicAddress: "No. 41, Kabar Aye Pagoda Road, Yankin Township, Yangon",
      consultationHours: "Mon-Fri, 10:00-18:00",
      phoneNumber: "+95 9 420 651 377",
      status: "Rejected",
      isActive: false,
      addedBy: "Moderator",
    },
    {
      id: "dr-thiri-zaw",
      fullName: "Dr. Thiri Zaw",
      avatarUrl: "https://i.pravatar.cc/96?img=45",
      qualifications: "MBBS, Dip. Dermatology",
      licenseNumber: "MMC-DER-2019-1386",
      experienceYears: 7,
      specializations: ["Fungal Infection", "Eczema", "Psoriasis"],
      bio: "Offers consultations for recurring rashes and fungal skin conditions.",
      clinicName: "Mandalay Skin Care Clinic",
      township: "Chanayethazan",
      clinicAddress: "No. 112, 78th Street, Chanayethazan Township, Mandalay",
      consultationHours: "Mon-Sat, 09:00-16:30",
      phoneNumber: "+95 9 797 220 614",
      status: "Approved",
      isActive: true,
      addedBy: "Admin",
    },
    {
      id: "dr-nay-chi-win",
      fullName: "Dr. Nay Chi Win",
      avatarUrl: "https://i.pravatar.cc/96?img=32",
      qualifications: "MBBS, M.Med.Sc (Dermatology)",
      licenseNumber: "MMC-DER-2015-0907",
      experienceYears: 11,
      specializations: ["Acne", "Atopic Dermatitis", "Melasma"],
      bio: "Provides careful, evidence-based care for acne and common inflammatory skin conditions.",
      clinicName: "Tharaphu Skin & Laser Centre",
      township: "Mayangone",
      clinicAddress: "No. 38, Kyaik Waing Pagoda Road, Mayangone Township, Yangon",
      consultationHours: "Mon-Fri, 09:30-17:00",
      phoneNumber: "+95 9 421 550 318",
      status: "Approved",
      isActive: true,
      addedBy: "Admin",
    },
    {
      id: "dr-soe-min-naing",
      fullName: "Dr. Soe Min Naing",
      avatarUrl: "https://i.pravatar.cc/96?img=13",
      qualifications: "MBBS, Dip. Dermatology",
      licenseNumber: "MMC-DER-2017-1163",
      experienceYears: 9,
      specializations: ["Fungal Infection", "Psoriasis", "Contact Dermatitis"],
      bio: "Focuses on diagnosis and ongoing care for persistent rashes and fungal infections.",
      clinicName: "Mingalar Dermatology Clinic",
      township: "Ahlone",
      clinicAddress: "No. 12, Strand Road, Ahlone Township, Yangon",
      consultationHours: "Tue-Sat, 09:00-16:00",
      phoneNumber: "+95 9 420 773 146",
      status: "Approved",
      isActive: true,
      addedBy: "Admin",
    },
    {
      id: "dr-ei-ei-phyu",
      fullName: "Dr. Ei Ei Phyu",
      avatarUrl: "https://i.pravatar.cc/96?img=26",
      qualifications: "MBBS, Dip. Dermatology",
      licenseNumber: "MMC-DER-2021-1721",
      experienceYears: 5,
      specializations: ["Melasma", "Acne", "Vitiligo"],
      bio: "Supports patients with pigmentation concerns and a range of common skin conditions.",
      clinicName: "Mandalay Aesthetic & Skin Clinic",
      township: "Chanmyathazi",
      clinicAddress: "No. 56, 62nd Street, Chanmyathazi Township, Mandalay",
      consultationHours: "Mon-Sat, 10:00-17:00",
      phoneNumber: "+95 9 797 642 531",
      status: "Pending",
      isActive: true,
      addedBy: "Moderator",
    },
  ];

  window.doctorsData = doctorsData;
  const section = document.querySelector("#dermatologist-management-section");
  if (!section) return;

  const role = window.CURRENT_USER_ROLE;
  const isAdmin = role === "Admin";
  const feedback = section.querySelector("#doctor-feedback");
  const cardGrid = section.querySelector("#doctor-card-grid");
  const formDialog = section.querySelector("#doctor-form-dialog");
  const form = section.querySelector("#doctor-form");
  const conditionsContainer = section.querySelector("#doctor-condition-options");
  const previousPageButton = section.querySelector("#doctor-prev-page");
  const nextPageButton = section.querySelector("#doctor-next-page");
  const pageSize = 6;
  let currentPage = 1;
  let editingDoctorId = null;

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
    button.className = className;
    button.dataset.doctorAction = action;
    button.textContent = label;
    cell.append(button);
    return button;
  }

  function renderConditions() {
    conditionsContainer.replaceChildren();
    conditions.forEach((condition) => {
      const wrapper = document.createElement("label");
      wrapper.className = "doctor-condition-option form-check";
      const checkbox = document.createElement("input");
      checkbox.className = "form-check-input";
      checkbox.type = "checkbox";
      checkbox.name = "specializations";
      checkbox.value = condition;
      const text = document.createElement("span");
      text.className = "form-check-label";
      text.textContent = condition;
      wrapper.append(checkbox, text);
      conditionsContainer.append(wrapper);
    });
  }

  function renderFilters() {
    const townshipFilter = section.querySelector("#doctor-township-filter");
    const selectedTownship = townshipFilter.value;
    const townships = [...new Set(doctorsData.map((doctor) => doctor.township))].sort();
    townshipFilter.replaceChildren(new Option("All townships", ""));
    townships.forEach((township) => townshipFilter.add(new Option(township, township)));
    townshipFilter.value = townships.includes(selectedTownship) ? selectedTownship : "";
  }

  function renderSummary() {
    setText("#doctor-total-count", String(doctorsData.length));
    setText("#doctor-active-count", String(doctorsData.filter(
      (doctor) => doctor.isActive && doctor.status === "Approved",
    ).length));
    setText("#doctor-pending-count", String(doctorsData.filter(
      (doctor) => doctor.status === "Pending",
    ).length));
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
    const township = section.querySelector("#doctor-township-filter").value;
    const condition = section.querySelector("#doctor-condition-filter").value;
    const status = section.querySelector("#doctor-status-filter").value;
    return doctorsData.filter((doctor) => {
      const searchable = [
        doctor.fullName,
        doctor.qualifications,
        doctor.licenseNumber,
        doctor.clinicName,
        doctor.township,
        doctor.clinicAddress,
        doctor.phoneNumber,
        doctor.specializations.join(" "),
      ].join(" ").toLowerCase();
      return (!query || searchable.includes(query))
        && (!township || doctor.township === township)
        && (!condition || doctor.specializations.includes(condition))
        && (!status || doctor.status === status);
    });
  }

  function makeDoctorDetail(label, value, className = "") {
    const detail = document.createElement("div");
    detail.className = `doctor-detail${className ? ` ${className}` : ""}`;
    const labelElement = document.createElement("span");
    labelElement.className = "doctor-detail-label";
    labelElement.textContent = label;
    const valueElement = document.createElement("span");
    valueElement.className = "doctor-detail-value";
    valueElement.textContent = value || "—";
    detail.append(labelElement, valueElement);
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
      ? `Showing ${firstItem}-${lastItem} of ${matches.length} dermatologists`
      : "Showing 0 dermatologists");
    setText("#doctor-page-current", `Page ${currentPage} of ${pageCount}`);
    previousPageButton.disabled = currentPage <= 1;
    nextPageButton.disabled = currentPage >= pageCount;
    section.querySelector("#doctor-pagination").hidden = pageCount <= 1;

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
      const qualifications = document.createElement("p");
      qualifications.className = "doctor-card-qualifications";
      qualifications.textContent = doctor.qualifications;
      const experience = document.createElement("small");
      experience.textContent = `${doctor.experienceYears} years' experience`;
      identityCopy.append(name, qualifications, experience);
      identity.append(avatar, identityCopy);
      header.append(identity);

      const status = document.createElement("span");
      status.className = `badge rounded-pill doctor-status-badge ${doctor.status === "Approved"
        ? "text-bg-success"
        : doctor.status === "Pending" ? "text-bg-warning" : "text-bg-secondary"}`;
      status.textContent = doctor.status;
      header.append(status);
      card.append(header);

      const license = makeDoctorDetail("License number", doctor.licenseNumber);
      license.classList.add("doctor-card-license");
      card.append(license);

      const conditionsSection = document.createElement("section");
      conditionsSection.className = "doctor-card-section";
      const conditionsTitle = document.createElement("h3");
      conditionsTitle.textContent = "Treats";
      const conditionsCell = document.createElement("div");
      conditionsCell.className = "doctor-condition-cell";
      doctor.specializations.forEach((condition) => {
        const badge = document.createElement("span");
        badge.className = "badge rounded-pill doctor-condition-badge";
        badge.textContent = condition;
        conditionsCell.append(badge);
      });
      conditionsSection.append(conditionsTitle, conditionsCell);
      card.append(conditionsSection);

      const clinicSection = document.createElement("section");
      clinicSection.className = "doctor-card-section";
      const clinicTitle = document.createElement("h3");
      clinicTitle.textContent = "Practice details";
      const clinicDetails = document.createElement("div");
      clinicDetails.className = "doctor-clinic-details";
      clinicDetails.append(
        makeDoctorDetail("Clinic", doctor.clinicName),
        makeDoctorDetail("Township", doctor.township),
        makeDoctorDetail("Hours", doctor.consultationHours),
        makeDoctorDetail("Phone", doctor.phoneNumber),
      );
      clinicSection.append(clinicTitle, clinicDetails);
      card.append(clinicSection);

      const footer = document.createElement("div");
      footer.className = "doctor-card-footer";
      const actionsCell = document.createElement("div");
      actionsCell.className = "doctor-card-actions";
      addActionButton(actionsCell, "Edit", "edit", "btn btn-sm btn-outline-primary");
      if (isAdmin) addActionButton(actionsCell, "Delete", "delete", "btn btn-sm btn-outline-danger");
      if (!isAdmin) {
        const activeLabel = document.createElement("label");
        activeLabel.className = "form-check form-switch doctor-active-switch";
        const activeInput = document.createElement("input");
        activeInput.className = "form-check-input";
        activeInput.type = "checkbox";
        activeInput.checked = doctor.isActive;
        activeInput.setAttribute("aria-label", `Set ${doctor.fullName} ${doctor.isActive ? "inactive" : "active"}`);
        activeInput.dataset.doctorAction = "toggle-active";
        const activeText = document.createElement("span");
        activeText.className = "doctor-active-label";
        activeText.textContent = "Active";
        activeLabel.append(activeText, activeInput);
        footer.append(activeLabel);
      }
      footer.append(actionsCell);
      card.append(footer);
      column.append(card);
      cardGrid.append(column);
    });

    section.querySelector("#doctor-empty-state").hidden = cardGrid.children.length !== 0;
  }

  function render() {
    renderFilters();
    renderSummary();
    renderDoctors();
  }

  function openForm(doctor = null) {
    form.reset();
    editingDoctorId = doctor?.id || null;
    showFormError("");
    setText("#doctor-form-title", doctor ? "Edit dermatologist" : "Add dermatologist");
    setText("#doctor-form-submit", doctor ? "Save changes" : "Add doctor");
    form.elements.namedItem("fullName").value = doctor?.fullName || "";
    form.elements.namedItem("avatarUrl").value = doctor?.avatarUrl || "";
    form.elements.namedItem("qualifications").value = doctor?.qualifications || "";
    form.elements.namedItem("licenseNumber").value = doctor?.licenseNumber || "";
    form.elements.namedItem("experienceYears").value = doctor?.experienceYears ?? "";
    form.elements.namedItem("bio").value = doctor?.bio || "";
    form.elements.namedItem("clinicName").value = doctor?.clinicName || "";
    form.elements.namedItem("township").value = doctor?.township || "";
    form.elements.namedItem("clinicAddress").value = doctor?.clinicAddress || "";
    form.elements.namedItem("consultationHours").value = doctor?.consultationHours || "";
    form.elements.namedItem("phoneNumber").value = doctor?.phoneNumber || "";
    conditionsContainer.querySelectorAll('input[name="specializations"]').forEach((checkbox) => {
      checkbox.checked = Boolean(doctor?.specializations.includes(checkbox.value));
    });
    formDialog.showModal();
  }

  function closeDialog(dialog) {
    if (dialog.open) dialog.close();
  }

  if (!isAdmin && role !== "Moderator") {
    showFeedback('Set window.CURRENT_USER_ROLE to "Admin" or "Moderator" before loading this script.', true);
    return;
  }

  renderConditions();
  render();
  setText("#doctor-role-note", isAdmin
    ? "New doctors are approved immediately. Admins can add, edit, and delete profiles."
    : "New doctors are submitted as pending. Moderators can edit profiles and change active status.");

  section.querySelector("#doctor-add-button").addEventListener("click", () => openForm());
  ["#doctor-search", "#doctor-township-filter", "#doctor-condition-filter", "#doctor-status-filter"]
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

  section.addEventListener("click", (event) => {
    const button = event.target.closest("[data-doctor-action]");
    if (!button) return;
    const card = button.closest("[data-doctor-id]");
    const doctor = doctorsData.find((item) => item.id === card?.dataset.doctorId);
    if (!doctor) return;

    const action = button.dataset.doctorAction;
    if (action === "toggle-active") {
      doctor.isActive = button.checked;
      button.setAttribute("aria-label", `Set ${doctor.fullName} ${doctor.isActive ? "inactive" : "active"}`);
      renderSummary();
      showFeedback(`${doctor.fullName} is now ${doctor.isActive ? "active" : "inactive"}.`);
    } else if (action === "edit") {
      openForm(doctor);
    } else if (action === "delete" && isAdmin) {
      if (!window.confirm(`Delete ${doctor.fullName} from this in-memory list?`)) return;
      doctorsData.splice(doctorsData.indexOf(doctor), 1);
      render();
      showFeedback(`${doctor.fullName} deleted from this dashboard session.`);
    }
  });

  section.querySelector("#doctor-form-close").addEventListener("click", () => closeDialog(formDialog));
  section.querySelector("#doctor-form-cancel").addEventListener("click", () => closeDialog(formDialog));

  formDialog.addEventListener("click", (event) => {
    if (event.target === formDialog) closeDialog(formDialog);
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const formData = new FormData(form);
    const specializations = formData.getAll("specializations");
    if (!specializations.length) {
      showFormError("Select at least one treatable skin condition.");
      conditionsContainer.querySelector("input").focus();
      return;
    }

    const doctorValues = {
      fullName: String(formData.get("fullName")).trim(),
      avatarUrl: String(formData.get("avatarUrl")).trim(),
      qualifications: String(formData.get("qualifications")).trim(),
      licenseNumber: String(formData.get("licenseNumber")).trim(),
      experienceYears: Number(formData.get("experienceYears")),
      specializations,
      bio: String(formData.get("bio")).trim(),
      clinicName: String(formData.get("clinicName")).trim(),
      township: String(formData.get("township")).trim(),
      clinicAddress: String(formData.get("clinicAddress")).trim(),
      consultationHours: String(formData.get("consultationHours")).trim(),
      phoneNumber: String(formData.get("phoneNumber")).trim(),
    };

    if (doctorValues.avatarUrl) {
      try {
        const url = new URL(doctorValues.avatarUrl, window.location.href);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error("Unsupported image URL protocol.");
        doctorValues.avatarUrl = url.href;
      } catch {
        showFormError("Enter a valid HTTP or HTTPS avatar URL, or leave it blank.");
        form.elements.namedItem("avatarUrl").focus();
        return;
      }
    }

    if (editingDoctorId) {
      const existing = doctorsData.find((doctor) => doctor.id === editingDoctorId);
      if (!existing) {
        showFeedback("This doctor is no longer available to edit.", true);
        closeDialog(formDialog);
        render();
        return;
      }
      Object.assign(existing, doctorValues);
      closeDialog(formDialog);
      render();
      showFormError("");
      showFeedback(`${existing.fullName} updated in this dashboard session.`);
      return;
    }

    const newDoctor = {
      id: `doctor-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ...doctorValues,
      status: isAdmin ? "Approved" : "Pending",
      isActive: true,
      addedBy: role,
    };
    doctorsData.unshift(newDoctor);
    currentPage = 1;
    closeDialog(formDialog);
    render();
    showFormError("");
    showFeedback(`${newDoctor.fullName} added as ${newDoctor.status.toLowerCase()}.`);
  });
})();
