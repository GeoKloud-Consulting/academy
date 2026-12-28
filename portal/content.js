(() => {
  "use strict";

  let db;
  let role;
  let user;
  let cohorts = [];
  let activeCohortId = "";
  let lessons = [];
  let resources = [];
  let sessions = [];
  let recordings = [];
  let editingLessonId = null;
  let editingSessionId = null;
  let previewActive = false;
  let realRole = null;
  let realUser = null;
  let groups = [];
  let activeGroupId = "";
  let activeSection = "lessons";
  let contextGeneration = 0;
  let contentGeneration = 0;
  let loaded = false;
  let pendingScope = null;
  const sectionDefinitions = [
    { id: "lessons", name: "Lessons", detail: "Weekly learning and practical tasks" },
    { id: "tasks", name: "Weekly tasks", detail: "Submissions and mentor approval" },
    { id: "resources", name: "Resources", detail: "PDFs, guides and learning links" },
    { id: "sessions", name: "Live sessions", detail: "Upcoming and past meetings" },
    { id: "recordings", name: "Recordings", detail: "Watch or download session recordings" }
  ];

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

  function setMessage(text, error = false) {
    const el = $("content-message");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("error", error);
  }

  function isManager() {
    return !previewActive && Boolean(activeCohortId) &&
      (role === "administrator" || (role === "mentor" && Boolean(activeGroupId)));
  }

  function canManageItem(item) {
    return isManager() && (item.group_id || "") === activeGroupId;
  }

  function canManageOwn(item) {
    return canManageItem(item) && (role === "administrator" || item.created_by === user?.id);
  }

  function getRoot() { return $("content-workspace"); }

  function scopeReady() {
    return Boolean(activeCohortId) && (role !== "mentor" || Boolean(activeGroupId));
  }

  function groupsForCohort() {
    return groups.filter(g => g.cohort_id === activeCohortId);
  }

  function syncScopeControls(preferredGroup = activeGroupId) {
    const cohortControl = $("content-cohort"), groupControl = $("content-group");
    if (!cohortControl || !groupControl) return;
    cohortControl.value = activeCohortId;
    const available = groupsForCohort();
    if (available.some(g => g.id === preferredGroup)) activeGroupId = preferredGroup;
    else if ((role === "mentor" || role === "mentee" || previewActive) && available.length === 1) activeGroupId = available[0].id;
    else activeGroupId = "";
    const canChooseShared = role === "administrator" && !previewActive;
    groupControl.innerHTML = `<option value="">${canChooseShared ? "Shared cohort content" : role === "mentee" ? "Cohort-wide content" : "Select a group"}</option>` +
      available.map(g => `<option value="${escapeHTML(g.id)}">${escapeHTML(g.name)}</option>`).join("");
    groupControl.value = activeGroupId;
    groupControl.disabled = !activeCohortId || !available.length || previewActive || (role === "mentee" && available.length <= 1);
    $("content-group-field").classList.toggle("hidden", !canChooseShared && !available.length && role !== "mentor");
    cohortControl.disabled = !cohorts.length || previewActive;
    $("workspace-scope-label").textContent = activeCohortId
      ? (cohorts.find(c => c.id === activeCohortId)?.name || "") + (activeGroupId ? " · " + (available.find(g => g.id === activeGroupId)?.name || "") : "")
      : "";
  }

  function renderWorkspace() {
    const panel = previewActive ? $("admin-preview-workspace") : role === "administrator"
      ? $("admin-view-learning") : role === "mentor" ? $("mentor-learning") : $("mentee-learning");
    if (!panel) return;
    let root = getRoot();
    if (!root) {
      root = document.createElement("section");
      root.id = "content-workspace";
      root.className = "content-workspace";
    }
    if (root.parentElement !== panel) panel.appendChild(root);
    if (!cohorts.some(c => c.id === activeCohortId)) activeCohortId = cohorts.length === 1 ? cohorts[0].id : "";
    root.innerHTML = `
      <div class="workspace-heading"><div><h2>Learning workspace</h2><p class="muted">${previewActive ? "Read-only preview of this learning workspace." : role === "mentee" ? "Find your weekly lessons, materials and sessions in one place." : "Organise learning content and sessions for your learners."}</p></div><span id="workspace-scope-label" class="workspace-scope-label"></span></div>
      <div class="workspace-scope">
        <div class="content-cohort-selector"><label for="content-cohort">Cohort</label><select id="content-cohort"><option value="">Choose a cohort</option>${cohorts.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("")}</select></div>
        <div id="content-group-field" class="content-cohort-selector"><label for="content-group">Group</label><select id="content-group"></select></div>
      </div>
      <nav id="workspace-navigation" class="workspace-navigation" aria-label="Learning workspace sections"></nav>
      <p id="content-message" class="message" role="status" aria-live="polite"></p>
      <div id="content-sections" class="content-sections"></div>`;
    $("content-cohort").addEventListener("change", () => {
      activeCohortId = $("content-cohort").value;
      activeGroupId = "";
      syncScopeControls("");
      loadCohortContent();
    });
    $("content-group").addEventListener("change", () => {
      activeGroupId = $("content-group").value;
      loadCohortContent();
    });
    $("workspace-navigation").addEventListener("click", event => {
      const button = event.target.closest("[data-workspace-section]");
      if (button && !button.disabled) selectSection(button.dataset.workspaceSection);
    });
    if (pendingScope && cohorts.some(c => c.id === pendingScope.cohortId)) {
      activeCohortId = pendingScope.cohortId;
      activeGroupId = pendingScope.groupId || "";
    }
    pendingScope = null;
    syncScopeControls();
    loadCohortContent();
  }

  function renderNavigation() {
    const nav = $("workspace-navigation");
    if (!nav) return;
    const counts = { lessons: lessons.length, tasks: lessons.filter(l => l.status === "published" && String(l.weekly_task || "").trim()).length, resources: resources.length, sessions: sessions.length, recordings: recordings.length };
    nav.innerHTML = sectionDefinitions.map(section => `
      <button type="button" class="workspace-nav-card${section.id === activeSection ? " is-active" : ""}" data-workspace-section="${section.id}" aria-pressed="${section.id === activeSection}" aria-controls="workspace-panel-${section.id}" ${loaded ? "" : "disabled"}>
        <span class="workspace-nav-top"><strong>${section.name}</strong><span class="workspace-count">${loaded ? counts[section.id] : "—"}</span></span>
        <span class="workspace-nav-detail">${section.detail}</span>
      </button>`).join("");
  }

  function selectSection(id, loadTasks = true) {
    if (!sectionDefinitions.some(s => s.id === id) || !loaded) return;
    activeSection = id;
    getRoot()?.querySelectorAll("[data-workspace-section]").forEach(button => {
      const active = button.dataset.workspaceSection === id;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    getRoot()?.querySelectorAll("[data-workspace-panel]").forEach(panel => {
      panel.hidden = panel.dataset.workspacePanel !== id;
    });
    if (id === "tasks" && loadTasks) window.GK_WEEKLY_TASKS?.show();
  }

  async function loadCohorts() {
    const generation = ++contextGeneration;
    const thisRole = role, thisUser = user, isPreview = previewActive;
    const preview = window.GK_PREVIEW_CONTEXT;
    let nextCohorts = [], nextGroups = [], preferredGroup = "";
    if (isPreview) {
      const [cohortResult, groupResult] = await Promise.all([
        db.from("cohorts").select("id,name,status,programmes(name)").eq("id", preview.cohortId).single(),
        db.from("mentor_groups").select("id,cohort_id,name,lead_mentor_id").eq("id", preview.groupId).single()
      ]);
      if (generation !== contextGeneration) return;
      if (cohortResult.error) throw cohortResult.error;
      if (groupResult.error) throw groupResult.error;
      if (groupResult.data.cohort_id !== cohortResult.data.id) throw new Error("The selected preview group does not belong to the selected cohort.");
      nextCohorts = [cohortResult.data]; nextGroups = [groupResult.data]; preferredGroup = groupResult.data.id;
    } else if (thisRole === "administrator") {
      const result = await db.from("cohorts").select("id,name,status,programmes(name)").neq("status", "archived").order("created_at", { ascending: false });
      if (generation !== contextGeneration) return;
      if (result.error) throw result.error;
      nextCohorts = result.data || [];
      if (nextCohorts.length) {
        const groupResult = await db.from("mentor_groups").select("id,cohort_id,name,lead_mentor_id").in("cohort_id", nextCohorts.map(c => c.id));
        if (generation !== contextGeneration) return;
        if (groupResult.error) throw groupResult.error;
        nextGroups = groupResult.data || [];
      }
    } else if (thisRole === "mentor") {
      const result = await db.from("mentor_groups").select("id,cohort_id,name,lead_mentor_id,cohorts(id,name,status,programmes(name))").eq("lead_mentor_id", thisUser.id);
      if (generation !== contextGeneration) return;
      if (result.error) throw result.error;
      const rows = result.data || [];
      nextGroups = rows.map(g => ({id:g.id,cohort_id:g.cohort_id,name:g.name,lead_mentor_id:g.lead_mentor_id}));
      nextCohorts = rows.map(row => Array.isArray(row.cohorts) ? row.cohorts[0] : row.cohorts).filter(Boolean);
    } else {
      const result = await db.from("memberships").select("cohorts(id,name,status,programmes(name))").eq("mentee_id", thisUser.id).eq("status", "active");
      if (generation !== contextGeneration) return;
      if (result.error) throw result.error;
      nextCohorts = (result.data || []).map(row => Array.isArray(row.cohorts) ? row.cohorts[0] : row.cohorts).filter(Boolean);
      if (nextCohorts.length) {
        const groupResult = await db.from("mentor_group_memberships")
          .select("group_id,cohort_id,mentor_groups(id,name,lead_mentor_id)")
          .eq("mentee_id", thisUser.id).in("cohort_id", nextCohorts.map(c => c.id));
        if (generation !== contextGeneration) return;
        if (groupResult.error) throw groupResult.error;
        nextGroups = (groupResult.data || []).map(row => {
          const group = Array.isArray(row.mentor_groups) ? row.mentor_groups[0] : row.mentor_groups;
          return row.group_id ? {...(group || {id:row.group_id,name:"Assigned group"}), cohort_id:row.cohort_id} : null;
        }).filter(Boolean);
      }
    }
    if (generation !== contextGeneration) return;
    cohorts = nextCohorts.filter((c,i,self) => self.findIndex(x => x.id === c.id) === i);
    groups = nextGroups;
    activeGroupId = preferredGroup || activeGroupId;
    renderWorkspace();
  }

  async function loadCohortContent() {
    const container = $("content-sections");
    if (!container) return;
    window.GK_WEEKLY_TASKS?.reset();
    const generation = ++contentGeneration, context = contextGeneration;
    const cohortId = activeCohortId, groupId = activeGroupId;
    const isCurrent = () => generation === contentGeneration && context === contextGeneration;
    const learner = role === "mentee";
    loaded = false; editingLessonId = null; editingSessionId = null;
    lessons = []; resources = []; sessions = []; recordings = [];
    renderNavigation();setMessage("");
    if (!scopeReady()) {
      container.innerHTML = `<p class="workspace-empty">${!cohorts.length ? "No learning cohorts have been assigned to you yet." : !cohortId ? "Choose a cohort above to see its learning materials." : "Select your mentor group to open its learning workspace."}</p>`;
      return;
    }
    container.innerHTML = '<p class="workspace-empty" role="status">Loading learning content…</p>';
    const scoped = table => db.from(table).select("*").eq("cohort_id", cohortId)
      .or(groupId ? `group_id.is.null,group_id.eq.${groupId}` : "group_id.is.null");
    try {
      let lessonQuery = scoped("lessons"), resourceQuery = scoped("learning_resources");
      if (learner) {lessonQuery = lessonQuery.eq("status", "published");resourceQuery = resourceQuery.eq("is_published", true);}
      const [lessonResult, resourceResult, sessionResult] = await Promise.all([
        lessonQuery.order("sort_order", { ascending: true }),
        resourceQuery.order("created_at", { ascending: false }),
        scoped("live_sessions").order("starts_at", { ascending: true })
      ]);
      if (!isCurrent()) return;
      for (const result of [lessonResult, resourceResult, sessionResult]) if (result.error) throw result.error;
      const nextLessons = lessonResult.data || [], nextResources = resourceResult.data || [], nextSessions = sessionResult.data || [];
      let nextRecordings = [];
      if (nextSessions.length) {
        let query = db.from("recordings").select("*").in("session_id", nextSessions.map(s => s.id));
        if (learner) query = query.eq("is_published", true);
        const result = await query.order("created_at", { ascending: false });
        if (!isCurrent()) return;
        if (result.error) throw result.error;
        nextRecordings = result.data || [];
      }
      lessons = nextLessons; resources = nextResources; sessions = nextSessions; recordings = nextRecordings;
      loaded = true;
      renderContent();
    } catch (error) {
      if (!isCurrent()) return;
      container.innerHTML = '<p class="workspace-empty">Could not load this cohort’s learning content. <button type="button" id="workspace-retry" class="button-secondary">Try again</button></p>';
      $("workspace-retry")?.addEventListener("click", loadCohortContent);
      setMessage(error.message, true);
    }
  }

  function actionPanel(label, html, open = false) {
    return `<details class="workspace-create"${open ? " open" : ""}><summary>${escapeHTML(label)}</summary>${html}</details>`;
  }

  function sectionPanel(id, title, records, empty, form = "") {
    return `<section id="workspace-panel-${id}" data-workspace-panel="${id}" class="workspace-section" aria-labelledby="workspace-title-${id}" ${id === activeSection ? "" : "hidden"}>
      <div class="workspace-section-heading"><h3 id="workspace-title-${id}">${title}</h3>${records ? `<input class="workspace-search" type="search" data-workspace-search aria-label="Search ${escapeHTML(title.toLowerCase())}" placeholder="Search ${escapeHTML(title.toLowerCase())}…" autocomplete="off">` : ""}</div>
      ${form}
      <div class="content-record-list">${records || `<p class="workspace-empty">${escapeHTML(empty)}</p>`}</div>
      <p class="workspace-empty" data-workspace-no-match hidden>No matching results.</p>
    </section>`;
  }

  function renderContent() {
    const container = $("content-sections");
    if (!container) return;
    const manager = isManager();
    const lessonRows = lessons.length ? [...new Set(lessons.map(l => Number(l.week_number || 1)))].sort((a,b) => a-b).map(week => `
      <section class="lesson-week" data-workspace-record-group><h4>Week ${week}</h4>${lessons.filter(l => Number(l.week_number || 1) === week).map(renderLesson).join("")}</section>`).join("") : "";
    const resourceRows = resources.map(renderResource).join("");
    const sessionRows = sessions.map(renderSession).join("");
    const recordingRows = recordings.map(renderRecording).join("");
    container.innerHTML =
      sectionPanel("lessons", "Lessons", lessonRows, "No lessons are available yet.", manager ? actionPanel(editingLessonId ? "Edit lesson" : "+ Create a lesson", renderLessonForm(), Boolean(editingLessonId)) : "") +
      `<section id="workspace-panel-tasks" class="workspace-section" data-workspace-panel="tasks" aria-label="Weekly tasks" ${activeSection === "tasks" ? "" : "hidden"}><div id="weekly-task-root"></div></section>` +
      sectionPanel("resources", "Learning resources", resourceRows, "No learning resources are available yet.", manager ? (lessons.length ? actionPanel("+ Add learning resource", renderResourceForm()) : '<p class="workspace-empty">Create a lesson before adding a learning resource.</p>') : "") +
      sectionPanel("sessions", "Live sessions", sessionRows, "No live sessions have been scheduled.", manager ? actionPanel(editingSessionId ? "Edit live session" : "+ Schedule live session", renderSessionForm(), Boolean(editingSessionId)) : "") +
      sectionPanel("recordings", "Recordings", recordingRows, "No recordings are available yet.", manager ? (sessions.some(canManageItem) ? actionPanel("+ Add session recording", renderRecordingForm()) : '<p class="workspace-empty">Schedule a session in this scope before adding a recording.</p>') : "");
    renderNavigation();
    bindContentEvents();
    window.GK_WEEKLY_TASKS?.mount({root:$("weekly-task-root"),db,role,user,cohortId:activeCohortId,groupId:activeGroupId,previewActive,onAttention:count => {
      const detail = getRoot()?.querySelector('[data-workspace-section="tasks"] .workspace-nav-detail');
      if (detail) {detail.textContent = count ? (role === "mentee" ? count + " need your attention" : count + " awaiting review") : "Submissions and mentor approval";detail.classList.toggle("task-attention",count>0);}
    }});
    if (activeSection === "tasks") window.GK_WEEKLY_TASKS?.show();
  }

  function filterSection(input) {
    const panel = input.closest("[data-workspace-panel]");
    const term = input.value.trim().toLowerCase();
    let count = 0;
    panel.querySelectorAll(".content-record").forEach(record => {
      record.hidden = Boolean(term) && !record.textContent.toLowerCase().includes(term);
      if (!record.hidden) count++;
    });
    panel.querySelectorAll("[data-workspace-record-group]").forEach(group => {
      group.hidden = !group.querySelector(".content-record:not([hidden])");
    });
    panel.querySelector("[data-workspace-no-match]").hidden = count > 0 || !term;
  }

  function renderLessonForm() {
    const lesson = lessons.find(l => l.id === editingLessonId);

    return `
      <section class="content-section">
        <h4>${lesson ? "Edit lesson" : "Lesson details"}</h4>

        <form id="lesson-form" class="content-form">
          <label for="lesson-title">Lesson title</label>
          <input id="lesson-title" required maxlength="200"
            value="${escapeHTML(lesson?.title || "")}">

          <label for="lesson-content">Lesson content / instructions</label>
          <textarea id="lesson-content" rows="6">${escapeHTML(
            lesson?.content || ""
          )}</textarea>

          <label for="lesson-week">Week number</label>
          <input id="lesson-week" type="number" min="1" max="104" required
            value="${escapeHTML(lesson?.week_number ?? 1)}">

          <label for="lesson-task">Task for the week</label>
          <textarea id="lesson-task" rows="4">${escapeHTML(lesson?.weekly_task || "")}</textarea>

          <div class="form-grid">
            <div>
              <label for="lesson-status">Publication status</label>
              <select id="lesson-status">
                <option value="draft" ${lesson?.status !== "published" ? "selected" : ""}>Draft</option>
                <option value="published" ${lesson?.status === "published" ? "selected" : ""}>Published</option>
              </select>
            </div>
          </div>

          <div class="form-actions">
            <button type="submit">${lesson ? "Save lesson" : "Create lesson"}</button>
            ${lesson ? `
              <button type="button" id="lesson-cancel" class="button-secondary">
                Cancel
              </button>
            ` : ""}
          </div>
        </form>
      </section>
    `;
  }

  function renderLesson(lesson) {
    return `
      <article class="content-record">
        <div class="content-record-header">
          <div>
            <h4>${escapeHTML(lesson.title)}</h4>
            ${lesson.group_id ? "" : '<span class="content-status">Cohort-wide</span>'}
            <span class="content-status">${escapeHTML(lesson.status)}</span>
          </div>
          ${canManageOwn(lesson) ? `<div class="workspace-record-actions">
            <button type="button" class="button-secondary" data-edit-lesson="${escapeHTML(lesson.id)}">Edit</button>
            <button type="button" class="button-secondary content-delete" data-delete-lesson="${escapeHTML(lesson.id)}">Delete</button>
          </div>` : ""}
        </div>
        <p class="content-status">Week ${escapeHTML(lesson.week_number ?? 1)}</p>
        <div class="lesson-body">${escapeHTML(lesson.content || "")}</div>
        ${lesson.weekly_task ? `<div class="panel-note"><strong>Task for the week</strong><p>${escapeHTML(lesson.weekly_task)}</p>${!previewActive && lesson.status === "published" ? `<button type="button" class="${role === "mentee" ? "" : "button-secondary"}" data-weekly-task-lesson="${escapeHTML(lesson.id)}">${role === "mentee" ? "Submit weekly task" : "View task submissions"}</button>` : ""}</div>` : ""}
      </article>
    `;
  }

  function renderResourceForm() {
    return `
      <section class="content-section">

        <form id="resource-form" class="content-form">
          <label for="resource-title">Resource title</label>
          <input id="resource-title" required maxlength="200">

          <label for="resource-description">Description</label>
          <textarea id="resource-description" rows="2"></textarea>

          <label for="resource-lesson">Lesson</label>
          <select id="resource-lesson" required>
            <option value="">Select lesson</option>
            ${lessons.map(l => `
              <option value="${escapeHTML(l.id)}">${escapeHTML(l.title)}</option>
            `).join("")}
          </select>

          <div id="resource-link-field">
            <label for="resource-urls">Resource URLs (one per line, maximum 5)</label>
            <textarea id="resource-urls" rows="5"
              placeholder="https://example.com/resource-1&#10;https://example.com/resource-2"></textarea>
            <small>You can add up to five links to this resource.</small>
          </div>

          <div id="resource-file-field">
            <label for="resource-file">PDF file (optional)</label>
            <input id="resource-file" type="file" accept="application/pdf,.pdf">
          </div>

          <button type="submit">Add resource</button>
        </form>
      </section>
    `;
  }

  function renderResource(resource) {
    const resourceLinks = Array.isArray(resource.links) && resource.links.length
      ? resource.links
      : (resource.external_url ? [resource.external_url] : []);

    return `
      <article class="content-record">
        <h4>${escapeHTML(resource.title)}</h4>
        <p class="content-status">Lesson: ${escapeHTML(lessons.find(l => l.id === resource.lesson_id)?.title || "Lesson")}</p>
        ${resource.description ? `<p>${escapeHTML(resource.description)}</p>` : ""}

        ${resource.storage_path ? `
          <button type="button" class="button-secondary"
            data-open-resource="${escapeHTML(resource.id)}">Download PDF</button>
        ` : ""}
        <div class="resource-links">
          ${resourceLinks.map((url, index) => {
            const safeUrl = String(url || "").trim();
            if (!safeUrl.startsWith("https://")) return "";
            return `
              <a href="${escapeHTML(safeUrl)}"
                target="_blank" rel="noopener noreferrer">
                <span>Open link ${index + 1}</span>
              </a>
            `;
          }).join("")}
        </div>
      </article>
    `;
  }

  function renderSessionForm() {
    const session = sessions.find(s => s.id === editingSessionId);
    const localTime = value => value ? new Date(new Date(value).getTime() + 3600000).toISOString().slice(0,16) : "";
    const platform = session?.meeting_platform || "Google Meet";
    return `
      <section class="content-section">

        <form id="session-form" class="content-form">
          <p class="muted">All session times use Africa/Lagos (WAT, UTC+1).</p>
          <label for="session-title">Session title</label>
          <input id="session-title" required maxlength="200" value="${escapeHTML(session?.title || "")}">

          <div class="form-grid">
            <div>
              <label for="session-start">Start date and time</label>
              <input id="session-start" type="datetime-local" required value="${escapeHTML(localTime(session?.starts_at))}">
            </div>
            <div>
              <label for="session-end">End date and time</label>
              <input id="session-end" type="datetime-local" required value="${escapeHTML(localTime(session?.ends_at))}">
            </div>
          </div>

          <label for="session-platform">Meeting platform</label>
          <select id="session-platform">
            <option value="Google Meet" ${platform === "Google Meet" ? "selected" : ""}>Google Meet</option>
            <option value="Zoom" ${platform === "Zoom" ? "selected" : ""}>Zoom</option>
            <option value="Other" ${platform === "Other" ? "selected" : ""}>Other</option>
          </select>

          <div id="session-password-field">
            <label for="session-password">Meeting password (optional)</label>
            <input id="session-password" type="text" autocomplete="off" value="${escapeHTML(session?.meeting_password || "")}">
          </div>

          <label for="session-url">Meeting link (HTTPS)</label>
          <input id="session-url" type="url" placeholder="https://" required value="${escapeHTML(session?.meeting_url || "")}">

          ${session ? `<label for="session-status">Session status</label><select id="session-status">
            ${[["scheduled","Scheduled"],["completed","Conducted / completed"],["cancelled","Cancelled"]].map(([value,label])=>`<option value="${value}" ${session.status===value?"selected":""}>${label}</option>`).join("")}
          </select><p class="muted">Mark a session completed only after it was conducted. Mentee attendance is calculated separately from approved tasks.</p>` : ""}
          <div class="form-actions"><button type="submit">${session ? "Save session" : "Schedule session"}</button>
          ${session ? '<button type="button" id="session-cancel" class="button-secondary">Cancel</button>' : ""}</div>
        </form>
      </section>
    `;
  }

  function renderSession(session) {
    const format = value => new Date(value).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
    const link = String(session.meeting_url || "");
    const count = recordings.filter(r => r.session_id === session.id).length;
    return `<article class="content-record session-card">
      <div class="content-record-header"><h4>${escapeHTML(session.title)}</h4><span class="content-status">${escapeHTML(session.status)}</span></div>
      <p><strong>Starts:</strong> ${escapeHTML(format(session.starts_at))} WAT</p>
      <p><strong>Ends:</strong> ${escapeHTML(format(session.ends_at))} WAT</p>
      ${session.meeting_platform ? `<p><strong>Platform:</strong> ${escapeHTML(session.meeting_platform)}</p>` : ""}
      ${session.meeting_password ? `<p class="access-code"><strong>Meeting passcode:</strong> <code>${escapeHTML(session.meeting_password)}</code></p>` : ""}
      <div class="workspace-record-actions">${session.status === "scheduled" && link.startsWith("https://") ? `<a class="workspace-join" href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer">Join session</a>` : ""}
      ${count ? `<button type="button" class="button-secondary" data-show-recordings>View ${count} recording${count === 1 ? "" : "s"}</button>` : ""}
      ${canManageOwn(session) ? `<button type="button" class="button-secondary" data-edit-session="${escapeHTML(session.id)}">Edit</button>
      <button type="button" class="button-secondary content-delete" data-delete-session="${escapeHTML(session.id)}">Delete</button>` : ""}</div>
    </article>`;
  }

  function renderRecording(recording) {
    const session = sessions.find(s => s.id === recording.session_id);
    return `<article class="content-record recording-card">
      <div class="content-record-header"><div><h4>${escapeHTML(recording.title)}</h4><p class="muted">${escapeHTML(session?.title || "Live session")}</p></div>
      <button type="button" class="button-secondary" data-open-recording="${escapeHTML(recording.id)}">${recording.recording_type === "file" ? "Open recording" : "Watch recording"}</button></div>
      ${recording.access_password ? `<p class="access-code"><strong>Recording password:</strong> <code>${escapeHTML(recording.access_password)}</code></p>` : ""}
    </article>`;
  }

  function renderRecordingForm() {
    return `<form class="recording-form content-form">
      <label for="recording-session">Session</label><select id="recording-session" name="session" required><option value="">Select session</option>${sessions.filter(canManageItem).map(s => `<option value="${escapeHTML(s.id)}">${escapeHTML(s.title)}</option>`).join("")}</select>
      <label for="recording-title">Recording title</label><input id="recording-title" name="title" required maxlength="200">
      <label for="recording-type">Recording type</label><select id="recording-type" name="type"><option value="link">External link</option><option value="file">Upload file</option></select>
      <div class="recording-link-field"><label for="recording-url">Recording URL (HTTPS)</label><input id="recording-url" name="url" type="url" placeholder="https://"><label for="recording-password">Recording password (optional)</label><input id="recording-password" name="password" type="text" autocomplete="off"></div>
      <div class="recording-file-field hidden"><label for="recording-file">Recording file</label><input id="recording-file" name="file" type="file"></div>
      <button type="submit">Add recording</button>
    </form>`;
  }

  function bindContentEvents() {
    const lessonForm = $("lesson-form");
    if (lessonForm) lessonForm.addEventListener("submit", saveLesson);

    $("lesson-cancel")?.addEventListener("click", () => {
      editingLessonId = null;
      renderContent();
    });

    document.querySelectorAll("[data-edit-lesson]").forEach(button => {
      button.addEventListener("click", () => {
        if (!lessons.some(l => l.id === button.dataset.editLesson && canManageOwn(l))) return;
        editingLessonId = button.dataset.editLesson;
        activeSection = "lessons";
        renderContent();
        $("lesson-form")?.scrollIntoView({ behavior: "smooth" });
      });
    });

    $("resource-form")?.addEventListener("submit", saveResource);
    $("session-form")?.addEventListener("submit", saveSession);
    $("session-cancel")?.addEventListener("click", () => { editingSessionId = null; renderContent(); });
    getRoot()?.querySelectorAll("[data-edit-session]").forEach(button => button.addEventListener("click", () => {
      if (!sessions.some(s => s.id === button.dataset.editSession && canManageOwn(s))) return;
      editingSessionId = button.dataset.editSession;
      activeSection = "sessions";
      renderContent();
      $("session-form")?.scrollIntoView({behavior:"smooth"});
    }));
    for (const [kind,items] of [["lesson",lessons],["session",sessions]]) {
      getRoot()?.querySelectorAll(`[data-delete-${kind}]`).forEach(button => button.addEventListener("click", () => {
        const id = button.dataset[kind === "lesson" ? "deleteLesson" : "deleteSession"];
        const item = items.find(row => row.id === id);
        if (item && canManageOwn(item)) void deleteLearningItem(kind,item,button);
      }));
    }
    getRoot()?.querySelectorAll("[data-workspace-search]").forEach(input => input.addEventListener("input", () => filterSection(input)));
    getRoot()?.querySelectorAll("[data-weekly-task-lesson]").forEach(button => button.addEventListener("click", () => {
      selectSection("tasks", role !== "mentee");
      if (role === "mentee") window.GK_WEEKLY_TASKS?.openLesson(button.dataset.weeklyTaskLesson);
      else window.GK_WEEKLY_TASKS?.focusLesson(button.dataset.weeklyTaskLesson);
    }));
    getRoot()?.querySelectorAll("[data-show-recordings]").forEach(button => button.addEventListener("click", () => {
      selectSection("recordings");
      $("workspace-title-recordings")?.scrollIntoView({block:"nearest"});
    }));

    document.querySelectorAll(".recording-form").forEach(form => {
      const type = form.querySelector('[name="type"]');
      type.addEventListener("change", () => {
        form.querySelector(".recording-link-field").classList.toggle(
          "hidden", type.value !== "link"
        );
        form.querySelector(".recording-file-field").classList.toggle(
          "hidden", type.value !== "file"
        );
      });
      form.addEventListener("submit", saveRecording);
    });

    document.querySelectorAll("[data-open-resource]").forEach(button => {
      button.addEventListener("click", () =>
        openStoredRecord("learning_resources", button.dataset.openResource)
      );
    });

    document.querySelectorAll("[data-open-recording]").forEach(button => {
      button.addEventListener("click", () =>
        openStoredRecord("recordings", button.dataset.openRecording)
      );
    });
  }

  async function saveLesson(event) {
    event.preventDefault();

    const existing = lessons.find(l => l.id === editingLessonId);

    const payload = {
      cohort_id: activeCohortId,
      title: $("lesson-title").value.trim(),

      content: $("lesson-content").value.trim() || null,
      week_number: Number($("lesson-week").value),
      weekly_task: $("lesson-task").value.trim() || null,
      status: $("lesson-status").value,
      group_id: activeGroupId || null,
      updated_by: user.id
    };

    if (!payload.title) return;

    if (!isManager() || (existing && !canManageOwn(existing))) return;
    const scope = saveScope(event); if (!scope) return;

    try {
      let result;

      if (existing) {
        result = await db.from("lessons")
          .update(payload)
          .eq("id", existing.id)
          .select("id")
          .maybeSingle();
      } else {
        result = await db.from("lessons")
          .insert({ ...payload, created_by: user.id })
          .select("id")
          .single();
      }

      if (result.error) throw result.error;
      if (!result.data) throw new Error("No lesson was saved. Check permissions.");

      if (sameScope(scope)) editingLessonId = null;
      await saved(scope, existing ? "Lesson updated." : "Lesson created.");
    } catch (error) {
      saveError(scope,"Lesson could not be saved: " + error.message);
    } finally { if (scope.submit) scope.submit.disabled=false; }
  }

  async function deleteLearningItem(kind,item,button) {
    if (button.disabled || !canManageOwn(item) || !window.confirm(`Permanently delete "${item.title}"? Items with linked submissions, resources or recordings cannot be deleted.`)) return;
    button.disabled = true;
    const scope = {cohortId:activeCohortId,groupId:activeGroupId,userId:user.id,context:contextGeneration};
    try {
      const {data,error} = await db.rpc("delete_portal_learning_item",{p_kind:kind,p_id:item.id});
      if (error) throw error;
      if (!data) throw new Error("No item was deleted.");
      await saved(scope,kind === "lesson" ? "Lesson deleted." : "Live session deleted.");
    } catch (error) { saveError(scope,"Could not delete: " + error.message); }
    finally { button.disabled = false; }
  }

  function saveScope(event) {
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    if (submit?.disabled) return null;
    if (submit) submit.disabled = true;
    return {cohortId:activeCohortId, groupId:activeGroupId, userId:user.id, context:contextGeneration, submit};
  }

  function sameContext(scope) {
    return contextGeneration === scope.context && user?.id === scope.userId && !previewActive;
  }

  function sameScope(scope) {
    return sameContext(scope) && activeCohortId === scope.cohortId && activeGroupId === scope.groupId;
  }

  async function saved(scope, message) {
    if (!sameScope(scope)) return;
    await loadCohortContent();
    if (sameScope(scope)) setMessage(message);
  }

  function saveError(scope, message) {
    if (sameScope(scope)) setMessage(message,true);
  }

  async function uploadFile(file, scope) {
    if (!file) throw new Error("Please select a file.");

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${scope.cohortId}/${scope.groupId ? `groups/${scope.groupId}/` : ""}${crypto.randomUUID()}-${safeName}`;

    const { error } = await db.storage
      .from("learning-content")
      .upload(path, file, { upsert: false });

    if (error) throw error;

    return path;
  }

  async function saveResource(event) {
    event.preventDefault();
    if (!isManager()) return;
    const scope = saveScope(event); if (!scope) return;
    try {
      const file = $("resource-file").files[0];
      const links = ($("resource-urls").value || "").split(/\r?\n/).map(url => url.trim()).filter(Boolean);
      const payload = {cohort_id:scope.cohortId, group_id:scope.groupId || null,
        lesson_id:$("resource-lesson").value,title:$("resource-title").value.trim(),
        description:$("resource-description").value.trim() || null,
        resource_type:file ? "file" : "link",storage_path:null,external_url:links[0] || null,
        links,is_published:true,created_by:scope.userId};
      if (!payload.title) throw new Error("Enter a resource title.");
      if (!lessons.some(l => l.id === payload.lesson_id)) throw new Error("Select a lesson in the current scope.");
      if (!file && !links.length) throw new Error("Upload a PDF, add at least one link, or provide both.");
      if (file && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) throw new Error("Only PDF files are accepted for learning resources.");
      if (links.length > 5) throw new Error("A resource can contain a maximum of five links.");
      links.forEach(validateHttpsUrl);
      if (file) payload.storage_path = await uploadFile(file,scope);
      if (!sameContext(scope)) return;
      const { error } = await db.from("learning_resources").insert(payload);
      if (error) throw error;
      await saved(scope,"Learning resource added.");
    } catch (error) {
      saveError(scope,"Resource could not be saved: "+error.message);
    } finally { if (scope.submit) scope.submit.disabled=false; }
  }

  async function saveSession(event) {
    event.preventDefault();
    const existing = sessions.find(s => s.id === editingSessionId);
    if (!isManager() || (existing && !canManageOwn(existing))) return;

    const start = new Date($("session-start").value + ":00+01:00");
    const end = new Date($("session-end").value + ":00+01:00");
    const url = $("session-url").value.trim();
    const platform = $("session-platform").value;
    const scope = saveScope(event); if (!scope) return;

    try {
      validateHttpsUrl(url);

      if (!Number.isFinite(start.getTime()) ||
          !Number.isFinite(end.getTime()) || end <= start) {
        throw new Error("The session end must be later than its start.");
      }

      const payload = {
        cohort_id: activeCohortId,
        group_id: activeGroupId || null,
        title: $("session-title").value.trim(),

        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        meeting_platform: platform,
        meeting_url: url,
        meeting_password: $("session-password").value.trim() || null,
        status: existing ? ($("session-status")?.value || existing.status) : "scheduled"
      };

      if (!payload.title) throw new Error("Enter a session title.");
      if (payload.status === "completed" && end > new Date()) throw new Error("A session can only be marked completed after its end time.");

      // Prevent overlapping scheduled sessions within the same mentor group.
      // Different groups may run sessions concurrently; cohort-wide sessions
      // are checked only against other cohort-wide sessions.
      let conflictsQuery = db.from("live_sessions")
        .select("id,title,starts_at,ends_at")
        .eq("cohort_id", payload.cohort_id)
        .eq("status", "scheduled")
        .lt("starts_at", payload.ends_at)
        .gt("ends_at", payload.starts_at);

      conflictsQuery = payload.group_id
        ? conflictsQuery.eq("group_id", payload.group_id)
        : conflictsQuery.is("group_id", null);

      const { data: conflicts, error: conflictError } = await conflictsQuery;
      if (conflictError) throw conflictError;
      if (payload.status === "scheduled" && conflicts?.some(s => s.id !== existing?.id)) {
        throw new Error("This group already has a scheduled session during that time. Choose another time.");
      }

      if (!sameContext(scope)) return;
      const result = existing
        ? await db.from("live_sessions").update(payload).eq("id",existing.id).select("id").maybeSingle()
        : await db.from("live_sessions").insert({...payload,created_by:user.id});
      if (result.error) throw result.error;
      if (existing && !result.data) throw new Error("No session was updated. Check permissions.");
      if (sameScope(scope)) editingSessionId = null;
      await saved(scope,existing ? "Live session updated." : "Live session scheduled.");
    } catch (error) {
      saveError(scope,"Session could not be saved: " + error.message);
    } finally { if (scope.submit) scope.submit.disabled=false; }
  }

  async function saveRecording(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const sessionId = form.querySelector('[name="session"]').value;
    if (!sessions.some(s => s.id === sessionId && canManageItem(s))) return setMessage("Select a session in the current scope.", true);
    const type = form.querySelector('[name="type"]').value;
    const title = form.querySelector('[name="title"]').value.trim();
    const url = form.querySelector('[name="url"]').value.trim();
    const password = form.querySelector('[name="password"]')?.value.trim() || "";
    const file = form.querySelector('[name="file"]').files[0];
    const scope = saveScope(event); if (!scope) return;

    try {
      if (!title) throw new Error("Enter a recording title.");
      let storagePath = null;
      let externalUrl = null;

      if (type === "file") {
        if (!file) throw new Error("Select a recording file.");
        storagePath = await uploadFile(file,scope);
      } else {
        validateHttpsUrl(url);
        externalUrl = url;
      }

      if (!sameContext(scope)) return;

      const { error } = await db.from("recordings").insert({
        session_id: sessionId,
        title,
        recording_type: type,
        storage_path: storagePath,
        external_url: externalUrl,
        access_password: type === "link" ? (password || null) : null,
        is_published: true,
        created_by: scope.userId
      });

      if (error) throw error;

      await saved(scope,"Recording added.");
    } catch (error) {
      saveError(scope,"Recording could not be saved: " + error.message);
    } finally { if (scope.submit) scope.submit.disabled=false; }
  }

  function validateHttpsUrl(value) {
    let parsed;

    try {
      parsed = new URL(value);
    } catch {
      throw new Error("Enter a valid URL.");
    }

    if (parsed.protocol !== "https:") {
      throw new Error("Only HTTPS links are accepted.");
    }
  }

  async function openStoredRecord(table, id) {
    try {
      const record = table === "learning_resources"
        ? resources.find(r => r.id === id)
        : recordings.find(r => r.id === id);

      if (!record) throw new Error("Record not found.");

      const isFile = table === "learning_resources"
        ? Boolean(record.storage_path)
        : record.recording_type === "file";

      if (!isFile) {
        const target = record.external_url || (Array.isArray(record.links) ? record.links[0] : null);
        validateHttpsUrl(target);
        window.open(target, "_blank", "noopener,noreferrer");
        return;
      }

      if (!record.storage_path) throw new Error("File path is missing.");

      const { data, error } = await db.storage
        .from("learning-content")
        .createSignedUrl(record.storage_path, 300);

      if (error) throw error;

      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      setMessage("Could not open this resource: " + error.message, true);
    }
  }

  function resetWorkspace() {
    window.GK_WEEKLY_TASKS?.reset();
    contextGeneration++; contentGeneration++;
    getRoot()?.remove();
    cohorts = []; groups = []; lessons = []; resources = []; sessions = []; recordings = [];
    activeCohortId = ""; activeGroupId = ""; activeSection = "lessons";
    editingLessonId = null; editingSessionId = null; loaded = false; pendingScope = null;
  }

  window.addEventListener("gk:open-learning", event => {
    if (previewActive || !user) return;
    const detail = event.detail || {};
    if (!cohorts.length) { pendingScope = detail; return; }
    if (!cohorts.some(c => c.id === detail.cohortId)) return;
    activeCohortId = detail.cohortId; activeGroupId = detail.groupId || "";
    syncScopeControls();
    loadCohortContent();
  });

  window.addEventListener("gk:admin-preview-change", async event => {
    if (realRole !== "administrator" || !realUser) return;
    const detail = event.detail || {};
    resetWorkspace();
    previewActive = Boolean(detail.active);
    role = previewActive ? detail.role : realRole;
    user = previewActive ? detail.user : realUser;
    if (previewActive) window.GK_PREVIEW_CONTEXT = detail;
    try { await loadCohorts(); }
    catch (error) { const el = $(previewActive ? "preview-message" : "dashboard-message"); if (el) el.textContent = "Could not load the learning workspace: " + error.message; }
  });

  window.addEventListener("gk:portal-ready", async event => {
    const nextRole = event.detail?.role, nextUser = event.detail?.user;
    if (!nextUser || !["administrator", "mentor", "mentee"].includes(nextRole)) return;
    if (realUser?.id === nextUser.id && realRole === nextRole && getRoot() && !previewActive) return;
    db = window.GK_PORTAL_DB;
    if (!db) return;
    resetWorkspace();
    role = realRole = nextRole; user = realUser = nextUser; previewActive = false;
    if (!window.GK_CONTENT_INITIALISED) {
      window.GK_CONTENT_INITIALISED = true;
      db.auth.onAuthStateChange(event => {
        if (event === "SIGNED_OUT") { resetWorkspace(); user = realUser = null; role = realRole = null; previewActive = false; }
      });
    }
    try { await loadCohorts(); }
    catch (error) {const el=$("dashboard-message");if(el){el.textContent="Could not load cohorts: "+error.message;el.classList.add("error");}}
  });
})();
