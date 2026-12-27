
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

    Object.assign(card.style, {
      padding: "16px",
      marginBottom: "14px",
      border: "1px solid #e2e8f0",
      borderRadius: "10px",
      background: "#ffffff"
    });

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

    card.append(title, programme, dates, status);

    return card;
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
    container.textContent = "Loading your mentor groups...";
    const { data, error } = await db.from("mentor_groups")
      .select("id,name,cohort_id,cohorts(id,name,description,start_date,end_date,status,programmes(name))")
      .eq("lead_mentor_id", user.id);
    if (error) {
      console.error("Mentor group loading error:", error);
      container.textContent = "Unable to load your mentor groups. Please try again.";
      setMessage(dashboardMessage, error.message, true);
      return;
    }
    const rows = data || [];
    if (!rows.length) {
      container.textContent = "No mentor groups have been assigned to you yet.";
      return;
    }
    const unique = rows.map(row => Array.isArray(row.cohorts) ? row.cohorts[0] : row.cohorts)
      .filter(Boolean).filter((item,index,self)=>self.findIndex(x=>x.id===item.id)===index);
    renderCohorts(container, unique, "No cohorts are linked to your groups.");
    const list = document.createElement("div");
    list.className = "record-list";
    rows.forEach(row => {
      const item = document.createElement("article");
      item.className = "record-item";
      const cohort = Array.isArray(row.cohorts) ? row.cohorts[0] : row.cohorts;
      item.textContent = row.name + " · " + (cohort?.name || "Cohort");
      list.appendChild(item);
    });
    container.appendChild(list);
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
      ? '<a href="#' + (role === "mentor" ? 'mentor-panel' : 'mentee-panel') + '">Your workspace</a>'
      : '';
    document.getElementById("admin-panel").classList.toggle("hidden", role !== "administrator");
    window.dispatchEvent(
      new CustomEvent("gk:portal-ready", { detail: { role, user } })
    );

    activeProfile = profile;
    document.getElementById("profile-name").textContent = profile.full_name || "Portal user";
    document.getElementById("profile-email").textContent = user.email || "";
    document.getElementById("profile-phone").value = user.user_metadata?.phone_number || "";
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
    const { error } = await db.auth.signOut();

    if (error) {
      setMessage(passwordChangeMessage, error.message, true);
      return;
    }

    passwordChangeForm.reset();
    showLogin();
    setMessage(loginMessage, "You have signed out.");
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
    const dashboard = document.getElementById(prefix + "-dashboard");
    const learning = document.getElementById(prefix + "-learning");
    if (!dashboard || !learning) return;
    const showLearning = view.endsWith("-learning");
    dashboard.classList.toggle("hidden", showLearning);
    learning.classList.toggle("hidden", !showLearning);
    document.querySelectorAll("#" + prefix + "-panel [data-learner-view]").forEach(item => item.classList.toggle("active", item === button));
  });

  document.getElementById("profile-toggle").addEventListener("click", () => {
    const panel = document.getElementById("profile-panel");
    const open = panel.classList.toggle("hidden") === false;
    document.getElementById("profile-toggle").setAttribute("aria-expanded", String(open));
  });
  document.getElementById("profile-form").addEventListener("submit", async event => {
    event.preventDefault();
    const phone_number = document.getElementById("profile-phone").value.trim();
    const status = document.getElementById("profile-message");
    const { error } = await db.auth.updateUser({ data: { phone_number } });
    setMessage(status, error ? error.message : "Profile updated.");
  });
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

  db.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") {
      showLogin();
    }
  });

  initialisePortal();
})();
