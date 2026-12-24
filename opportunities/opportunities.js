
/* =========================================================
   GeoKloud Academy - Opportunities Board
   Google Sheets CSV data loader
   ========================================================= */

(function () {
    "use strict";

    const CONFIG = {
    csvUrl: window.GK_SHEETS?.opportunities || ""
};
    const featuredContainer = document.getElementById("oppFeatured");
    const latestContainer = document.getElementById("oppLatest");
    const closingContainer = document.getElementById("oppClosing");

    const totalElement = document.getElementById("oppTotal");
    const categoriesElement = document.getElementById("oppCategories");
    const countriesElement = document.getElementById("oppCountries");

    const searchForm = document.getElementById("oppSearch");
    const searchInput = document.getElementById("oppQuery");
    const filtersContainer = document.getElementById("oppFilters");

    let allOpportunities = [];
    let activeCategory = "All";
    let searchTerm = "";

    const CATEGORY_MAP = {
        scholarship: "Scholarships",
        scholarships: "Scholarships",
        internship: "Internships",
        internships: "Internships",
        job: "Jobs & Careers",
        jobs: "Jobs & Careers",
        career: "Jobs & Careers",
        "jobs & careers": "Jobs & Careers",
        research: "Research",
        competition: "Competitions",
        competitions: "Competitions",
        conference: "Conferences & Events",
        conferences: "Conferences & Events",
        event: "Conferences & Events",
        events: "Conferences & Events",
        "conferences & events": "Conferences & Events",
        fellowship: "Fellowships",
        fellowships: "Fellowships",
        grant: "Grants",
        grants: "Grants",
        training: "Training",
        "training programme": "Training",
        "training program": "Training"
    };

    /* ---------------------------------------------------------
       Security helpers
       --------------------------------------------------------- */

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, function (char) {
            return {
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            }[char];
        });
    }

    function safeURL(value) {
        try {
            const url = new URL(String(value || "").trim());

            if (
                url.protocol === "https:" ||
                url.protocol === "http:" ||
                url.protocol === "mailto:"
            ) {
                return escapeHTML(url.href);
            }
        } catch (error) {
            return "";
        }

        return "";
    }

    /* ---------------------------------------------------------
       CSV parser
       Supports quoted fields, commas, escaped quotes
       and multiline descriptions.
       --------------------------------------------------------- */

    function parseCSV(text) {
        const rows = [];
        let row = [];
        let field = "";
        let insideQuotes = false;

        text = text.replace(/^\uFEFF/, "");

        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            const next = text[i + 1];

            if (insideQuotes) {
                if (char === '"' && next === '"') {
                    field += '"';
                    i++;
                } else if (char === '"') {
                    insideQuotes = false;
                } else {
                    field += char;
                }
            } else if (char === '"') {
                insideQuotes = true;
            } else if (char === ",") {
                row.push(field);
                field = "";
            } else if (char === "\n") {
                row.push(field);
                rows.push(row);
                row = [];
                field = "";
            } else if (char !== "\r") {
                field += char;
            }
        }

        row.push(field);

        if (row.some(value => value.trim() !== "")) {
            rows.push(row);
        }

        if (rows.length < 2) {
            return [];
        }

        const headers = rows[0].map(header => header.trim());

        return rows.slice(1).map(values => {
            const record = {};

            headers.forEach((header, index) => {
                record[header] = String(values[index] ?? "").trim();
            });

            return record;
        });
    }

    /* ---------------------------------------------------------
       Data normalization
       --------------------------------------------------------- */

    function normalizeCategory(value) {
        const category = String(value || "").trim();
        const key = category.toLowerCase();

        return CATEGORY_MAP[key] || (
            category
                ? category.charAt(0).toUpperCase() + category.slice(1)
                : "Other"
        );
    }

    function normalizeOpportunity(record) {
        return {
            title: record["Title"] || "Untitled opportunity",
            organisation: record["Organisation"] || "Organisation not specified",
            category: normalizeCategory(record["Category"]),
            country: record["Country"] || "",
            location: record["Location"] || "",
            description: record["Description"] || "",
            eligibility: record["Eligibility"] || "",
            funding: record["Funding details"] || "",
            requirements: record["Requirements"] || "",
            documents: record["Required documents"] || "",
            deadline: record["Application deadline"] || "",
            application_url: record["Official application URL"] || "",
            source_url: record["Original source URL"] || "",
            date_discovered: record["Date discovered"] || "",
            link_check: record["Link check"] || "",
            evidence_url: record["Evidence URL"] || "",
            evidence_excerpt: record["Evidence excerpt"] || "",
            missing_fields: record["Missing fields"] || "",
            status: record["Status"] || "",
            change_note: record["Change note"] || "",
            last_verified: record["Last verified"] || ""
        };
    }

    function isPublished(opportunity) {
        return opportunity.status.trim().toLowerCase() === "published";
    }

    function getTodayISO() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");

        return `${year}-${month}-${day}`;
    }

    function isExpired(opportunity) {
        if (!opportunity.deadline) return false;

        // Sheet deadlines use YYYY-MM-DD.
        // Comparing date strings avoids UTC timezone shifts.
        const deadline = opportunity.deadline.trim();

        if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
            return false;
        }

        return deadline < getTodayISO();
    }

    function getDateValue(value) {
        if (!value) return 0;

        const timestamp = new Date(value).getTime();

        return Number.isNaN(timestamp) ? 0 : timestamp;
    }

    /* ---------------------------------------------------------
       Formatting helpers
       --------------------------------------------------------- */

    function formatDate(value) {
        if (!value) return "Not specified";

        const date = new Date(value + "T00:00:00");

        if (Number.isNaN(date.getTime())) {
            return "Not specified";
        }

        return date.toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric"
        });
    }

    function getDeadlineLabel(deadline) {
        if (!deadline) return "Deadline not specified";

        return "Deadline: " + formatDate(deadline);
    }

    function getLocation(opportunity) {
        return [
            opportunity.location,
            opportunity.country
        ].filter(Boolean).join(", ") || "Location not specified";
    }

    function getDescription(opportunity) {
        const description = String(opportunity.description || "").trim();

        if (!description) {
            return "Visit the official opportunity page for further information.";
        }

        if (description.length > 180) {
            return description.substring(0, 177).trim() + "...";
        }

        return description;
    }

    /* ---------------------------------------------------------
       Opportunity cards
       --------------------------------------------------------- */

    function createCard(opportunity) {
        const category = escapeHTML(opportunity.category);
        const title = escapeHTML(opportunity.title);
        const organisation = escapeHTML(opportunity.organisation);
        const location = escapeHTML(getLocation(opportunity));
        const description = escapeHTML(getDescription(opportunity));
        const deadline = escapeHTML(getDeadlineLabel(opportunity.deadline));

        const applicationURL = safeURL(opportunity.application_url);

        const applicationLink = applicationURL
            ? `<a class="opp-link" href="${applicationURL}" target="_blank" rel="noopener noreferrer">View official opportunity →</a>`
            : '<span class="opp-link">Application link unavailable</span>';

        return `
            <article class="opp-card">
                <div class="opp-card-top">
                    <span class="opp-category">${category}</span>
                </div>

                <h3>${title}</h3>

                <div class="opp-org">${organisation}</div>

                <p class="opp-description">${description}</p>

                <div class="opp-meta">
                    <span>📍 ${location}</span>
                    <span>📅 ${deadline}</span>
                </div>

                ${applicationLink}
            </article>
        `;
    }

    /* ---------------------------------------------------------
       Empty and error states
       --------------------------------------------------------- */

    function showEmpty(container, title, message) {
        container.innerHTML = `
            <div class="opp-empty">
                <h3>${escapeHTML(title)}</h3>
                <p>${escapeHTML(message)}</p>
            </div>
        `;
    }

    function showError(message) {
        showEmpty(
            featuredContainer,
            "Opportunities temporarily unavailable",
            message
        );

        showEmpty(
            latestContainer,
            "Unable to load opportunities",
            "Please refresh the page and try again."
        );

        showEmpty(
            closingContainer,
            "Unable to load deadlines",
            "Please try again later."
        );

        totalElement.textContent = "—";
        categoriesElement.textContent = "—";
        countriesElement.textContent = "—";
    }

    /* ---------------------------------------------------------
       Statistics
       --------------------------------------------------------- */

    function updateStatistics(opportunities) {
        const categories = new Set(
            opportunities.map(item => item.category).filter(Boolean)
        );

        const countries = new Set(
            opportunities.map(item => item.country).filter(Boolean)
        );

        totalElement.textContent = opportunities.length;
        categoriesElement.textContent = categories.size;
        countriesElement.textContent = countries.size;
    }

    /* ---------------------------------------------------------
       Search and filtering
       --------------------------------------------------------- */

    function getFilteredOpportunities() {
        return allOpportunities.filter(function (item) {
            const categoryMatch =
                activeCategory === "All" ||
                item.category === activeCategory;

            const searchableText = [
                item.title,
                item.organisation,
                item.category,
                item.location,
                item.country,
                item.description,
                item.eligibility,
                item.requirements
            ].join(" ").toLowerCase();

            const searchMatch =
                !searchTerm ||
                searchableText.includes(searchTerm);

            return categoryMatch && searchMatch;
        });
    }

    /* ---------------------------------------------------------
       Render sections
       --------------------------------------------------------- */

    function renderOpportunities() {
        const filtered = getFilteredOpportunities();

        // Highlight opportunities with the nearest deadlines.
        const featured = filtered
            .filter(item => item.deadline && !isExpired(item))
            .sort((a, b) => a.deadline.localeCompare(b.deadline))
            .slice(0, 3);

        // Latest opportunities, sorted by discovery date.
        const latest = [...filtered]
            .sort((a, b) =>
                getDateValue(b.date_discovered) -
                getDateValue(a.date_discovered)
            )
            .slice(0, 6);

        // Opportunities closing within the next 30 days.
        const today = getTodayISO();
        const limitDate = new Date();
        limitDate.setDate(limitDate.getDate() + 30);

        const year = limitDate.getFullYear();
        const month = String(limitDate.getMonth() + 1).padStart(2, "0");
        const day = String(limitDate.getDate()).padStart(2, "0");
        const thirtyDaysLater = `${year}-${month}-${day}`;

        const closing = filtered
            .filter(item =>
                item.deadline &&
                item.deadline >= today &&
                item.deadline <= thirtyDaysLater
            )
            .sort((a, b) => a.deadline.localeCompare(b.deadline))
            .slice(0, 3);

        if (featured.length) {
            featuredContainer.innerHTML = featured.map(createCard).join("");
        } else {
            showEmpty(
                featuredContainer,
                "No upcoming opportunities to highlight",
                "Check the latest published opportunities below."
            );
        }

        if (latest.length) {
            latestContainer.innerHTML = latest.map(createCard).join("");
        } else {
            showEmpty(
                latestContainer,
                "No matching opportunities found",
                "Try another search term or category."
            );
        }

        if (closing.length) {
            closingContainer.innerHTML = closing.map(createCard).join("");
        } else {
            showEmpty(
                closingContainer,
                "No upcoming deadlines",
                "There are currently no published opportunities closing within the next 30 days."
            );
        }
    }

    /* ---------------------------------------------------------
       Search functionality
       --------------------------------------------------------- */

    searchForm.addEventListener("submit", function (event) {
        event.preventDefault();
        searchTerm = searchInput.value.trim().toLowerCase();
        renderOpportunities();
    });

    searchInput.addEventListener("input", function () {
        searchTerm = searchInput.value.trim().toLowerCase();
        renderOpportunities();
    });

    /* ---------------------------------------------------------
       Category filters
       --------------------------------------------------------- */

    filtersContainer.addEventListener("click", function (event) {
        const button = event.target.closest("[data-category]");

        if (!button) return;

        activeCategory = button.dataset.category;

        filtersContainer.querySelectorAll(".opp-filter").forEach(function (filter) {
            filter.classList.toggle("active", filter === button);
        });

        renderOpportunities();
    });

    /* ---------------------------------------------------------
       Load opportunities from Google Sheets
       --------------------------------------------------------- */

    async function loadOpportunities() {
        if (!CONFIG.csvUrl) {
            showError("The Google Sheets CSV URL is missing from the configuration.");
            return;
        }

        try {
            const response = await fetch(
                CONFIG.csvUrl + "&_=" + Date.now(),
                {
                    method: "GET",
                    cache: "no-store"
                }
            );

            if (!response.ok) {
                throw new Error("Google Sheets returned HTTP " + response.status);
            }

            const csvText = await response.text();
            const records = parseCSV(csvText);

            if (!records.length) {
                throw new Error("The published Google Sheet contains no readable records.");
            }

            allOpportunities = records
                .map(normalizeOpportunity)
                .filter(isPublished)
                .filter(opportunity => !isExpired(opportunity));

            updateStatistics(allOpportunities);
            renderOpportunities();

        } catch (error) {
            console.error("GeoKloud Opportunities error:", error);

            showError(
                "We could not retrieve opportunities from Google Sheets. Please refresh the page shortly."
            );
        }
    }

    /* ---------------------------------------------------------
       Initialise
       --------------------------------------------------------- */

    loadOpportunities();

})();
