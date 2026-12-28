
(() => {
  "use strict";

  const config = window.GK_PORTAL_CONFIG;
  const supabaseLibrary = window.supabase;

  const loginView = document.getElementById("login-view");
  const dashboardView = document.getElementById("dashboard-view");
  const loginForm = document.getElementById("login-form");
  const loginMessage = document.getElementById("login-message");
  const dashboardMessage = document.getElementById("dashboard-message");
  const loginButton = document.getElementById("login-button");
  const logoutButton = document.getElementById("logout-button");
  const passwordChangeView = document.getElementById("password-change-view");
  const passwordChangeForm = document.getElementById("password-change-form");
  const passwordChangeMessage = document.getElementById("password-change-message");
  const passwordChangeButton = document.getElementById("password-change-button");
  const passwordLogoutButton = document.getElementById("password-logout-button");
  let activeProfile = null;
  let profilePhoneLocked = false;
  let profilePhoneSaving = false;

  const setMessage = (element, message, isError = false) => {
    element.textContent = message;
    element.classList.toggle("error", isError);
  };

  if (!config || !config.supabaseUrl || !config.supabasePublishableKey) {
    setMessage(loginMessage, "Portal configuration is missing.", true);
    return;
  }

  if (!supabaseLibrary || !supabaseLibrary.createClient) {
    setMessage(
      loginMessage,
      "Unable to load the Supabase library. Check your internet connection.",
      true
    );
    return;
  }

  const db = supabaseLibrary.createClient(
    config.supabaseUrl,
    config.supabasePublishableKey
  );

  window.GK_PORTAL_DB = db;
  document.getElementById("year").textContent = new Date().getFullYear();

function showLogin() {
  loginView.classList.remove("hidden");
  dashboardView.classList.add("hidden");
  passwordChangeView.classList.add("hidden");
  document.getElementById("chat-widget")?.classList.add("hidden");
}

  function showDashboard() {
    loginView.classList.add("hidden");
    passwordChangeView.classList.add("hidden");
    dashboardView.classList.remove("hidden");
  }

  function showPasswordChange() {
    loginView.classList.add("hidden");
    dashboardView.classList.add("hidden");
    passwordChangeView.classList.remove("hidden");
    document.getElementById("chat-widget")?.classList.add("hidden");
  }

  async function loadAdminStatistics() {
    const statistics = [
      ["programmes", "programme-count"],
      ["cohorts", "cohort-count"],
      ["memberships", "mentee-count"],
      ["mentor_assignments", "mentor-count"]
    ];

    const results = await Promise.all(
      statistics.map(async ([table, elementId]) => {
        const element = document.getElementById(elementId);

        const { count, error } = await db
          .from(table)
          .select("*", { count: "exact", head: true });

        element.textContent = error ? "—" : count;
        return !error;
      })
    );

    if (results.some(result => !result)) {
      setMessage(
        dashboardMessage,
        "Some statistics could not be loaded. Check database access policies."
      );
    }
  }

  function createCohortCard(cohort) {
    const card = document.createElement("article");

    card.className = "learner-cohort-card";

    const title = document.createElement("h3");
    title.textContent = cohort.name || "Unnamed cohort";
    title.style.margin = "0 0 8px";

    const programme = document.createElement("p");
    const programmeData = cohort.programmes;
    const programmeName = Array.isArray(programmeData)
      ? programmeData[0]?.name
      : programmeData?.name;

    programme.textContent = `Programme: ${programmeName || "Not specified"}`;

    const dates = document.createElement("p");
    dates.textContent =
      `Dates: ${cohort.start_date || "Not set"} to ${cohort.end_date || "Not set"}`;

    const status = document.createElement("p");
    status.textContent = `Status: ${cohort.status || "Not specified"}`;

    [programme, dates, status].forEach(element => {
      element.style.margin = "6px 0";
    });

    const open = document.createElement("button");
    open.type = "button";open.className = "button-secondary";
    open.textContent = "Open learning workspace";
    open.addEventListener("click", () => openLearning("mentee", cohort.id));
    card.append(title, programme, dates, status, open);

    return card;
  }

  function openLearning(role, cohortId, groupId = "") {
    document.querySelector('[data-learner-view="' + role + '-learning"]')?.click();
    if (cohortId) window.dispatchEvent(new CustomEvent("gk:open-learning", {detail:{cohortId,groupId}}));
  }

  function renderCohorts(container, cohorts, emptyMessage) {
    container.replaceChildren();

    if (!cohorts.length) {
      container.textContent = emptyMessage;
      return;
    }

    cohorts.forEach(cohort => {
      container.appendChild(createCohortCard(cohort));
    });
  }

  function extractCohorts(rows) {
    return (rows || [])
      .map(row => {
        const cohort = row.cohorts;
        return Array.isArray(cohort) ? cohort[0] : cohort;
      })
      .filter(Boolean);
  }

  async function loadMentorCohorts(user) {
    const container = document.getElementById("mentor-cohorts");
    container.innerHTML = '<p class="muted">Loading your mentor workspace...</p>';
    const { data: groups, error } = await db.from("mentor_groups")
      .select("id,name,cohort_id,cohorts(id,name,status,start_date,end_date)")
      .eq("lead_mentor_id", user.id)
      .order("name");
    if (error) {
      console.error("Mentor group loading error:", error);
      container.textContent = "Unable to load your mentor workspace. Please try again.";
      setMessage(dashboardMessage, error.message, true);
      return;
    }

    const groupRows = groups || [];
    const groupIds = groupRows.map(group => group.id);
    const cohortIds = [...new Set(groupRows.map(group => group.cohort_id).filter(Boolean))];
    const [memberResult, sessionResult, lessonResult] = await Promise.all([
      groupIds.length
        ? db.from("mentor_group_memberships").select("group_id,mentee_id").in("group_id", groupIds)
        : Promise.resolve({ data: [], error: null }),
      cohortIds.length
        ? db.from("live_sessions").select("id,title,starts_at,ends_at,cohort_id,group_id,status").in("cohort_id", cohortIds).eq("status", "scheduled").gte("starts_at", new Date().toISOString()).order("starts_at").limit(20)
        : Promise.resolve({ data: [], error: null }),
      cohortIds.length
        ? db.from("lessons").select("id,cohort_id,group_id,status").in("cohort_id", cohortIds).eq("status", "published")
        : Promise.resolve({ data: [], error: null })
    ]);
    const failed = [memberResult, sessionResult, lessonResult].find(result => result.error);
    if (failed) {
      console.error("Mentor dashboard data error:", failed.error);
      setMessage(dashboardMessage, "Some mentor dashboard information could not be loaded: " + failed.error.message, true);
    }

    const members = memberResult.data || [];
    const visibleGroupIds = new Set(groupIds);
    const sessions = (sessionResult.data || []).filter(item => !item.group_id || visibleGroupIds.has(item.group_id)).slice(0, 8);
    const lessons = (lessonResult.data || []).filter(item => !item.group_id || visibleGroupIds.has(item.group_id));
    const menteeIds = [...new Set(members.map(row => row.mentee_id))];
    const peopleResult = menteeIds.length
      ? await db.from("profiles").select("id,full_name").in("id", menteeIds).order("full_name")
      : { data: [], error: null };
    if (peopleResult.error) console.warn("Mentee profile details unavailable:", peopleResult.error);
    const peopleById = new Map((peopleResult.data || []).map(p => [p.id,p]));
    // The chat directory already exposes names for the mentor's assigned, active
    // mentees. Use that narrowly scoped RPC if profile RLS hides those names.
    if (menteeIds.some(id => !peopleById.get(id)?.full_name)) {
      const directory = await db.rpc("list_portal_chat_options");
      if (!directory.error) for (const option of directory.data || []) {
        if (option.room_type !== "mentor" || !menteeIds.includes(option.peer_id) || peopleById.get(option.peer_id)?.full_name) continue;
        const label = String(option.label || "");
        const separator = label.lastIndexOf(" · ");
        const fullName = separator > 0 ? label.slice(0,separator) : label;
        if (fullName && fullName !== "Mentee") peopleById.set(option.peer_id,{id:option.peer_id,full_name:fullName});
      }
    }
    const people = menteeIds.map(id => peopleById.get(id)).filter(p => p?.full_name).sort((a,b)=>a.full_name.localeCompare(b.full_name));
    const totalMentees = menteeIds.length;
    const activeCohorts = new Set(groupRows.filter(group => { const cohort = Array.isArray(group.cohorts) ? group.cohorts[0] : group.cohorts; return cohort?.status === "active"; }).map(group => group.cohort_id)).size;

    container.innerHTML = `
      <div class="mentor-overview">
        <article class="mentor-metric"><span>My groups</span><strong>${groupRows.length}</strong></article>
        <article class="mentor-metric"><span>Assigned mentees</span><strong>${totalMentees}</strong></article>
        <article class="mentor-metric"><span>Active cohorts</span><strong>${activeCohorts}</strong></article>
        <article class="mentor-metric"><span>Lessons published</span><strong>${lessons.length}</strong></article>
      </div>
      <div class="mentor-section-grid">
        <section class="mentor-section-card">
          <h3>My mentor groups</h3>
          ${groupRows.length ? groupRows.map(group => {
            const cohort = Array.isArray(group.cohorts) ? group.cohorts[0] : group.cohorts;
            const count = members.filter(member => member.group_id === group.id).length;
            return `<div class="mentor-group-row"><div><strong>${escapeHTML(group.name)}</strong><small>${escapeHTML(cohort?.name || "Cohort not available")} · ${count} mentee${count === 1 ? "" : "s"}</small></div><div class="mentor-group-actions"><span class="badge">${escapeHTML(cohort?.status || "Assigned")}</span><button type="button" class="button-secondary" data-open-mentor-group="${escapeHTML(group.id)}">Open group</button></div></div>`;
          }).join("") : '<p class="mentor-empty">No mentor groups have been assigned to you yet.</p>'}
        </section>
        <section class="mentor-section-card">
          <h3>Upcoming live sessions</h3>
          ${sessions.length ? sessions.map(session => `<div class="mentor-session-row"><div><strong>${escapeHTML(session.title || "Live learning session")}</strong><small>${escapeHTML(session.starts_at ? new Date(session.starts_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) : "Date to be confirmed")}</small></div></div>`).join("") : '<p class="mentor-empty">No upcoming sessions are scheduled for your groups.</p>'}
        </section>
        <section class="mentor-section-card">
          <h3>My mentees</h3>
          ${people.length ? people.map(person => {
            const assignedGroups = groupRows.filter(group => members.some(member => member.group_id === group.id && member.mentee_id === person.id));
            return `<div class="mentor-mentee-row"><div><strong>${escapeHTML(person.full_name || "Academy mentee")}</strong><small>${escapeHTML(assignedGroups.map(group => group.name).join(", "))}</small></div></div>`;
          }).join("") : '<p class="mentor-empty">' + (totalMentees ? "Assigned mentee names are currently unavailable." : "No mentees have been assigned to your groups yet.") + '</p>'}
          ${people.length && people.length < totalMentees ? `<p class="mentor-empty">${totalMentees-people.length} assigned mentee profile(s) could not be displayed.</p>` : ""}
        </section>
        <section class="mentor-section-card">
          <h3>Mentor workspace</h3>
          <p class="muted">Manage lessons, resources, sessions and recordings for your assigned groups.</p>
          <button type="button" data-mentor-open-learning>Open learning workspace</button>
        </section>
      </div>`;
    container.querySelector("[data-mentor-open-learning]")?.addEventListener("click", () => {
      openLearning("mentor");
    });
    container.querySelectorAll("[data-open-mentor-group]").forEach(button => button.addEventListener("click", () => {
      const group = groupRows.find(g => g.id === button.dataset.openMentorGroup);
      if (group) openLearning("mentor",group.cohort_id,group.id);
    }));
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  async function loadMenteeCohorts(user) {
    const container = document.getElementById("mentee-cohorts");

    container.textContent = "Loading your learning cohorts...";

    const { data, error } = await db
      .from("memberships")
      .select(`
        cohorts (
          id,
          name,
          description,
          start_date,
          end_date,
          status,
          programmes ( name )
        )
      `)
      .eq("mentee_id", user.id)
      .eq("status", "active");

    if (error) {
      console.error("Mentee cohort loading error:", error);
      container.textContent = "Unable to load your learning cohorts. Please try again.";
      setMessage(dashboardMessage, error.message, true);
      return;
    }

    const cohorts = extractCohorts(data);

    renderCohorts(
      container,
      cohorts,
      "You are not currently enrolled in any learning cohorts."
    );
  }

  async function loadProfile(user) {
    const { data: profile, error } = await db
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();

    if (error || !profile) {
      showLogin();
      setMessage(
        loginMessage,
        "Your account profile could not be loaded. Contact the portal administrator.",
        true
      );
      return;
    }

    if (profile.account_status !== "active") {
      await window.GK_DISABLE_PUSH_ON_SIGNOUT?.();
      await db.auth.signOut();
      showLogin();
      setMessage(loginMessage, "This account is inactive. Contact the portal administrator.", true);
      return;
    }

    if (profile.must_change_password === true) {
      showPasswordChange();
      setMessage(passwordChangeMessage, "Please choose a new password to continue.");
      return;
    }

    const role = String(profile.role || "").toLowerCase();

    if (!["administrator", "mentor", "mentee"].includes(role)) {
      showLogin();
      setMessage(loginMessage, "Your account has an invalid portal role.", true);
      return;
    }

    document.getElementById("admin-menu-links").classList.toggle("hidden", role !== "administrator");
    const learnerLinks = document.getElementById("learner-menu-links");
    learnerLinks.classList.toggle("hidden", role === "administrator");
    learnerLinks.innerHTML = role === "mentor" || role === "mentee"
      ? '<button type="button" data-learner-view="' + role + '-dashboard">Dashboard</button><button type="button" data-learner-view="' + role + '-learning">Learning workspace</button><button type="button" data-learner-view="' + role + '-performance">' + (role === "mentor" ? "Performance" : "My progress") + '</button>' 
      : '';
    document.getElementById("admin-panel").classList.toggle("hidden", role !== "administrator");
    window.dispatchEvent(
      new CustomEvent("gk:portal-ready", { detail: { role, user } })
    );

    activeProfile = profile;
    document.getElementById("profile-name").textContent = profile.full_name || "Portal user";
    document.getElementById("profile-email").textContent = user.email || "";
    renderProfilePhone(user.user_metadata?.phone_number);
    setMessage(document.getElementById("profile-message"), "");
    const displayName = profile.full_name || user.email || "Portal user";

    document.getElementById("welcome-title").textContent =
      `Welcome, ${displayName}`;

    document.getElementById("user-summary").textContent =
      role.charAt(0).toUpperCase() + role.slice(1);

    document.getElementById("admin-panel").classList.add("hidden");
    document.getElementById("mentor-panel").classList.add("hidden");
    document.getElementById("mentee-panel").classList.add("hidden");

    setMessage(dashboardMessage, "");

    if (role === "administrator") {
      document.getElementById("admin-panel").classList.remove("hidden");
      await loadAdminStatistics();
    }

    if (role === "mentor") {
      document.getElementById("mentor-panel").classList.remove("hidden");
      await loadMentorCohorts(user);
    }

    if (role === "mentee") {
      document.getElementById("mentee-panel").classList.remove("hidden");
      await loadMenteeCohorts(user);
    }

    showDashboard();
  }

  passwordChangeForm.addEventListener("submit", async event => {
    event.preventDefault();

    const newPassword = document.getElementById("new-password").value;
    const confirmPassword = document.getElementById("confirm-password").value;

    if (newPassword.length < 10 || newPassword.length > 128) {
      setMessage(passwordChangeMessage, "Your password must contain between 10 and 128 characters.", true);
      return;
    }

    if (newPassword !== confirmPassword) {
      setMessage(passwordChangeMessage, "The passwords do not match.", true);
      return;
    }

    passwordChangeButton.disabled = true;
    passwordChangeButton.textContent = "Updating...";
    setMessage(passwordChangeMessage, "");

    try {
      const { error } = await db.functions.invoke("manage-portal-users", {
        body: {
          operation: "complete_password_change",
          password: newPassword
        }
      });

      if (error) throw error;

      passwordChangeForm.reset();

      const { data, error: userError } = await db.auth.getUser();

      if (userError || !data.user) {
        throw userError || new Error("Unable to verify your account.");
      }

      await loadProfile(data.user);
    } catch (error) {
      setMessage(
        passwordChangeMessage,
        error.message || "Password update failed. Please try again.",
        true
      );
    } finally {
      passwordChangeButton.disabled = false;
      passwordChangeButton.textContent = "Update password";
    }
  });

  passwordLogoutButton.addEventListener("click", async () => {
    await window.GK_DISABLE_PUSH_ON_SIGNOUT?.();
    const { error } = await db.auth.signOut();

    if (error) {
      setMessage(passwordChangeMessage, error.message, true);
      return;
    }

    passwordChangeForm.reset();
    showLogin();
    setMessage(loginMessage, "You have signed out.");
  });

  document.getElementById("topbar-chat")?.addEventListener("click", () => {
    document.getElementById("open-chats").click();
  });

  document.getElementById("menu-toggle").addEventListener("click", () => {
    const menu = document.getElementById("main-menu");
    const open = menu.classList.toggle("hidden") === false;
    document.getElementById("menu-toggle").setAttribute("aria-expanded", String(open));
  });
  document.getElementById("main-menu").addEventListener("click", event => {
    if (event.target.closest("button, a")) {
      document.getElementById("main-menu").classList.add("hidden");
      document.getElementById("menu-toggle").setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-learner-view]");
    if (!button) return;
    const view = button.dataset.learnerView;
    const prefix = view.startsWith("mentor-") ? "mentor" : "mentee";
    if (!["dashboard","learning","performance"].some(name => view === prefix + "-" + name)) return;
    for (const name of ["dashboard","learning","performance"]) {
      document.getElementById(prefix + "-" + name)?.classList.toggle("hidden", view !== prefix + "-" + name);
    }
    document.querySelectorAll("[data-learner-view]").forEach(item => item.classList.toggle("active", item.dataset.learnerView === view));
  });

  document.getElementById("profile-toggle").addEventListener("click", () => {
    const panel = document.getElementById("profile-panel");
    const open = panel.classList.toggle("hidden") === false;
    document.getElementById("profile-toggle").setAttribute("aria-expanded", String(open));
  });
  // The auth.users trigger is the authoritative lock; the UI mirrors its state.
  function isLockedProfilePhone(value) {
    return typeof value === "string" && value === value.trim() && /^[+][1-9][0-9]{6,14}$/.test(value);
  }

  function formatProfilePhone(countryCode, nationalNumber) {
    const code = countryCode.trim().replace(/^[+]/, "");
    const national = nationalNumber.trim().replace(/[ ()-]/g, "");
    if (!/^[1-9][0-9]{0,2}$/.test(code) || !/^[0-9]+$/.test(national)) return null;
    const formatted = "+" + code + national;
    return isLockedProfilePhone(formatted) ? formatted : null;
  }

  function renderProfilePhone(savedValue) {
    const code = document.getElementById("profile-country-code");
    const number = document.getElementById("profile-phone");
    const legacy = document.getElementById("profile-phone-legacy");
    const save = document.getElementById("profile-phone-save");
    const oldNumber = typeof savedValue === "string" ? savedValue.trim() : "";
    profilePhoneLocked = isLockedProfilePhone(savedValue);
    document.getElementById("profile-phone-entry").hidden = profilePhoneLocked;
    document.getElementById("profile-phone-hint").hidden = profilePhoneLocked;
    document.getElementById("profile-phone-locked").hidden = !profilePhoneLocked;
    document.getElementById("profile-phone-display").value = profilePhoneLocked ? savedValue : "";
    code.disabled = profilePhoneLocked;
    number.disabled = profilePhoneLocked;
    code.value = "";
    // Legacy local numbers can be completed once; never guess their country.
    number.value = !profilePhoneLocked && /^[0-9 ()-]+$/.test(oldNumber) ? oldNumber : "";
    legacy.hidden = profilePhoneLocked || !oldNumber;
    legacy.textContent = legacy.hidden ? "" : "Previous entry: " + oldNumber + ". Add the country code and confirm the full number.";
    save.hidden = profilePhoneLocked;
    save.disabled = profilePhoneLocked || profilePhoneSaving;
  }

  async function saveProfilePhone(event) {
    event.preventDefault();
    if (profilePhoneLocked || profilePhoneSaving || !activeProfile) return;
    const status = document.getElementById("profile-message");
    const save = document.getElementById("profile-phone-save");
    const phone_number = formatProfilePhone(
      document.getElementById("profile-country-code").value,
      document.getElementById("profile-phone").value
    );
    if (!phone_number) return setMessage(status, "Enter a valid country code and phone number (7–15 digits in total).", true);
    if (!window.confirm("Save " + phone_number + " permanently? You will not be able to edit it after saving.")) return;
    const accountId = activeProfile.id;
    profilePhoneSaving = true;
    save.disabled = true;
    save.textContent = "Saving…";
    setMessage(status, "");
    try {
      const { data, error } = await db.auth.updateUser({ data: { phone_number } });
      if (activeProfile?.id !== accountId) return;
      if (error) {
        // Another device may have saved the number first; read the current value.
        const { data: current } = await db.auth.getUser();
        if (activeProfile?.id !== accountId) return;
        if (current?.user?.id === accountId && isLockedProfilePhone(current.user.user_metadata?.phone_number)) {
          renderProfilePhone(current.user.user_metadata.phone_number);
          return setMessage(status, "Your phone number is already saved and locked.");
        }
        return setMessage(status, "Could not save your phone number. Please try again.", true);
      }
      if (data?.user?.id !== accountId || !isLockedProfilePhone(data.user.user_metadata?.phone_number)) {
        return setMessage(status, "Your phone number could not be confirmed. Refresh and check your profile.", true);
      }
      renderProfilePhone(data.user.user_metadata.phone_number);
      setMessage(status, "Phone number saved and locked.");
    } catch (_) {
      if (activeProfile?.id === accountId) setMessage(status, "Could not save your phone number. Please check your connection.", true);
    } finally {
      profilePhoneSaving = false;
      save.textContent = "Save and lock number";
      if (activeProfile?.id === accountId) save.disabled = profilePhoneLocked;
    }
  }

  document.getElementById("profile-form").addEventListener("submit", saveProfilePhone);
  document.getElementById("profile-password-form").addEventListener("submit", async event => {
    event.preventDefault();
    const password = document.getElementById("profile-new-password").value;
    const confirmPassword = document.getElementById("profile-confirm-password").value;
    const status = document.getElementById("profile-message");
    if (password.length < 10 || password.length > 128) return setMessage(status, "Use a password between 10 and 128 characters.", true);
    if (password !== confirmPassword) return setMessage(status, "The passwords do not match.", true);
    const { error } = await db.auth.updateUser({ password });
    if (error) return setMessage(status, error.message, true);
    event.target.reset(); setMessage(status, "Password updated successfully.");
  });
  loginForm.addEventListener("submit", async event => {
    event.preventDefault();

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    loginButton.disabled = true;
    loginButton.textContent = "Signing in...";
    setMessage(loginMessage, "");

    try {
      const { data, error } = await db.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      await loadProfile(data.user);
    } catch (error) {
      setMessage(loginMessage, error.message || "Sign-in failed.", true);
    } finally {
      loginButton.disabled = false;
      loginButton.textContent = "Sign in";
    }
  });

  logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;

    await window.GK_DISABLE_PUSH_ON_SIGNOUT?.();
    const { error } = await db.auth.signOut();

    logoutButton.disabled = false;

    if (error) {
      setMessage(dashboardMessage, error.message, true);
      return;
    }

    loginForm.reset();
    setMessage(loginMessage, "You have signed out successfully.");
    showLogin();
  });

  async function initialisePortal() {
    setMessage(loginMessage, "Checking your session...");

    const { data, error } = await db.auth.getSession();

    if (error) {
      setMessage(loginMessage, error.message, true);
      return;
    }

    if (data.session) {
      await loadProfile(data.session.user);
    } else {
      setMessage(loginMessage, "");
      showLogin();
    }
  }

  db.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      activeProfile = null;
      profilePhoneSaving = false;
      renderProfilePhone(null);
      window.dispatchEvent(new Event("gk:portal-signed-out"));
      showLogin();
    } else if (event === "USER_UPDATED" && activeProfile?.id === session?.user?.id &&
               isLockedProfilePhone(session?.user?.user_metadata?.phone_number)) {
      renderProfilePhone(session.user.user_metadata.phone_number);
    }
  });

  initialisePortal();
})();
