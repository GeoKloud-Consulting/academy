(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const installButtons = [...document.querySelectorAll("[data-install-app]")];
  const standaloneMedia = window.matchMedia("(display-mode: standalone)");
  const dialog = $("pwa-install-dialog");
  const installStatus = $("pwa-install-status");
  const mobileNav = $("pwa-mobile-nav");
  let installPrompt = null;
  let installedThisSession = false;
  let role = null;

  const isStandalone = () => standaloneMedia.matches || navigator.standalone === true;
  function syncInstallButtons() {
    for (const button of installButtons) button.hidden = isStandalone() || installedThisSession;
  }

  function closeHelp() {
    if (dialog?.open && typeof dialog.close === "function") dialog.close();
    else dialog?.removeAttribute("open");
  }

  function showHelp() {
    if (!dialog) return;
    if (installStatus) installStatus.textContent = "";
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
      $("pwa-close-install")?.focus();
    }
  }

  async function installApp() {
    if (isStandalone() || installedThisSession) return;
    if (!installPrompt) {
      showHelp();
      return;
    }
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      const result = await prompt.userChoice;
      if (result?.outcome === "accepted") {
        // The appinstalled event, not the prompt result, confirms installation.
        if (installStatus) installStatus.textContent = "Follow your device’s installation instructions.";
      }
    } catch (_) {
      showHelp();
    }
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
    syncInstallButtons();
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    installedThisSession = true;
    syncInstallButtons();
    closeHelp();
  });
  if (standaloneMedia.addEventListener) standaloneMedia.addEventListener("change", syncInstallButtons);
  else standaloneMedia.addListener?.(syncInstallButtons);
  installButtons.forEach(button => button.addEventListener("click", installApp));
  $("pwa-close-install")?.addEventListener("click", closeHelp);
  syncInstallButtons();

  function syncConnection() {
    const notice = $("pwa-offline-notice");
    if (notice) notice.hidden = navigator.onLine !== false;
  }
  window.addEventListener("online", syncConnection);
  window.addEventListener("offline", syncConnection);
  syncConnection();

  // Navigation delegates to the existing role-aware portal. It never changes
  // permissions, impersonates a user, or creates a parallel workspace.
  const visible = id => {
    const node = $(id);
    return Boolean(node && !node.classList.contains("hidden"));
  };

  function syncMobileNav() {
    if (!mobileNav) return;
    const show = Boolean(role) && visible("dashboard-view");
    mobileNav.hidden = !show;
    if (!show) return;
    let active = "";
    if (visible("chat-panel")) active = "chats";
    else if (visible("main-menu")) active = "menu";
    else if (role === "administrator") {
      const current = document.querySelector("#admin-panel .admin-view:not(.hidden)");
      active = current?.id === "admin-view-learning" ? "learn" :
        current?.id === "admin-view-dashboard" ? "home" : "menu";
    } else active = visible(role + "-learning") ? "learn" : "home";
    for (const button of mobileNav.querySelectorAll("[data-pwa-nav]")) {
      const selected = button.dataset.pwaNav === active;
      button.classList.toggle("is-current", selected);
      if (selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }

  function closeMenuIfOpen() {
    if (visible("main-menu")) $("menu-toggle")?.click();
  }

  function navigate(action) {
    if (!role || !visible("dashboard-view")) return;
    if (action === "chats") {
      closeMenuIfOpen();
      $("open-chats")?.click();
    } else if (action === "menu") {
      window.scrollTo({top:0,behavior:"auto"});
      $("menu-toggle")?.click();
    } else if (action === "home" || action === "learn") {
      closeMenuIfOpen();
      const learnerView = role + (action === "home" ? "-dashboard" : "-learning");
      const selector = role === "administrator"
        ? '#admin-menu-links [data-admin-view="' + (action === "home" ? "dashboard" : "learning") + '"]'
        : '#' + role + '-panel [data-learner-view="' + learnerView + '"]';
      document.querySelector(selector)?.click();
      window.scrollTo({top:0,behavior:"auto"});
    }
    syncMobileNav();
  }
  mobileNav?.addEventListener("click", event => {
    const button = event.target.closest("[data-pwa-nav]");
    if (button) navigate(button.dataset.pwaNav);
  });
  window.addEventListener("gk:portal-ready", event => {
    const nextRole = event.detail?.role;
    role = ["administrator", "mentor", "mentee"].includes(nextRole) ? nextRole : null;
    syncMobileNav();
  });

  // Keep the bottom navigation synchronized when the existing dashboard,
  // learner navigation, quick links or chat buttons are used.
  const observer = new MutationObserver(syncMobileNav);
  for (const id of ["dashboard-view","main-menu","chat-panel","mentor-dashboard","mentor-learning","mentee-dashboard","mentee-learning","admin-view-dashboard","admin-view-learning","admin-view-programmes","admin-view-cohorts","admin-view-users","admin-view-groups"]) {
    const node = $(id);
    if (node) observer.observe(node,{attributes:true,attributeFilter:["class"]});
  }
  syncMobileNav();

  if (window.isSecureContext && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/portal/sw.js", {
      scope: "/portal/",
      updateViaCache: "none"
    }).catch(() => console.warn("GeoKloud Academy offline support is not available in this browser."));
  }
})();
