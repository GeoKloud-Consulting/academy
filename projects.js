
(() => {
  "use strict";

  const sheetUrl = (window.GK_SHEETS || {}).projects;

  const feed = document.getElementById("projectfeed");
  const filters = document.getElementById("pfilters");
  const search = document.getElementById("psearch");
  const count = document.getElementById("pcount");

  if (!feed || !filters || !search || !count) return;

  let projects = [];
  let activeCategory = "All";

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);

  function safeURL(value) {
    try {
      const url = new URL(String(value || "").trim());

      if (!["https:", "http:"].includes(url.protocol)) return "";

      // Do not treat example.com placeholder links as real projects.
      if (
        url.hostname === "example.com" ||
        url.hostname.endsWith(".example.com")
      ) return "";

      return url.href;
    } catch {
      return "";
    }
  }

  function imageURL(value) {
    const url = safeURL(value);
    if (!url) return "";

    const drive = url.match(/drive\.google\.com\/file\/d\/([^/]+)/);

    if (drive) {
      return `https://drive.google.com/thumbnail?id=${encodeURIComponent(drive[1])}&sz=w1200`;
    }

    return url;
  }

  function parseCSV(csv) {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;

    for (let i = 0; i < csv.length; i++) {
      const char = csv[i];
      const next = csv[i + 1];

      if (char === '"' && quoted && next === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = !quoted;
      } else if (char === "," && !quoted) {
        row.push(cell.trim());
        cell = "";
      } else if ((char === "\n" || char === "\r") && !quoted) {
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
    if (rows.length < 2) return [];

    const headers = rows.shift().map(value =>
      value.replace(/^\uFEFF/, "").trim().toLowerCase()
    );

    const index = name => headers.indexOf(name);

    const get = (values, name) => {
      const position = index(name);
      return position >= 0 ? (values[position] || "").trim() : "";
    };

    return rows.map(values => ({
      title: get(values, "project title"),
      learner: get(values, "learner name"),
      cohort: get(values, "cohort"),
      category: get(values, "category"),
      image: get(values, "image url"),
      projectUrl: get(values, "project url")
    })).filter(project =>
      project.title && project.learner
    );
  }

  function showMessage(message) {
    feed.innerHTML = `
      <div class="pplaceholder"
        style="grid-column:1/-1;padding:35px;text-align:center">
        ${escapeHTML(message)}
      </div>`;

    count.textContent = "";
    filters.innerHTML = "";
  }

  function renderFilters() {
    const categories = [
      "All",
      ...new Set(projects.map(p => p.category).filter(Boolean))
    ];

    filters.innerHTML = categories.map(category => `
      <button type="button"
        class="pfilter ${category === activeCategory ? "active" : ""}"
        data-category="${escapeHTML(category)}">
        ${escapeHTML(category)}
      </button>
    `).join("");

    filters.querySelectorAll("[data-category]").forEach(button => {
      button.addEventListener("click", () => {
        activeCategory = button.dataset.category;
        renderFilters();
        renderProjects();
      });
    });
  }

  function renderProjects() {
    const term = search.value.trim().toLowerCase();

    const visible = projects.filter(project => {
      const matchesCategory =
        activeCategory === "All" ||
        project.category === activeCategory;

      const searchable = [
        project.title,
        project.learner,
        project.cohort,
        project.category
      ].join(" ").toLowerCase();

      return matchesCategory && searchable.includes(term);
    });

    count.textContent =
      `${visible.length} project${visible.length === 1 ? "" : "s"}`;

    if (!visible.length) {
      feed.innerHTML = `
        <div class="pplaceholder"
          style="grid-column:1/-1;padding:35px;text-align:center">
          No projects match your search. Try another keyword or category.
        </div>`;
      return;
    }

    feed.innerHTML = visible.map(project => {
      const image = imageURL(project.image);
      const link = safeURL(project.projectUrl);

      return `
        <article class="pcard">

          <div class="pimage">
            ${image
              ? `<img src="${escapeHTML(image)}"
                  alt="${escapeHTML(project.title)}"
                  loading="lazy"
                  onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">
                 <div class="pplaceholder" style="display:none">
                   Project image unavailable
                 </div>`
              : `<div class="pplaceholder">
                   Project image coming soon
                 </div>`}
          </div>

          <div class="pbody">

            ${project.category
              ? `<span class="pcategory">
                   ${escapeHTML(project.category)}
                 </span>`
              : ""}

            <h3>${escapeHTML(project.title)}</h3>

            <p>${escapeHTML(project.learner)}</p>

            ${project.cohort
              ? `<div class="pmeta">
                   <span>${escapeHTML(project.cohort)}</span>
                 </div>`
              : ""}

            ${link
              ? `<a class="btn"
                   href="${escapeHTML(link)}"
                   target="_blank"
                   rel="noopener noreferrer">
                   Click for more ↗
                 </a>`
              : `<span class="btn" aria-disabled="true"
                   style="opacity:.6;cursor:default">
                   Project link coming soon
                 </span>`}

          </div>
        </article>`;
    }).join("");
  }

  search.addEventListener("input", renderProjects);

  async function loadProjects() {
    if (!sheetUrl) {
      showMessage("The project spreadsheet has not been configured yet.");
      return;
    }

    showMessage("Loading learner projects...");

    try {
      const response = await fetch(sheetUrl, {
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error("Spreadsheet could not be loaded.");
      }

      const csv = await response.text();
      const loaded = parseCSV(csv);

      if (!loaded.length) {
        showMessage(
          "No learner projects have been published yet. Please check back soon."
        );
        return;
      }

      projects = loaded;
      renderFilters();
      renderProjects();

    } catch (error) {
      console.error("Project Gallery:", error);

      showMessage(
        "Projects could not be loaded right now. Please refresh the page later."
      );
    }
  }

  loadProjects();
})();
