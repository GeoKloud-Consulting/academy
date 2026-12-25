
/* =========================================================
   GeoKloud Academy - Opportunities Admin Dashboard
   Supabase authentication, CRUD and publishing
   ========================================================= */

(function () {
    "use strict";

    const CONFIG = window.GK_SUPABASE || {};

    const $ = id => document.getElementById(id);

    let db = null;
    let opportunities = [];
    let currentUser = null;
    let loading = false;

    const loginSection = $("loginSection");
    const dashboardSection = $("dashboardSection");
    const loginForm = $("adminLoginForm");
    const loginButton = $("adminLoginButton");
    const loginMessage = $("adminMessage");
    const opportunityForm = $("opportunityForm");
    const opportunityList = $("opportunityList");
    const formMessage = $("formMessage");
    const listMessage = $("listMessage");

    const fields = {
        title: "oppTitle",
        organisation: "oppOrganisation",
        category: "oppCategory",
        location: "oppLocation",
        country: "oppCountry",
        description: "oppDescription",
        eligibility: "oppEligibility",
        funding_details: "oppFunding",
        requirements: "oppRequirements",
        required_documents: "oppDocuments",
        deadline: "oppDeadline",
        status: "oppStatus",
        application_url: "oppApplication",
        source_url: "oppSource",
        verification_notes: "oppVerification"
    };

    function showMessage(element, message, type) {
        element.textContent = message;
        element.className = "admin-message " + type;
    }

    function clearMessage(element) {
        element.textContent = "";
        element.className = "admin-message";
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]);
    }

    function validURL(value) {
        try {
            const url = new URL(value);
            return url.protocol === "https:" || url.protocol === "http:";
        } catch {
            return false;
        }
    }

    function slugify(value) {
        return String(value)
            .toLowerCase()
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
            .slice(0, 160);
    }

    function setBusy(busy, button, busyText, normalText) {
        button.disabled = busy;
        button.textContent = busy ? busyText : normalText;
    }

    function showLogin() {
        loginSection.classList.remove("admin-hidden");
        dashboardSection.classList.add("admin-hidden");
    }

    function showDashboard() {
        loginSection.classList.add("admin-hidden");
        dashboardSection.classList.remove("admin-hidden");

        $("adminUserEmail").textContent =
            currentUser?.email || "Authorised administrator";
    }

    /* ---------------------------------------------------------
       Authentication and administrator verification
       --------------------------------------------------------- */

    async function verifyAdministrator() {
        const { data, error } = await db.rpc("is_opportunities_admin");

        if (error) throw error;

        return data === true;
    }

    async function signOutUnauthorized() {
        await db.auth.signOut();
        currentUser = null;
        showLogin();

        showMessage(
            loginMessage,
            "This account is not authorised to manage opportunities.",
            "error"
        );
    }

    async function checkSession() {
        const { data, error } = await db.auth.getSession();

        if (error) throw error;

        if (!data.session) {
            showLogin();
            return;
        }

        currentUser = data.session.user;

        const isAdmin = await verifyAdministrator();

        if (!isAdmin) {
            await signOutUnauthorized();
            return;
        }

        showDashboard();
        await loadOpportunities();
    }

    loginForm.addEventListener("submit", async event => {
        event.preventDefault();

        clearMessage(loginMessage);
        setBusy(true, loginButton, "Signing in...", "Sign In");

        try {
            const { data, error } = await db.auth.signInWithPassword({
                email: $("adminEmail").value.trim(),
                password: $("adminPassword").value
            });

            if (error) throw error;

            currentUser = data.user;

            const isAdmin = await verifyAdministrator();

            if (!isAdmin) {
                await signOutUnauthorized();
                return;
            }

            $("adminPassword").value = "";
            showDashboard();

            showMessage(
                loginMessage,
                "Sign-in successful.",
                "success"
            );

            await loadOpportunities();

        } catch (error) {
            console.error("Login error:", error);

            showMessage(
                loginMessage,
                "Sign-in failed. Check your credentials and try again.",
                "error"
            );

        } finally {
            setBusy(false, loginButton, "Signing in...", "Sign In");
        }
    });

    $("adminSignOut").addEventListener("click", async () => {
        const { error } = await db.auth.signOut();

        if (error) {
            showMessage(listMessage, error.message, "error");
            return;
        }

        currentUser = null;
        opportunities = [];
        showLogin();
    });

    /* ---------------------------------------------------------
       Load opportunities
       --------------------------------------------------------- */

    async function loadOpportunities() {
        opportunityList.innerHTML =
            '<div class="admin-empty">Loading opportunities...</div>';

        const { data, error } = await db
            .from("opportunities")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(500);

        if (error) {
            console.error("Loading error:", error);

            opportunityList.innerHTML =
                '<div class="admin-empty">Could not load opportunities.</div>';

            showMessage(listMessage, error.message, "error");
            return;
        }

        opportunities = data || [];

        updateStatistics();
        renderList();
    }

    /* ---------------------------------------------------------
       Dashboard statistics
       --------------------------------------------------------- */

    function updateStatistics() {
        $("statTotal").textContent = opportunities.length;

        $("statPending").textContent =
            opportunities.filter(item => item.status === "pending").length;

        $("statPublished").textContent =
            opportunities.filter(item => item.status === "published").length;

        $("statArchived").textContent =
            opportunities.filter(item => item.status === "archived").length;
    }

    /* ---------------------------------------------------------
       Render listing management panel
       --------------------------------------------------------- */

    function renderList() {
        const query = $("adminSearch").value.trim().toLowerCase();
        const status = $("adminStatusFilter").value;

        const filtered = opportunities.filter(item => {
            const matchesStatus =
                status === "all" || item.status === status;

            const searchable = [
                item.title,
                item.organisation,
                item.category,
                item.country,
                item.location
            ].join(" ").toLowerCase();

            return matchesStatus && searchable.includes(query);
        });

        if (!filtered.length) {
            opportunityList.innerHTML =
                '<div class="admin-empty">No matching opportunities found.</div>';
            return;
        }

        opportunityList.innerHTML = filtered.map(item => `
            <article class="admin-item">
                <h3>${escapeHTML(item.title)}</h3>

                <p>${escapeHTML(item.organisation)} · ${escapeHTML(item.category)}</p>

                <p>Status: <strong>${escapeHTML(item.status)}</strong></p>

                <p>Verified: ${item.is_verified ? "Yes" : "No"}</p>

                <p>Featured: ${item.is_featured ? "Yes" : "No"}</p>

                <div class="admin-item-actions">
                    <button class="edit" data-action="edit" data-id="${escapeHTML(item.id)}">
                        Edit
                    </button>

                    ${item.status === "pending" ? `
                        <button class="approve" data-action="approve" data-id="${escapeHTML(item.id)}">
                            Approve
                        </button>
                    ` : ""}

                    ${item.status === "approved" ? `
                        <button class="publish" data-action="publish" data-id="${escapeHTML(item.id)}">
                            Publish
                        </button>
                    ` : ""}

                    ${item.status !== "published" && item.status !== "rejected" &&
                      item.status !== "archived" && item.status !== "expired" ? `
                        <button class="reject" data-action="reject" data-id="${escapeHTML(item.id)}">
                            Reject
                        </button>
                    ` : ""}

                    ${item.status === "published" ? `
                        <button class="edit" data-action="archive" data-id="${escapeHTML(item.id)}">
                            Archive
                        </button>
                    ` : ""}

                    ${item.status === "archived" || item.status === "rejected" ? `
                        <button class="approve" data-action="restore" data-id="${escapeHTML(item.id)}">
                            Restore to Pending
                        </button>
                    ` : ""}
                </div>
            </article>
        `).join("");
    }

    $("adminSearch").addEventListener("input", renderList);
    $("adminStatusFilter").addEventListener("change", renderList);

    /* ---------------------------------------------------------
       Form helpers
       --------------------------------------------------------- */

    function setFormValue(field, value) {
        $(fields[field]).value = value ?? "";
    }

    function resetForm() {
        opportunityForm.reset();
        $("opportunityId").value = "";
        $("formHeading").textContent = "Add Opportunity";
        $("saveOpportunity").textContent = "Save Opportunity";
        $("cancelEdit").classList.add("admin-hidden");
        clearMessage(formMessage);
    }

    function fillForm(item) {
        $("opportunityId").value = item.id;

        Object.keys(fields).forEach(field => {
            let value = item[field];

            if (field === "deadline" && value) {
                const date = new Date(value);
                value = new Date(
                    date.getTime() - date.getTimezoneOffset() * 60000
                ).toISOString().slice(0, 16);
            }

            setFormValue(field, value);
        });

        $("oppVerified").checked = Boolean(item.is_verified);
        $("oppFeatured").checked = Boolean(item.is_featured);

        $("formHeading").textContent = "Edit Opportunity";
        $("saveOpportunity").textContent = "Update Opportunity";
        $("cancelEdit").classList.remove("admin-hidden");

        clearMessage(formMessage);

        $("oppTitle").focus();
    }

    function getFormData() {
        const result = {};

        Object.keys(fields).forEach(field => {
            const value = $(fields[field]).value.trim();

            result[field] = value || null;
        });

        result.is_verified = $("oppVerified").checked;
        result.is_featured = $("oppFeatured").checked;

        result.deadline = result.deadline
            ? new Date(result.deadline).toISOString()
            : null;

        return result;
    }

    function validateOpportunity(data) {
        if (!data.title || !data.organisation || !data.category) {
            throw new Error("Complete the title, organisation and category fields.");
        }

        if (!data.application_url || !validURL(data.application_url)) {
            throw new Error("Enter a valid official application URL.");
        }

        if (data.source_url && !validURL(data.source_url)) {
            throw new Error("Enter a valid source URL.");
        }

        if (data.status === "published" && !data.is_verified) {
            throw new Error("Verify the opportunity before publishing it.");
        }

        if (
            data.deadline &&
            new Date(data.deadline).getTime() < Date.now() &&
            data.status === "published"
        ) {
            throw new Error("This deadline has passed. Review the deadline before publishing.");
        }
    }

    /* ---------------------------------------------------------
       Create and update opportunities
       --------------------------------------------------------- */

    opportunityForm.addEventListener("submit", async event => {
        event.preventDefault();

        clearMessage(formMessage);

        const button = $("saveOpportunity");
        setBusy(true, button, "Saving...", "Save Opportunity");

        try {
            const data = getFormData();

            validateOpportunity(data);

            const id = $("opportunityId").value;

            if (id) {
                const existing = opportunities.find(item => item.id === id);

                const updateData = {
                    ...data,
                    updated_at: new Date().toISOString()
                };

                if (
                    data.status === "published" &&
                    existing.status !== "published"
                ) {
                    updateData.published_at = new Date().toISOString();
                }

                const { error } = await db
                    .from("opportunities")
                    .update(updateData)
                    .eq("id", id);

                if (error) throw error;

                showMessage(
                    formMessage,
                    "Opportunity updated successfully.",
                    "success"
                );

            } else {
                const slugBase = slugify(data.title) || "opportunity";

                const insertData = {
                    ...data,
                    slug: slugBase + "-" + Date.now(),
                    published_at: data.status === "published"
                        ? new Date().toISOString()
                        : null
                };

                const { error } = await db
                    .from("opportunities")
                    .insert(insertData);

                if (error) throw error;

                showMessage(
                    formMessage,
                    "Opportunity created successfully.",
                    "success"
                );
            }

            resetForm();
            await loadOpportunities();

        } catch (error) {
            console.error("Save error:", error);

            showMessage(
                formMessage,
                error.message || "Could not save the opportunity.",
                "error"
            );

        } finally {
            setBusy(false, button, "Saving...", "Save Opportunity");
        }
    });

    $("cancelEdit").addEventListener("click", resetForm);

    /* ---------------------------------------------------------
       Listing actions
       --------------------------------------------------------- */

    async function updateStatus(item, status) {
        const updates = {
            status,
            updated_at: new Date().toISOString()
        };

        if (status === "published") {
            if (!item.is_verified) {
                throw new Error("Verify this opportunity before publishing.");
            }

            if (!item.application_url || !validURL(item.application_url)) {
                throw new Error("A valid application URL is required.");
            }

            if (
                item.deadline &&
                new Date(item.deadline).getTime() < Date.now()
            ) {
                throw new Error("This opportunity has passed its deadline.");
            }

            updates.published_at = item.published_at ||
                new Date().toISOString();
        }

        const { error } = await db
            .from("opportunities")
            .update(updates)
            .eq("id", item.id);

        if (error) throw error;
    }

    opportunityList.addEventListener("click", async event => {
        const button = event.target.closest("[data-action]");

        if (!button) return;

        const id = button.dataset.id;
        const action = button.dataset.action;

        const item = opportunities.find(record => record.id === id);

        if (!item) return;

        try {
            button.disabled = true;
            clearMessage(listMessage);

            if (action === "edit") {
                fillForm(item);
                return;
            }

            const actions = {
                approve: {
                    status: "approved",
                    confirm: "Approve this opportunity?"
                },
                publish: {
                    status: "published",
                    confirm: "Publish this verified opportunity?"
                },
                reject: {
                    status: "rejected",
                    confirm: "Reject this opportunity?"
                },
                archive: {
                    status: "archived",
                    confirm: "Archive this published opportunity?"
                },
                restore: {
                    status: "pending",
                    confirm: "Restore this opportunity to pending review?"
                }
            };

            const selected = actions[action];

            if (!selected) return;

            if (!window.confirm(selected.confirm)) return;

            await updateStatus(item, selected.status);

            showMessage(
                listMessage,
                "Opportunity status updated successfully.",
                "success"
            );

            await loadOpportunities();

        } catch (error) {
            console.error("Action error:", error);

            showMessage(
                listMessage,
                error.message || "Could not update this opportunity.",
                "error"
            );

        } finally {
            button.disabled = false;
        }
    });

    /* ---------------------------------------------------------
       Initialise
       --------------------------------------------------------- */

    async function initialise() {
        if (
            !CONFIG.url ||
            !CONFIG.publishableKey ||
            !window.supabase
        ) {
            showMessage(
                loginMessage,
                "Supabase configuration is missing.",
                "error"
            );

            loginButton.disabled = true;
            return;
        }

        db = window.supabase.createClient(
            CONFIG.url,
            CONFIG.publishableKey
        );

        db.auth.onAuthStateChange((event, session) => {
            if (event === "SIGNED_OUT") {
                currentUser = null;
                showLogin();
            }
        });

        try {
            await checkSession();
        } catch (error) {
            console.error("Initialisation error:", error);

            showMessage(
                loginMessage,
                "Unable to verify your administrator session. Please sign in again.",
                "error"
            );

            showLogin();
        }
    }

    initialise();

})();
