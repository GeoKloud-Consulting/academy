
(() => {
  "use strict";

  const feed = document.getElementById("projectfeed");
  if (!feed) return;

  const CSV_URL = window.GK_SHEETS?.projects;
  const PROJECTS_PER_PAGE = 12;

  const searchInput = document.querySelector(".psearch");
  const filterContainer = document.querySelector(".pfilters");

  let allProjects = [];
  let activeCategory = "All";
  let currentPage = 1;

  // Escape text before inserting it into HTML.
  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  // Parse CSV while respecting commas and quotes inside cells.
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let insideQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const next = text[i + 1];

      if (char === '"' && insideQuotes && next === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        insideQuotes = !insideQuotes;
      } else if (char === "," && !insideQuotes) {
        row.push(cell.trim());
        cell = "";
      } else if ((char === "\n" || char === "\r") && !insideQuotes) {
        if (char === "\r" && next === "\n") i++;
        row.push(cell.trim());

        if (row.some(value => value !== "")) rows.push(row);

        row = [];
        cell = "";
      } else {
        cell += char;
      }
    }

    row.push(cell.trim());
    if (row.some(value => value !== "")) rows.push(row);

    return rows;
  }

  // Convert Google Drive sharing links into thumbnail URLs.
  function optimiseImageURL(url) {
    if (!url) return "";

    const driveMatch = url.match(
      /drive\.google\.com\/file\/d\/([^/?#]+)/
    );

    if (driveMatch) {
      return `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w640`;
    }

    const directDriveMatch = url.match(
      /drive\.google\.com\/(?:open\?|uc\?).*?id=([^&]+)/
    );

    if (directDriveMatch) {
      return `https://drive.google.com/thumbnail?id=${directDriveMatch[1]}&sz=w640`;
    }

    return url;
  }

  function validProjectURL(url) {
    try {
      const parsed = new URL(url);
      return ["http:", "https:"].includes(parsed.protocol) &&
        !parsed.hostname.includes("example.com");
    } catch {
      return false;
    }
  }

  function getProjectData(row) {
    return {
      id: row[0] || "",
      title: row[1] || "Untitled Project",
      learner: row[2] || "GeoKloud Academy Learner",
      cohort: row[3] || "",
      category: row[4] || "General",
      tools: row[5] || "",
      description: row[6] || "",
      image: optimiseImageURL(row[7] || ""),
      url: row[8] || "",
      date: row[9] || ""
    };
  }

  function getFilteredProjects() {
    const searchTerm = searchInput
      ? searchInput.value.trim().toLowerCase()
      : "";

    return allProjects.filter(project => {
      const matchesCategory =
        activeCategory === "All" ||
        project.category.toLowerCase() === activeCategory.toLowerCase();

      const searchableText = [
        project.title,
        project.learner,
        project.cohort,
        project.category,
        project.tools,
        project.description
      ].join(" ").toLowerCase();

      return matchesCategory && searchableText.includes(searchTerm);
    });
  }

  function renderProjects() {
    const filtered = getFilteredProjects();
    const totalPages = Math.max(
      1,
      Math.ceil(filtered.length / PROJECTS_PER_PAGE)
    );

    currentPage = Math.min(currentPage, totalPages);

    const start = (currentPage - 1) * PROJECTS_PER_PAGE;
    const visibleProjects = filtered.slice(
      start,
      start + PROJECTS_PER_PAGE
    );

    if (!filtered.length) {
      feed.innerHTML = `
        <div class="pstatus">
          No projects found. Try another search or category.
        </div>`;
      renderPagination(0);
      return;
    }

    feed.innerHTML = visibleProjects.map(project => {
      const imageHTML = project.image
        ? `<img
             class="pimage"
             src="${escapeHTML(project.image)}"
             alt="${escapeHTML(project.title)}"
             loading="lazy"
             decoding="async"
             width="640"
             height="400"
             onerror="this.parentElement.innerHTML='<div class=&quot;pplaceholder&quot;>🌍</div>'"
           >`
        : `<div class="pplaceholder">🌍</div>`;

      const card = `
        <article class="pcard">
          <div class="pimagewrap">
            ${imageHTML}
          </div>

          <div class="pbody">
            <div class="pmeta">
              <span class="pcategory">
                ${escapeHTML(project.category)}
              </span>
            </div>

            <h3>${escapeHTML(project.title)}</h3>

            <p>
              ${escapeHTML(project.learner)}
              ${project.cohort
                ? ` · ${escapeHTML(project.cohort)}`
                : ""}
            </p>

            ${
              validProjectURL(project.url)
                ? `<a
                     class="pmore"
                     href="${escapeHTML(project.url)}"
                     target="_blank"
                     rel="noopener noreferrer"
                   >Click for more ↗</a>`
                : `<span class="pmore">Project link unavailable</span>`
            }
          </div>
        </article>`;

      return card;
    }).join("");

    renderPagination(filtered.length);
  }

  function renderPagination(totalItems) {
    let pagination = document.getElementById("ppagination");

    if (!pagination) {
      pagination = document.createElement("nav");
      pagination.id = "ppagination";
      pagination.className = "ppagination";
      pagination.setAttribute("aria-label", "Project pages");
      feed.insertAdjacentElement("afterend", pagination);
    }

    const totalPages = Math.ceil(totalItems / PROJECTS_PER_PAGE);

    if (totalPages <= 1) {
      pagination.innerHTML = "";
      return;
    }

    let buttons = `
      <button type="button" data-page="${currentPage - 1}"
        ${currentPage === 1 ? "disabled" : ""}>
        Previous
      </button>`;

    for (let page = 1; page <= totalPages; page++) {
      buttons += `
        <button
          type="button"
          data-page="${page}"
          class="${page === currentPage ? "active" : ""}"
          ${page === currentPage ? 'aria-current="page"' : ""}
        >${page}</button>`;
    }

    buttons += `
      <button type="button" data-page="${currentPage + 1}"
        ${currentPage === totalPages ? "disabled" : ""}>
        Next
      </button>`;

    pagination.innerHTML = buttons;
  }

  function renderFilters() {
    if (!filterContainer) return;

    const categories = [
      "All",
      ...new Set(
        allProjects
          .map(project => project.category.trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b))
      )
    ];

    filterContainer.innerHTML = categories.map(category => `
      <button
        type="button"
        class="${category === activeCategory ? "active" : ""}"
        data-category="${escapeHTML(category)}"
        aria-pressed="${category === activeCategory}"
      >${escapeHTML(category)}</button>
    `).join("");
  }

  // Search projects.
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentPage = 1;
      renderProjects();
    });
  }

  // Filter projects by category.
  if (filterContainer) {
    filterContainer.addEventListener("click", event => {
      const button = event.target.closest("button[data-category]");
      if (!button) return;

      activeCategory = button.dataset.category;
      currentPage = 1;

      renderFilters();
      renderProjects();
    });
  }

  // Navigate between pages.
  document.addEventListener("click", event => {
    const button = event.target.closest(
      "#ppagination button[data-page]"
    );

    if (!button || button.disabled) return;

    currentPage = Number(button.dataset.page);
    renderProjects();

    feed.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  });

  async function loadProjects() {
    if (!CSV_URL) {
      feed.innerHTML = `
        <div class="pstatus">
          Project data configuration was not found.
        </div>`;
      return;
    }

    try {
      const response = await fetch(CSV_URL, { cache: "no-cache" });

      if (!response.ok) {
        throw new Error(`Unable to load project data (${response.status}).`);
      }

      const csvText = await response.text();
      const rows = parseCSV(csvText);

      // Skip the spreadsheet header.
      allProjects = rows.slice(1)
        .filter(row => row[1] || row[2])
        .map(getProjectData);

      if (!allProjects.length) {
        feed.innerHTML = `
          <div class="pstatus">
            No learner projects have been published yet.
          </div>`;
        return;
      }

      renderFilters();
      renderProjects();

    } catch (error) {
      console.error("Project Gallery error:", error);

      feed.innerHTML = `
        <div class="pstatus">
          We couldn't load learner projects.
          Please refresh the page and try again.
        </div>`;
    }
  }

  loadProjects();
})();
