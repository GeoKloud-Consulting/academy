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
  let previewActive = false;
  let realRole = null;
  let realUser = null;
  let groups = [];
  let activeGroupId = "";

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
    return !previewActive && (role === "administrator" || (role === "mentor" && Boolean(activeGroupId)));
  }

  function getRoot() {
    return $("content-workspace");
  }

  function renderWorkspace() {
    const panel = previewActive
      ? $("admin-preview-workspace")
      : role === "administrator"
        ? $("admin-view-learning")
        : role === "mentor"
          ? $("mentor-learning")
          : $("mentee-learning");

    if (!panel) return;

    let root = $("content-workspace");

    if (!root) {
      root = document.createElement("section");
      root.id = "content-workspace";
      root.className = "content-workspace";
      panel.appendChild(root);
    }

    if (root.parentElement !== panel) panel.appendChild(root);

    root.innerHTML = `
      <div class="content-heading">
        <div>
          <h2>Learning workspace</h2>
          <p class="muted">
            Lessons, learning materials, live sessions and recordings.
          </p>
        </div>
      </div>

      ${groups.length ? `<div class="content-cohort-selector"><label for="content-group">Group</label><select id="content-group"><option value="">Select group</option>${role === "administrator" && !previewActive ? `<option value="shared">Shared cohort-wide content</option>` : ""}${groups.map(g => `<option value="${escapeHTML(g.id)}">${escapeHTML(g.name)}</option>`).join("")}</select></div>` : ""}
      <div class="content-cohort-selector">
        <label for="content-cohort">Select cohort</label>
        <select id="content-cohort">
          <option value="">Choose a cohort</option>
          ${cohorts.map(c => `
            <option value="${escapeHTML(c.id)}">
              ${escapeHTML(c.name)}
            </option>
          `).join("")}
        </select>
      </div>

      <p id="content-message" class="message" role="status"
        aria-live="polite"></p>

      <div id="content-sections" class="content-sections">
        <p class="empty-state">Select a cohort to access its learning workspace.</p>
      </div>
    `;

    $("content-group")?.addEventListener("change", async event => {
      activeGroupId = event.target.value === "shared" ? "" : event.target.value;
      if (activeCohortId) await loadCohortContent();
    });

    if ($("content-group") && activeGroupId) $("content-group").value = activeGroupId;
    $("content-cohort").addEventListener("change", async event => {
      activeCohortId = event.target.value;
      if (activeGroupId && !groups.some(g => g.id === activeGroupId && g.cohort_id === activeCohortId)) activeGroupId = groups.filter(g => g.cohort_id === activeCohortId).length === 1 ? groups.find(g => g.cohort_id === activeCohortId).id : "";
      editingLessonId = null;

      if (activeCohortId) {
        await loadCohortContent();
      } else {
        $("content-sections").innerHTML =
          '<p class="empty-state">Select a cohort to continue.</p>';
      }
    });

    if (groups.length === 1) activeGroupId = groups[0].id;
    if ($("content-group") && activeGroupId) $("content-group").value = activeGroupId;
    if (previewActive && cohorts.length === 1) { $("content-cohort").value = cohorts[0].id; activeCohortId = cohorts[0].id; }
    if (cohorts.length === 1) {
      $("content-cohort").value = cohorts[0].id;
      activeCohortId = cohorts[0].id;
      loadCohortContent();
    }
  }

  async function loadCohorts() {
    if (previewActive) {
      const [cohortResult, groupResult] = await Promise.all([
        db.from("cohorts").select("id,name,status,programmes(name)")
          .eq("id", window.GK_PREVIEW_CONTEXT.cohortId).single(),
        db.from("mentor_groups").select("id,cohort_id,name,lead_mentor_id")
          .eq("id", window.GK_PREVIEW_CONTEXT.groupId).single()
      ]);
      if (cohortResult.error) throw cohortResult.error;
      if (groupResult.error) throw groupResult.error;
      if (groupResult.data.cohort_id !== cohortResult.data.id) {
        throw new Error("The selected preview group does not belong to the selected cohort.");
      }
      cohorts = [cohortResult.data];
      groups = [groupResult.data];
      activeGroupId = groupResult.data.id;
      renderWorkspace();
      return;
    }
    let result;

    if (role === "administrator") {
      result = await db
        .from("cohorts")
        .select("id,name,status,programmes(name)")
        .neq("status", "archived")
        .order("created_at", { ascending: false });
    } else if (role === "mentor") {
      result = await db
        .from("mentor_groups")
        .select("id,cohort_id,name,lead_mentor_id,cohorts(id,name,status,programmes(name))")
        .eq("lead_mentor_id", user.id);
    } else {
      result = await db
        .from("memberships")
        .select("cohorts(id,name,status,programmes(name))")
        .eq("mentee_id", user.id)
        .eq("status", "active");
    }

    if (result.error) throw result.error;

    if (role === "administrator") {
      cohorts = result.data || [];
      const groupResult = await db.from("mentor_groups").select("id,cohort_id,name,lead_mentor_id").in("cohort_id", cohorts.map(c => c.id));
      if (groupResult.error) throw groupResult.error;
      groups = groupResult.data || [];
    } else if (role === "mentor") {
      const rows = result.data || [];
      groups = rows.map(g => ({id:g.id,cohort_id:g.cohort_id,name:g.name,lead_mentor_id:g.lead_mentor_id}));
      cohorts = rows.map(row => Array.isArray(row.cohorts) ? row.cohorts[0] : row.cohorts).filter(Boolean)
        .filter((cohort,index,self)=>self.findIndex(x=>x.id===cohort.id)===index);
      if (groups.length === 1) activeGroupId = groups[0].id;
    } else {
      cohorts = (result.data || []).map(row => Array.isArray(row.cohorts) ? row.cohorts[0] : row.cohorts).filter(Boolean);
      const cohortIds = cohorts.map(c => c.id);
      const groupResult = await db.from("mentor_group_memberships")
        .select("group_id,cohort_id,mentor_groups(id,name,lead_mentor_id)")
        .eq("mentee_id", user.id);
      if (groupResult.error) throw groupResult.error;
      groups = (groupResult.data || []).map(x => Array.isArray(x.mentor_groups) ? x.mentor_groups[0] : x.mentor_groups).filter(Boolean)
        .filter(g => cohortIds.includes(g.cohort_id));
      if (groups.length === 1) activeGroupId = groups[0].id;
    }

    renderWorkspace();
  }

  async function loadCohortContent() {
    const container = $("content-sections");
    if (!container) return;

    container.innerHTML = '<p class="muted">Loading learning content...</p>';
    setMessage("");

    try {
      const [lessonResult, resourceResult, sessionResult] =
        await Promise.all([
          db.from("lessons")
            .select("*")
            .eq("cohort_id", activeCohortId)
            .or(activeGroupId ? `group_id.is.null,group_id.eq.${activeGroupId}` : "group_id.is.null")
            .order("sort_order", { ascending: true }),

          db.from("learning_resources")
            .select("*")
            .eq("cohort_id", activeCohortId)
            .or(activeGroupId ? `group_id.is.null,group_id.eq.${activeGroupId}` : "group_id.is.null")
            .order("created_at", { ascending: false }),

          db.from("live_sessions")
            .select("*")
            .eq("cohort_id", activeCohortId)
            .or(activeGroupId ? `group_id.is.null,group_id.eq.${activeGroupId}` : "group_id.is.null")
            .order("starts_at", { ascending: true })
        ]);

      if (lessonResult.error) throw lessonResult.error;
      if (resourceResult.error) throw resourceResult.error;
      if (sessionResult.error) throw sessionResult.error;

      lessons = lessonResult.data || [];
      resources = resourceResult.data || [];
      sessions = sessionResult.data || [];

      const sessionIds = sessions.map(s => s.id);

      if (sessionIds.length) {
        const recordingResult = await db
          .from("recordings")
          .select("*")
          .in("session_id", sessionIds)
          .order("created_at", { ascending: false });

        if (recordingResult.error) throw recordingResult.error;
        recordings = recordingResult.data || [];
      } else {
        recordings = [];
      }

      renderContent();
    } catch (error) {
      container.innerHTML =
        '<p class="empty-state">Could not load this cohort\'s learning content.</p>';
      setMessage(error.message, true);
    }
  }

  function renderContent() {
    const container = $("content-sections");
    const manager = isManager();

    container.innerHTML = `
      ${role === "mentor" && !previewActive && !activeGroupId ? '<p class="panel-note">Select one of your mentor groups above to publish or manage group-specific learning content.</p>' : ""}
      ${manager ? renderLessonForm() : ""}
      <section class="content-section">
        <h3>Lessons</h3>
        <div class="content-record-list">
          ${lessons.length
            ? [...new Set(lessons.map(l => Number(l.week_number || 1)))].sort((a,b) => a-b).map(week => `
                <section class="lesson-week">
                  <h4>Week ${week}</h4>
                  ${lessons.filter(l => Number(l.week_number || 1) === week).map(renderLesson).join("")}
                </section>
              `).join("")
            : '<p class="empty-state">No lessons are available yet.</p>'}
        </div>
      </section>

      ${manager ? renderResourceForm() : ""}
      <section class="content-section">
        <h3>Learning resources</h3>
        <div class="content-record-list">
          ${resources.length
            ? resources.map(renderResource).join("")
            : '<p class="empty-state">No learning resources are available.</p>'}
        </div>
      </section>

      ${manager ? renderSessionForm() : ""}
      <section class="content-section">
        <h3>Live sessions</h3>
        <div class="content-record-list">
          ${sessions.length
            ? sessions.map(renderSession).join("")
            : '<p class="empty-state">No live sessions have been scheduled.</p>'}
        </div>
      </section>
    `;

    bindContentEvents();
  }

  function renderLessonForm() {
    const lesson = lessons.find(l => l.id === editingLessonId);

    return `
      <section class="content-section">
        <h3>${lesson ? "Edit lesson" : "Create a lesson"}</h3>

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
            <span class="content-status">${escapeHTML(lesson.status)}</span>
          </div>
          ${isManager() ? `
            <button type="button" class="button-secondary"
              data-edit-lesson="${escapeHTML(lesson.id)}">Edit</button>
          ` : ""}
        </div>
        <p class="content-status">Week ${escapeHTML(lesson.week_number ?? 1)}</p>
        <div class="lesson-body">${escapeHTML(lesson.content || "")}</div>
        ${lesson.weekly_task ? `<div class="panel-note"><strong>Task for the week</strong><p>${escapeHTML(lesson.weekly_task)}</p></div>` : ""}
      </article>
    `;
  }

  function renderResourceForm() {
    return `
      <section class="content-section">
        <h3>Add a learning resource</h3>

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
    return `
      <section class="content-section">
        <h3>Schedule a live session</h3>

        <form id="session-form" class="content-form">
          <p class="muted">All session times use Africa/Lagos (WAT, UTC+1).</p>
          <label for="session-title">Session title</label>
          <input id="session-title" required maxlength="200">

          <div class="form-grid">
            <div>
              <label for="session-start">Start date and time</label>
              <input id="session-start" type="datetime-local" required>
            </div>
            <div>
              <label for="session-end">End date and time</label>
              <input id="session-end" type="datetime-local" required>
            </div>
          </div>

          <label for="session-platform">Meeting platform</label>
          <select id="session-platform">
            <option value="Google Meet">Google Meet</option>
            <option value="Zoom">Zoom</option>
            <option value="Other">Other</option>
          </select>

          <div id="session-password-field">
            <label for="session-password">Meeting password (optional)</label>
            <input id="session-password" type="text" autocomplete="off">
          </div>

          <label for="session-url">Meeting link (HTTPS)</label>
          <input id="session-url" type="url" placeholder="https://" required>

          <button type="submit">Schedule session</button>
        </form>
      </section>
    `;
  }

  function renderSession(session) {
    const sessionRecordings = recordings.filter(
      r => r.session_id === session.id
    );

    return `
      <article class="content-record">
        <h4>${escapeHTML(session.title)}</h4>
        <p><strong>Starts (Africa/Lagos):</strong> ${escapeHTML(
          new Date(session.starts_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })
        )}</p>
        <p><strong>Ends (Africa/Lagos):</strong> ${escapeHTML(
          new Date(session.ends_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })
        )}</p>
        <p><strong>Status:</strong> ${escapeHTML(session.status)}</p>

        ${session.meeting_platform ? `
          <p><strong>Platform:</strong> ${escapeHTML(session.meeting_platform)}</p>
        ` : ""}

        ${session.meeting_password ? `
          <p class="access-code">
            <strong>Meeting passcode:</strong>
            <code>${escapeHTML(session.meeting_password)}</code>
          </p>
        ` : ""}

        ${session.status === "scheduled" && session.meeting_url ? `
          <a href="${escapeHTML(session.meeting_url)}"
            target="_blank" rel="noopener noreferrer">
            Join ${escapeHTML(session.meeting_platform || "meeting")}
          </a>
        ` : ""}

        ${sessionRecordings.length ? `
          <div class="session-recordings">
            <strong>Recordings</strong>
            ${sessionRecordings.map(r => `
              <div class="recording-item">
                <button type="button" class="button-secondary"
                  data-open-recording="${escapeHTML(r.id)}">
                  ${escapeHTML(r.title)}
                </button>
                ${r.access_password ? `
                  <p class="access-code">
                    <strong>Recording password:</strong>
                    <code>${escapeHTML(r.access_password)}</code>
                  </p>
                ` : ""}
              </div>
            `).join("")}
          </div>
        ` : ""}

        ${isManager() ? `
          <form class="recording-form content-form"
            data-recording-session="${escapeHTML(session.id)}">
            <h4>Add a recording</h4>

            <label>Recording title</label>
            <input name="title" required maxlength="200">

            <label>Recording type</label>
            <select name="type">
              <option value="link">External link</option>
              <option value="file">Upload file</option>
            </select>

            <div class="recording-link-field">
              <label>Recording URL (HTTPS)</label>
              <input name="url" type="url" placeholder="https://">

              <label>Recording password (optional)</label>
              <input name="password" type="text" autocomplete="off">
            </div>

            <div class="recording-file-field hidden">
              <label>Recording file</label>
              <input name="file" type="file">
            </div>

            <button type="submit">Add recording</button>
          </form>
        ` : ""}
      </article>
    `;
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
        editingLessonId = button.dataset.editLesson;
        renderContent();
        $("lesson-form")?.scrollIntoView({ behavior: "smooth" });
      });
    });

    const resourceType = $("resource-type");
    if (resourceType) {
      resourceType.addEventListener("change", () => {
        $("resource-link-field").classList.toggle(
          "hidden", resourceType.value !== "link"
        );
        $("resource-file-field").classList.toggle(
          "hidden", resourceType.value !== "file"
        );
      });
      $("resource-form").addEventListener("submit", saveResource);
    }

    $("session-form")?.addEventListener("submit", saveSession);
    $("session-form")?.addEventListener("submit", saveSession);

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

    if (!isManager()) return;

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

      editingLessonId = null;
      await loadCohortContent();
      setMessage(existing ? "Lesson updated." : "Lesson created.");
    } catch (error) {
      setMessage("Lesson could not be saved: " + error.message, true);
    }
  }

  async function uploadFile(file) {
    if (!file) throw new Error("Please select a file.");

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${activeCohortId}/${activeGroupId ? `groups/${activeGroupId}/` : ""}${crypto.randomUUID()}-${safeName}`;

    const { error } = await db.storage
      .from("learning-content")
      .upload(path, file, { upsert: false });

    if (error) throw error;

    return path;
  }

  async function saveResource(event) {
    event.preventDefault();

    const file = $("resource-file").files[0];
    const rawUrls = $("resource-urls")?.value || "";

    try {
      let storagePath = null;
      let externalUrl = null;
      let links = [];

      links = rawUrls.split(/\r?\n/).map(url => url.trim()).filter(Boolean);
      if (!file && !links.length) throw new Error("Upload a PDF, add at least one link, or provide both.");
      if (file && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) throw new Error("Only PDF files are accepted for learning resources.");
      if (links.length > 5) throw new Error("A resource can contain a maximum of five links.");
      links.forEach(validateHttpsUrl);
      if (file) storagePath = await uploadFile(file);
      externalUrl = links[0] || null;

      const payload = {
        cohort_id: activeCohortId,
        group_id: activeGroupId || null,
        lesson_id: $("resource-lesson").value,
        title: $("resource-title").value.trim(),
        description: $("resource-description").value.trim() || null,
        resource_type: storagePath ? "file" : "link",
        storage_path: storagePath,
        external_url: externalUrl,
        links,
        is_published: true,
        created_by: user.id
      };

      if (!payload.title) throw new Error("Enter a resource title.");

      const { error } = await db.from("learning_resources").insert(payload);
      if (error) throw error;

      await loadCohortContent();
      setMessage("Learning resource added.");
    } catch (error) {
      setMessage("Resource could not be saved: " + error.message, true);
    }
  }

  async function saveSession(event) {
    event.preventDefault();

    const start = new Date($("session-start").value + ":00+01:00");
    const end = new Date($("session-end").value + ":00+01:00");
    const url = $("session-url").value.trim();
    const platform = $("session-platform").value;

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
        status: "scheduled",
        created_by: user.id
      };

      if (!payload.title) throw new Error("Enter a session title.");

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
      if (conflicts?.length) {
        throw new Error("This group already has a scheduled session during that time. Choose another time.");
      }

      const { error } = await db.from("live_sessions").insert(payload);
      if (error) throw error;

      await loadCohortContent();
      setMessage("Live session scheduled.");
    } catch (error) {
      setMessage("Session could not be scheduled: " + error.message, true);
    }
  }

  async function saveRecording(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const sessionId = form.dataset.recordingSession;
    const type = form.querySelector('[name="type"]').value;
    const title = form.querySelector('[name="title"]').value.trim();
    const url = form.querySelector('[name="url"]').value.trim();
    const password = form.querySelector('[name="password"]')?.value.trim() || "";
    const file = form.querySelector('[name="file"]').files[0];

    try {
      let storagePath = null;
      let externalUrl = null;

      if (type === "file") {
        if (!file) throw new Error("Select a recording file.");
        storagePath = await uploadFile(file);
      } else {
        validateHttpsUrl(url);
        externalUrl = url;
      }

      if (!title) throw new Error("Enter a recording title.");

      const { error } = await db.from("recordings").insert({
        session_id: sessionId,
        title,
        recording_type: type,
        storage_path: storagePath,
        external_url: externalUrl,
        access_password: type === "link" ? (password || null) : null,
        is_published: true,
        created_by: user.id
      });

      if (error) throw error;

      await loadCohortContent();
      setMessage("Recording added.");
    } catch (error) {
      setMessage("Recording could not be saved: " + error.message, true);
    }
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

  window.addEventListener("gk:admin-preview-change", async event => {
    const detail = event.detail || {};
    if (!detail.active) {
      previewActive = false;
      role = realRole;
      user = realUser;
      groups = [];
      cohorts = [];
      activeCohortId = "";
      activeGroupId = "";
      const host = $("admin-preview-workspace");
      if (host) host.replaceChildren();
      try { await loadCohorts(); }
      catch (error) { const el = $("dashboard-message"); if (el) { el.textContent = "Could not restore the administrator learning workspace: " + error.message; el.classList.add("error"); } }
      return;
    }
    previewActive = true;
    role = detail.role;
    user = detail.user;
    window.GK_PREVIEW_CONTEXT = { ...detail, cohortName: detail.cohortName };
    db = window.GK_PORTAL_DB;
    try { await loadCohorts(); } catch (error) { const el = $("preview-message"); if (el) el.textContent = "Preview could not load: " + error.message; }
  });

  window.addEventListener("gk:portal-ready", async event => {
    if (window.GK_CONTENT_INITIALISED) return;

    db = window.GK_PORTAL_DB;
    role = event.detail?.role;
    user = event.detail?.user;
    realRole = role;
    realUser = user;

    if (!db || !user ||
        !["administrator", "mentor", "mentee"].includes(role)) return;

    window.GK_CONTENT_INITIALISED = true;

    try {
      await loadCohorts();
    } catch (error) {
      setMessage("Could not load cohorts: " + error.message, true);
    }
  });
})();
