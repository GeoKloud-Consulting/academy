
(() => {
  "use strict";

let db;
let programmes = [];
let cohorts = [];
let users = [];
let eventsBound = false;
let selectedDeleteUserId = null;
let currentAdminId = null;
let mentorGroups = [];
let userAssignments = {};
let assignmentEditing = new Map();
let assignmentSaving = new Set();
let preferredAssignmentCohorts = new Map();
let assignmentsLoaded = false;

  const $ = id => document.getElementById(id);

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function message(text, error = false) {
    const element = $("management-message");
    element.textContent = text;
    element.classList.toggle("error", error);
  }

  function setBusy(button, busy, normalText) {
    button.disabled = busy;
    button.textContent = busy ? "Saving..." : normalText;
  }

  async function loadData() {
    message("Loading management records...");

    const [programmeResult, cohortResult] = await Promise.all([
      db.from("programmes")
        .select("*")
        .order("created_at", { ascending: false }),

      db.from("cohorts")
        .select("*")
        .order("created_at", { ascending: false })
    ]);

    if (programmeResult.error) {
      message("Could not load programmes: " + programmeResult.error.message, true);
      return;
    }

    if (cohortResult.error) {
      message("Could not load cohorts: " + cohortResult.error.message, true);
      return;
    }

    programmes = programmeResult.data || [];
    cohorts = cohortResult.data || [];

    renderProgrammes();
    renderCohorts();
    updateStatistics();
    message("Management records loaded.");
  }

  function updateStatistics() {
    $("programme-count").textContent = programmes.length;
    $("cohort-count").textContent = cohorts.length;
  }

  function renderProgrammes() {
    const container = $("programme-list");

    if (!programmes.length) {
      container.innerHTML = '<p class="muted">No programmes have been created yet.</p>';
    } else {
      container.innerHTML = `
        <table class="management-table">
          <thead>
            <tr>
              <th>Programme</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${programmes.map(p => `
              <tr>
                <td>
                  <strong>${escapeHTML(p.name)}</strong>
                </td>
                <td>${escapeHTML(p.status)}</td>
                <td class="action-cell">
                  <button type="button" class="button-secondary"
                    data-edit-programme="${escapeHTML(p.id)}">Edit</button>
                  ${p.status !== "archived" ? `
                    <button type="button" class="button-secondary"
                      data-archive-programme="${escapeHTML(p.id)}">Archive</button>
                  ` : ""}
                  <button type="button" class="button-danger" data-delete-programme="${escapeHTML(p.id)}">Delete</button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>`;
    }

    const select = $("cohort-programme");
    const selected = select.value;

    select.innerHTML = '<option value="">Select a programme</option>' +
      programmes
        .filter(p => p.status !== "archived")
        .map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`)
        .join("");

    if (programmes.some(p => p.id === selected && p.status !== "archived")) {
      select.value = selected;
    }
  }

  function renderCohorts() {
    const container = $("cohort-list");

    if (!cohorts.length) {
      container.innerHTML = '<p class="muted">No cohorts have been created yet.</p>';
      return;
    }

    container.innerHTML = `
      <table class="management-table">
        <thead>
          <tr>
            <th>Cohort</th>
            <th>Programme</th>
            <th>Dates</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${cohorts.map(c => {
            const programme = programmes.find(p => p.id === c.programme_id);
            return `
              <tr>
                <td>
                  <strong>${escapeHTML(c.name)}</strong>
                  <small>${escapeHTML(c.description || "")}</small>
                </td>
                <td>${escapeHTML(programme?.name || "Unknown programme")}</td>
                <td>${escapeHTML(c.start_date || "—")} to ${escapeHTML(c.end_date || "—")}</td>
                <td>${escapeHTML(c.status)}</td>
                <td class="action-cell">
                  <button type="button" class="button-secondary"
                    data-edit-cohort="${escapeHTML(c.id)}">Edit</button>
                  ${c.status !== "archived" ? `
                    <button type="button" class="button-secondary"
                      data-archive-cohort="${escapeHTML(c.id)}">Archive</button>
                  ` : ""}
                  <button type="button" class="button-danger" data-delete-cohort="${escapeHTML(c.id)}">Delete</button>
                </td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>`;
  }

  function resetProgrammeForm() {
    $("programme-form").reset();
    $("programme-id").value = "";
    $("programme-submit").textContent = "Create programme";
    $("programme-cancel").classList.add("hidden");
  }

  function resetCohortForm() {
    $("cohort-form").reset();
    $("cohort-id").value = "";
    $("cohort-submit").textContent = "Create cohort";
    $("cohort-cancel").classList.add("hidden");
  }

  async function saveProgramme(event) {
    event.preventDefault();

    const id = $("programme-id").value;
    const payload = {
      name: $("programme-name").value.trim(),
      status: $("programme-status").value
    };

    if (!payload.name) return;

    const button = $("programme-submit");
    setBusy(button, true, id ? "Save changes" : "Create programme");

    try {
      const result = id
       ? await db.from("programmes")
    .update(payload)
    .eq("id", id)
    .select("id")
    .maybeSingle()
        : await db.from("programmes").insert(payload);

      if (result.error) throw result.error;
      if (id && !result.data) {
  throw new Error("No programme record was updated. Check its ID and permissions.");
}

      resetProgrammeForm();
      await loadData();
      message(id ? "Programme updated." : "Programme created.");
    } catch (error) {
      message("Programme could not be saved: " + error.message, true);
    } finally {
      setBusy(button, false, id ? "Save changes" : "Create programme");
    }
  }

async function saveCohort(event) {
  event.preventDefault();

  const id = $("cohort-id").value;
  const start = $("cohort-start").value;
  const end = $("cohort-end").value;

  if (start && end && end < start) {
    message("The cohort end date cannot be earlier than its start date.", true);
    return;
  }

  const payload = {
    programme_id: $("cohort-programme").value,
    name: $("cohort-name").value.trim(),
    description: $("cohort-description").value.trim() || null,
    start_date: start || null,
    end_date: end || null,
    status: $("cohort-status").value
  };

  if (!payload.programme_id || !payload.name) return;

  const button = $("cohort-submit");
  setBusy(button, true, id ? "Save changes" : "Create cohort");

  try {
    const result = id
      ? await db.from("cohorts")
          .update(payload)
          .eq("id", id)
          .select("id")
          .maybeSingle()
      : await db.from("cohorts").insert(payload);

    if (result.error) throw result.error;

    if (id && !result.data) {
      throw new Error("No cohort record was updated. Check its ID and permissions.");
    }

    resetCohortForm();
    await loadData();
    message(id ? "Cohort updated." : "Cohort created.");

  } catch (error) {
    message("Cohort could not be saved: " + error.message, true);
  } finally {
    setBusy(button, false, id ? "Save changes" : "Create cohort");
  }
}

 async function archiveRecord(table, id, label) {
  if (!confirm(`Archive this ${label}? Existing records will be preserved.`)) {
    return;
  }

  try {
    const { data, error } = await db
      .from(table)
      .update({ status: "archived" })
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error("No record was updated. Check its ID and permissions.");
    }

    await loadData();
    message(`${label.charAt(0).toUpperCase() + label.slice(1)} archived.`);

  } catch (error) {
    message(`Could not archive ${label}: ${error.message}`, true);
  }
}
  async function deleteManagedRecord(table, id, label) {
    const record = (table === "programmes" ? programmes : cohorts).find(item => item.id === id);
    if (!record) return;
    try {
      const dependencies = [];
      if (table === "programmes") {
        const r = await db.from("cohorts").select("id", { count: "exact", head: true }).eq("programme_id", id);
        if (r.error) throw r.error;
        if (r.count) dependencies.push(`${r.count} cohort(s)`);
      } else {
        const checks = await Promise.all([
          ["mentee enrolments", db.from("memberships").select("id", { count: "exact", head: true }).eq("cohort_id", id)],
          ["mentor assignments", db.from("mentor_assignments").select("id", { count: "exact", head: true }).eq("cohort_id", id)],
          ["mentor groups", db.from("mentor_groups").select("id", { count: "exact", head: true }).eq("cohort_id", id)],
          ["lessons", db.from("lessons").select("id", { count: "exact", head: true }).eq("cohort_id", id)],
          ["learning resources", db.from("learning_resources").select("id", { count: "exact", head: true }).eq("cohort_id", id)],
          ["live sessions", db.from("live_sessions").select("id", { count: "exact", head: true }).eq("cohort_id", id)],
        ]);
        for (const [name, result] of checks) { if (result.error) throw result.error; if (result.count) dependencies.push(`${result.count} ${name}`); }
      }
      if (dependencies.length) { message(`Cannot delete this ${label}: it still has ${dependencies.join(", ")}. Reassign or remove those records first.`, true); return; }
      if (!confirm(`Permanently delete "${record.name}"? This cannot be undone.`)) return;
      const result = await db.from(table).delete().eq("id", id).select("id").maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("No record was deleted. Check administrator permissions.");
      await loadData(); message(`${label.charAt(0).toUpperCase() + label.slice(1)} deleted.`);
    } catch (error) { message(`Could not delete ${label}: ${error.message}`, true); }
  }
  function editProgramme(id) {
    const p = programmes.find(item => item.id === id);
    if (!p) return;

    $("programme-id").value = p.id;
    $("programme-name").value = p.name;
    $("programme-status").value = p.status;
    $("programme-submit").textContent = "Save changes";
    $("programme-cancel").classList.remove("hidden");
    $("programme-form").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function editCohort(id) {
    const c = cohorts.find(item => item.id === id);
    if (!c) return;

    $("cohort-id").value = c.id;
    $("cohort-name").value = c.name;
    $("cohort-programme").value = c.programme_id;
    $("cohort-description").value = c.description || "";
    $("cohort-start").value = c.start_date || "";
    $("cohort-end").value = c.end_date || "";
    $("cohort-status").value = c.status;
    $("cohort-submit").textContent = "Save changes";
    $("cohort-cancel").classList.remove("hidden");
    $("cohort-form").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function showAdminView(viewName) {
    const allowed = ["dashboard", "programmes", "cohorts", "learning", "performance", "users", "groups"];
    if (!allowed.includes(viewName)) return;

    document.querySelectorAll("#admin-panel .admin-view").forEach(view => {
      view.classList.toggle("hidden", view.id !== `admin-view-${viewName}`);
    });

    document.querySelectorAll("#admin-panel [data-admin-view], #admin-menu-links [data-admin-view]").forEach(button => {
      const active = button.dataset.adminView === viewName;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }


  function userMessage(text, error = false) {
    const element = $("user-management-message");
    if (!element) return;
    element.textContent = text;
    element.classList.toggle("error", error);
  }

  async function portalOperation(operation, payload = {}) {
    const { data, error } = await db.functions.invoke("manage-portal-users", {
      body: { operation, ...payload }
    });

    if (error) {
      let detail = error.message || "The server operation failed.";
      try {
        const response = await error.context?.json();
        if (response?.error) {
          detail = response.error;
          if (response.details) detail += " Details: " + response.details;
          if (response.code) detail += " (Code: " + response.code + ")";
        }
      } catch (_) {}
      throw new Error(detail);
    }

    if (data?.error) {
      let detail = data.error;
      if (data.details) detail += " Details: " + data.details;
      if (data.code) detail += " (Code: " + data.code + ")";
      throw new Error(detail);
    }
    return data;
  }

  async function loadUsers() {
    userMessage("Loading user accounts...");

    try {
      const [authResult, result] = await Promise.all([db.auth.getUser(), portalOperation("list_users")]);
      if (authResult.error || !authResult.data.user) throw authResult.error || new Error("Administrator session could not be verified.");
      currentAdminId = authResult.data.user.id;
      users = result.users || [];
      assignmentsLoaded = false;
      await populateAssignmentOptions();
      await loadUserAssignments();
      renderUsers();

      userMessage(`${users.length} account(s) loaded.`);
    } catch (error) {
      assignmentsLoaded = false;
      renderUsers();
      userMessage("Could not load accounts: " + error.message, true);
    }
  }

  function renderUsers() {
    const container = $("user-list");
    const search = $("user-search").value.trim().toLowerCase();
    const role = $("user-role-filter").value;
    const status = $("user-status-filter").value;
    const filtered = users.filter(user => {
      const matchesSearch = !search || String(user.full_name || "").toLowerCase().includes(search) || String(user.email || "").toLowerCase().includes(search);
      return matchesSearch && (!role || user.role === role) && (!status || user.account_status === status);
    });
    if (!filtered.length) { container.innerHTML = '<p class="muted">No matching accounts found.</p>'; return; }
    container.innerHTML = `
      <table class="management-table">
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Assigned cohort / group</th><th>Status</th><th>Password</th><th>Actions</th></tr></thead>
        <tbody>
          ${filtered.map(user => {
            const saved = userAssignments[user.id] || [];
            const draft = assignmentEditing.get(user.id);
            const assignment = draft || displayedAssignment(user.id);
            const editing = !!draft;
            const saving = assignmentSaving.has(user.id);
            const canEdit = assignmentsLoaded && user.account_status === "active";
            const locked = !canEdit || !editing || saving;
            const cohortOptions = '<option value="">Select cohort</option>' + cohorts
              .filter(c => c.status !== "archived" || c.id === assignment.cohort_id)
              .map(c => `<option value="${escapeHTML(c.id)}" ${assignment.cohort_id === c.id ? "selected" : ""}>${escapeHTML(c.name)}${c.status === "archived" ? " (archived)" : ""}</option>`).join("");
            const groupOptions = '<option value="">No group</option>' + mentorGroups
              .filter(g => g.cohort_id === assignment.cohort_id)
              .map(g => `<option value="${escapeHTML(g.id)}" ${assignment.group_id === g.id ? "selected" : ""}>${escapeHTML(g.name)}</option>`).join("");
            const otherAssignments = saved.filter(a => a.cohort_id !== assignment.cohort_id)
              .map(a => {
                const cohort = cohorts.find(c => c.id === a.cohort_id);
                const group = mentorGroups.find(g => g.id === a.group_id);
                return `<small class="muted">${escapeHTML(cohort?.name || a.cohort_id)}${group ? " · " + escapeHTML(group.name) : ""}</small>`;
              }).join("");
            return `
            <tr data-user-row="${escapeHTML(user.id)}">
              <td><strong>${escapeHTML(user.full_name)}</strong></td>
              <td>${escapeHTML(user.email)}</td>
              <td>${escapeHTML(user.role)}</td>
              <td class="user-assignment-cell">
                ${user.role !== "administrator" ? `
                  <select class="user-assignment-cohort" data-user-id="${escapeHTML(user.id)}" aria-label="Assigned cohort" ${locked ? "disabled" : ""}>${cohortOptions}</select>
                  ${user.role === "mentee" ? `<select class="user-assignment-group" data-user-id="${escapeHTML(user.id)}" aria-label="Assigned group" ${locked || !assignment.cohort_id ? "disabled" : ""}>${groupOptions}</select>` : ""}
                  ${otherAssignments}
                  ${editing ? `<button type="button" class="button-secondary" data-assignment-save="${escapeHTML(user.id)}" ${locked ? "disabled" : ""}>${saving ? "Saving..." : "Save"}</button><button type="button" class="button-secondary" data-assignment-cancel="${escapeHTML(user.id)}" ${saving ? "disabled" : ""}>Cancel</button>` : `<button type="button" class="button-secondary" data-assignment-edit="${escapeHTML(user.id)}" ${canEdit ? "" : "disabled"}>${saved.length ? "Edit assignment" : "Assign"}</button>`}
                  ${editing && saved.length ? '<small class="muted">Selecting another cohort preserves existing cohort enrolments.</small>' : ""}
                ` : '<span class="muted">Not applicable</span>'}
              </td>
              <td>${escapeHTML(user.account_status)}</td>
              <td>${user.must_change_password ? "Change required" : "Set"}</td>
              <td class="action-cell">
                ${user.role !== "administrator" && user.id !== currentAdminId ? `
                  <button type="button" class="button-secondary" data-user-edit="${escapeHTML(user.id)}">Edit profile</button>
                  <button type="button" class="button-secondary" data-user-status="${escapeHTML(user.id)}" data-next-status="${user.account_status === "active" ? "inactive" : "active"}">${user.account_status === "active" ? "Deactivate" : "Reactivate"}</button>
                  <button type="button" class="button-secondary" data-user-delete="${escapeHTML(user.id)}">Review deletion</button>
                ` : '<span class="muted">Protected account</span>'}
              </td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>`;
  }

  async function createUser(event) {
    event.preventDefault();

    const full_name = $("user-create-name").value.trim();
    const email = $("user-create-email").value.trim();
    const role = $("user-create-role").value;
    const button = $("user-create-submit");
    const credentials = $("user-created-credentials");

    credentials.classList.add("hidden");
    setBusy(button, true, "Create account");

    try {
      const result = await portalOperation("create_user", {
        full_name,
        email,
        role
      });

      credentials.textContent =
        `Account created successfully. Temporary password: ${result.temporary_password}. ` +
        "Share this securely with the user. They must change it at first login.";

      credentials.classList.remove("hidden");
      $("user-create-form").reset();

      userMessage(result.message || "Account created.");
      await loadUsers();
    } catch (error) {
      userMessage("Account creation failed: " + error.message, true);
    } finally {
      setBusy(button, false, "Create account");
    }
  }

  function editUser(userId) {
    const user = users.find(item => item.id === userId);
    if (!user) return;

    $("user-edit-id").value = user.id;
    $("user-edit-name").value = user.full_name || "";
    $("user-edit-email").value = user.email || "";

    $("user-edit-panel").classList.remove("hidden");
    $("user-edit-panel").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }

  async function saveUserEdit(event) {
    event.preventDefault();

    const button = $("user-edit-submit");
    const user_id = $("user-edit-id").value;

    setBusy(button, true, "Save changes");

    try {
      const result = await portalOperation("update_user", {
        user_id,
        full_name: $("user-edit-name").value.trim(),
        email: $("user-edit-email").value.trim()
      });

      $("user-edit-panel").classList.add("hidden");
      $("user-edit-form").reset();

      userMessage(result.message || "Account updated.");
      await loadUsers();
    } catch (error) {
      userMessage("Could not update account: " + error.message, true);
    } finally {
      setBusy(button, false, "Save changes");
    }
  }

  async function changeUserStatus(userId, status) {
    const user = users.find(item => item.id === userId);
    if (!user) return;

    const action = status === "inactive" ? "deactivate" : "reactivate";

    if (!confirm(`Are you sure you want to ${action} ${user.full_name}?`)) {
      return;
    }

    try {
      const result = await portalOperation("set_account_status", {
        user_id: userId,
        status
      });

      userMessage(result.message || "Account status updated.");
      await loadUsers();
    } catch (error) {
      userMessage("Status update failed: " + error.message, true);
    }
  }

  async function inspectUserDeletion(userId) {
    selectedDeleteUserId = null;

    const panel = $("user-delete-review");
    const details = $("user-delete-details");
    const confirmButton = $("user-delete-confirm");

    panel.classList.remove("hidden");
    confirmButton.classList.add("hidden");
    details.textContent = "Checking account dependencies...";

    try {
      const result = await portalOperation("inspect_delete", {
        user_id: userId
      });

      const user = result.user;
      const dependencies = result.dependencies || {};

      details.innerHTML = `
        <p><strong>Name:</strong> ${escapeHTML(user.full_name)}</p>
        <p><strong>Email:</strong> ${escapeHTML(user.email)}</p>
        <p><strong>Role:</strong> ${escapeHTML(user.role)}</p>
        <h4>Related records</h4>
        <ul>
          ${Object.entries(dependencies).map(([key, value]) => `
            <li>${escapeHTML(key.replaceAll("_", " "))}: ${Number(value)}</li>
          `).join("")}
        </ul>
        <p>${escapeHTML(result.note || "")}</p>
        <p class="muted">
          Permanent deletion cannot be reversed. Enrolments, group memberships,
          mentor assignments and chat data may be removed under the database's
          existing foreign-key rules.
        </p>
      `;

      if (result.can_delete) {
        selectedDeleteUserId = userId;
        confirmButton.classList.remove("hidden");
      } else {
        details.innerHTML +=
          '<p class="error">Deletion is blocked until the group and learning records are reassigned or preserved.</p>';
      }

      panel.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (error) {
      details.textContent = "Could not inspect account: " + error.message;
      userMessage("Deletion review failed: " + error.message, true);
    }
  }

  async function permanentlyDeleteUser() {
    if (!selectedDeleteUserId) return;

    const user = users.find(item => item.id === selectedDeleteUserId);
    if (!user) return;

    const confirmation = prompt(
      `To permanently delete ${user.full_name}, type DELETE`
    );

    if (confirmation !== "DELETE") {
      userMessage("Deletion cancelled. Confirmation did not match.");
      return;
    }

    const button = $("user-delete-confirm");
    setBusy(button, true, "Permanently delete account");

    try {
      const result = await portalOperation("delete_user", {
        user_id: selectedDeleteUserId,
        confirm: true
      });

      selectedDeleteUserId = null;
      $("user-delete-review").classList.add("hidden");

      userMessage(result.message || "Account deleted.");
      await loadUsers();
    } catch (error) {
      userMessage("Deletion failed: " + error.message, true);
    } finally {
      setBusy(button, false, "Permanently delete account");
    }
  }

  async function populateAssignmentOptions() {
    const activeMentors = users.filter(u => u.role === "mentor" && u.account_status === "active");
    const activeMentees = users.filter(u => u.role === "mentee" && u.account_status === "active");
    const activeCohorts = cohorts.filter(c => c.status !== "archived");
    const groupResult = await db.from("mentor_groups").select("id,name,cohort_id").order("name");
    if (groupResult.error) throw groupResult.error;
    mentorGroups = groupResult.data || [];
    function populate(id, placeholder, records) {
      const select = $(id); if (!select) return;
      const previous = select.value;
      select.innerHTML = `<option value="">${placeholder}</option>` + records.map(r => `<option value="${escapeHTML(r.id)}">${escapeHTML(r.name || r.full_name)}</option>`).join("");
      if (records.some(r => r.id === previous)) select.value = previous;
    }
    populate("assignment-mentor", "Select mentor", activeMentors);
    populate("assignment-mentee", "Select mentee", activeMentees);
    populate("assignment-mentor-cohort", "Select cohort", activeCohorts);
    populate("assignment-mentee-cohort", "Select cohort", activeCohorts);
  }

  function displayedAssignment(userId) {
    const saved = userAssignments[userId] || [];
    return saved.find(a => a.cohort_id === preferredAssignmentCohorts.get(userId))
      || saved.find(a => a.group_id)
      || saved[0]
      || {cohort_id: "", group_id: null};
  }

  function rememberAssignment(userId, cohortId, groupId) {
    const saved = userAssignments[userId] || [];
    userAssignments[userId] = [
      ...saved.filter(a => a.cohort_id !== cohortId),
      {cohort_id: cohortId, group_id: groupId || null}
    ];
  }

  async function loadUserAssignments() {
    const [enrolments, mentorLinks, groupLinks] = await Promise.all([
      db.from("memberships").select("cohort_id,mentee_id,status").eq("status", "active"),
      db.from("mentor_assignments").select("cohort_id,mentor_id"),
      db.from("mentor_group_memberships").select("cohort_id,mentee_id,group_id")
    ]);
    for (const result of [enrolments, mentorLinks, groupLinks]) if (result.error) throw result.error;
    userAssignments = {};
    (enrolments.data || []).forEach(r => rememberAssignment(r.mentee_id, r.cohort_id, null));
    (mentorLinks.data || []).forEach(r => rememberAssignment(r.mentor_id, r.cohort_id, null));
    // Display group memberships only for the corresponding active cohort enrolment.
    (groupLinks.data || []).forEach(r => {
      if (userAssignments[r.mentee_id]?.some(a => a.cohort_id === r.cohort_id)) {
        rememberAssignment(r.mentee_id, r.cohort_id, r.group_id);
      }
    });
    assignmentsLoaded = true;
  }

  function beginAssignmentEdit(userId) {
    const user = users.find(u => u.id === userId);
    if (!assignmentsLoaded || user?.account_status !== "active" || assignmentSaving.has(userId)) return;
    if (assignmentEditing.has(userId)) return;
    assignmentEditing.set(userId, {...displayedAssignment(userId)});
    renderUsers();
  }

  function cancelAssignmentEdit(userId) {
    if (assignmentSaving.has(userId)) return;
    assignmentEditing.delete(userId);
    renderUsers();
  }

  async function saveUserAssignment(userId) {
    if (!assignmentsLoaded || !assignmentEditing.has(userId) || assignmentSaving.has(userId)) return;
    const user = users.find(u => u.id === userId);
    const draft = assignmentEditing.get(userId);
    const cohortId = draft.cohort_id;
    const groupId = user?.role === "mentee" ? (draft.group_id || null) : null;
    if (!user || user.account_status !== "active" || !["mentor", "mentee"].includes(user.role)) return;
    if (!cohorts.some(c => c.id === cohortId && c.status !== "archived")) {
      userMessage("Select a valid, non-archived cohort before saving.", true); return;
    }
    if (groupId && !mentorGroups.some(g => g.id === groupId && g.cohort_id === cohortId)) {
      userMessage("The selected group does not belong to the selected cohort.", true); return;
    }
    const previous = (userAssignments[userId] || []).find(a => a.cohort_id === cohortId);
    if (user.role === "mentee" && previous?.group_id && !groupId &&
        !confirm("Remove this mentee from their group? Their cohort enrolment will be preserved.")) return;
    assignmentSaving.add(userId);
    renderUsers();
    try {
      const result = user.role === "mentor"
        ? await portalOperation("assign_mentor", {user_id: userId, cohort_id: cohortId})
        : await portalOperation("assign_mentee_group", {user_id: userId, cohort_id: cohortId, group_id: groupId});
      if (!result?.success) throw new Error("The server did not confirm the assignment.");
      rememberAssignment(userId, cohortId, groupId);
      preferredAssignmentCohorts.set(userId, cohortId);
      assignmentEditing.delete(userId);
      userMessage(result.message || "Account assignment saved.");
      window.dispatchEvent(new CustomEvent("gk:groups-refresh"));
    } catch (error) {
      userMessage("Assignment failed: " + error.message, true);
    } finally {
      assignmentSaving.delete(userId);
      renderUsers();
    }
  }

  async function submitMentorAssignment() {
    const user_id = $("assignment-mentor").value;
    const cohort_id = $("assignment-mentor-cohort").value;

    if (!user_id || !cohort_id) {
      userMessage("Select both a mentor and a cohort.", true);
      return;
    }

    try {
      const result = await portalOperation("assign_mentor", {
        user_id,
        cohort_id
      });

      userMessage(result.message || "Mentor assigned.");
    } catch (error) {
      userMessage("Mentor assignment failed: " + error.message, true);
    }
  }

  async function submitMenteeEnrolment() {
    const user_id = $("assignment-mentee").value;
    const cohort_id = $("assignment-mentee-cohort").value;

    if (!user_id || !cohort_id) {
      userMessage("Select both a mentee and a cohort.", true);
      return;
    }

    try {
      const result = await portalOperation("enrol_mentee", {
        user_id,
        cohort_id
      });

      userMessage(result.message || "Mentee enrolled.");
    } catch (error) {
      userMessage("Mentee enrolment failed: " + error.message, true);
    }
  }


  function bindEvents() {
    $("programme-form").addEventListener("submit", saveProgramme);
    $("cohort-form").addEventListener("submit", saveCohort);

    $("programme-cancel").addEventListener("click", resetProgrammeForm);
    $("cohort-cancel").addEventListener("click", resetCohortForm);

    $("user-create-form").addEventListener("submit", createUser);
    $("user-edit-form").addEventListener("submit", saveUserEdit);

    $("user-edit-cancel").addEventListener("click", () => {
      $("user-edit-panel").classList.add("hidden");
      $("user-edit-form").reset();
    });

    $("user-list").addEventListener("change", event => {
      const select = event.target.closest(".user-assignment-cohort, .user-assignment-group");
      if (!select) return;
      const userId = select.dataset.userId;
      const draft = assignmentEditing.get(userId);
      if (!draft || assignmentSaving.has(userId)) return;
      if (select.classList.contains("user-assignment-cohort")) {
        draft.cohort_id = select.value;
        draft.group_id = (userAssignments[userId] || [])
          .find(a => a.cohort_id === select.value)?.group_id || null;
        renderUsers();
      } else {
        draft.group_id = select.value || null;
      }
    });
    $("user-search").addEventListener("input", renderUsers);
    $("user-role-filter").addEventListener("change", renderUsers);
    $("user-status-filter").addEventListener("change", renderUsers);
    $("user-refresh").addEventListener("click", loadUsers);

    $("user-delete-confirm").addEventListener("click", permanentlyDeleteUser);

    $("user-delete-cancel").addEventListener("click", () => {
      selectedDeleteUserId = null;
      $("user-delete-review").classList.add("hidden");
    });

    document.addEventListener("click", event => {
      const target = event.target.closest("button");
      if (!target) return;

      if (target.dataset.assignmentEdit) { beginAssignmentEdit(target.dataset.assignmentEdit); return; }
      if (target.dataset.assignmentCancel) { cancelAssignmentEdit(target.dataset.assignmentCancel); return; }
      if (target.dataset.assignmentSave) { saveUserAssignment(target.dataset.assignmentSave); return; }

      const requestedView =
        target.dataset.adminView || target.dataset.openAdminView;

      if (requestedView) {
        showAdminView(requestedView);

        if (requestedView === "users") loadUsers();
        if (requestedView === "groups") window.dispatchEvent(new CustomEvent("gk:groups-refresh"));
        return;
      }

      if (target.dataset.editProgramme) {
        editProgramme(target.dataset.editProgramme);
      }

      if (target.dataset.editCohort) {
        editCohort(target.dataset.editCohort);
      }

      if (target.dataset.archiveProgramme) {
        archiveRecord("programmes", target.dataset.archiveProgramme, "programme");
      }

      if (target.dataset.archiveCohort) {
        archiveRecord("cohorts", target.dataset.archiveCohort, "cohort");
      }
      if (target.dataset.deleteProgramme) deleteManagedRecord("programmes", target.dataset.deleteProgramme, "programme");
      if (target.dataset.deleteCohort) deleteManagedRecord("cohorts", target.dataset.deleteCohort, "cohort");

      if (target.dataset.userEdit) {
        editUser(target.dataset.userEdit);
      }

      if (target.dataset.userStatus) {
        changeUserStatus(
          target.dataset.userStatus,
          target.dataset.nextStatus
        );
      }

      if (target.dataset.userDelete) {
        inspectUserDeletion(target.dataset.userDelete);
      }
    });
  }

  async function initialise() {
    db = window.GK_PORTAL_DB;

    if (!db) {
      message("The Supabase client is unavailable. Refresh the portal.", true);
      return;
    }

    if (!eventsBound) {
      bindEvents();
      eventsBound = true;
    }

    showAdminView("dashboard");
    await loadData();
    await loadUsers();
    showAdminView("dashboard");
  }


  window.addEventListener("gk:portal-ready", event => {
    if (event.detail?.role === "administrator") {
      initialise();
    }
  });
})();
