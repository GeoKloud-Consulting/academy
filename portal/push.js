(() => {
  "use strict";
  const button = document.getElementById("chat-push-toggle");
  const status = document.getElementById("chat-push-status");
  if (!button || !status) return;

  let userId = null, generation = 0, busy = false, registration = null;
  let publicKey = null, subscription = null, owned = false;
  const supported = () => window.isSecureContext && "Notification" in window &&
    "PushManager" in window && "serviceWorker" in navigator;
  const deadline = (task, ms = 8000) => {
    let timer;
    return Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
    })]).finally(() => clearTimeout(timer));
  };
  async function rpc(name, args = {}) {
    const result = await deadline(window.GK_PORTAL_DB.rpc(name, args));
    if (result.error) throw new Error("request_failed");
    return result.data;
  }
  function render(message) {
    button.textContent = owned ? "Disable device alerts" : "Enable device alerts";
    button.disabled = busy || !userId || (!owned && (!publicKey || !registration ||
      !supported() || Notification.permission === "denied"));
    button.setAttribute("aria-pressed", String(owned));
    if (message !== undefined) status.textContent = message;
  }
  function reset() {
    generation++;
    busy = false; registration = null; publicKey = null; subscription = null; owned = false;
    render("Sign in to manage device alerts.");
  }
  async function getRegistration() {
    return await deadline(navigator.serviceWorker.ready);
  }
  function decodeKey(key) {
    const base64 = key.padEnd(Math.ceil(key.length / 4) * 4, "=")
      .replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  }
  async function refresh() {
    const version = ++generation;
    busy = true; publicKey = null; owned = false; subscription = null; registration = null;
    render("Checking device alerts…");
    if (!userId || !supported()) {
      busy = false;
      render("Device alerts need a supported browser. On iPhone or iPad, install the web app on your Home Screen first.");
      return;
    }
    try {
      const reg = await getRegistration();
      const [config, sub] = await Promise.all([rpc("get_chat_push_configuration"), reg.pushManager.getSubscription()]);
      const isOwned = sub ? await rpc("get_chat_push_device", {p_endpoint: sub.endpoint}) : false;
      if (version !== generation) return;
      registration = reg; subscription = sub; owned = isOwned === true;
      publicKey = /^B[A-Za-z0-9_-]{86}$/.test(config?.[0]?.public_key || "") ? config[0].public_key : null;
      busy = false;
      if (owned) render(publicKey ? "Device alerts are enabled. Signing out disables them on this device." : "Device registered; alerts are currently paused. You can still disable them.");
      else if (!publicKey) render("Device alerts are not available for your account yet.");
      else if (Notification.permission === "denied") render("Notifications are blocked. Allow them in your browser or device settings, then reopen the app.");
      else render("Get chat alerts even when the portal is closed. Optional, for this device only.");
    } catch {
      if (version !== generation) return;
      busy = false; render("Could not check device alerts. Reopen the portal while online.");
    }
  }
  async function remove(sub, removeServer) {
    if (!sub) return;
    // Invalidate the browser endpoint even if the server is unreachable.
    const results = await Promise.allSettled([
      deadline(sub.unsubscribe()),
      removeServer ? rpc("disable_chat_push_device", {p_endpoint: sub.endpoint}) : Promise.resolve(true)
    ]);
    if (results[0].status === "rejected" || results[1].status === "rejected") throw new Error("cleanup_incomplete");
  }
  button.addEventListener("click", async () => {
    if (busy || !userId || !registration) return;
    const version = generation, reg = registration, key = publicKey;
    busy = true; render("Updating device alerts…");
    let created = null;
    try {
      if (owned) {
        await remove(subscription, true);
        if (version !== generation) return;
        subscription = null; owned = false; busy = false;
        render("Device alerts are off. Email settings are unchanged.");
        return;
      }
      if (!key) throw new Error("unavailable");
      // Permission must be requested from the user's click, not on sign-in.
      const permission = await Notification.requestPermission();
      if (version !== generation) return;
      if (permission !== "granted") {
        busy = false; render("Notifications were not enabled."); return;
      }
      const previous = await reg.pushManager.getSubscription();
      if (version !== generation) return;
      // Never transfer another account's subscription to this account.
      if (previous) await remove(previous, false);
      if (version !== generation) return;
      created = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: decodeKey(key)});
      if (version !== generation) { await remove(created, false); return; }
      const info = created.toJSON();
      await rpc("register_chat_push_device", {p_endpoint: created.endpoint,
        p_p256dh: info.keys?.p256dh, p_auth: info.keys?.auth, p_public_key: key});
      if (version !== generation) { await remove(created, false); return; }
      subscription = created; owned = true; busy = false;
      render("Device alerts enabled. You can turn them off here at any time.");
    } catch {
      if (created) await remove(created, false).catch(() => {});
      if (version !== generation) return;
      busy = false;
      await refresh();
      if (userId && !owned) render("Could not update device alerts. Check your connection and try again.");
    }
  });

  // Explicit sign-out revokes both the server registration and the local
  // subscription, without disabling any other device or email preference.
  window.GK_DISABLE_PUSH_ON_SIGNOUT = async () => {
    userId = null; reset();
    if (!supported()) return;
    try {
      const reg = await deadline(navigator.serviceWorker.getRegistration("/portal/"), 2000);
      if (!reg) return;
      const sub = await deadline(reg.pushManager.getSubscription(), 2000);
      await remove(sub, true);
      // Clear already displayed Academy notifications on this device.
      const notifications = await reg.getNotifications();
      for (const note of notifications) if (note.tag.startsWith("gk-push-")) note.close();
    } catch {
      // Sign-out still succeeds if the network is unavailable. The browser
      // unsubscribe is attempted independently of the server request.
    }
  };
  window.addEventListener("gk:portal-ready", event => {
    const id = event.detail?.user?.id;
    if (!id) return;
    userId = id; void refresh();
  });
  window.addEventListener("gk:portal-signed-out", () => {
    // Also handle auth expiry / sign-out in another tab. Do not call an
    // authenticated RPC inside the Supabase auth state-change callback.
    userId = null; reset();
    if (!supported()) return;
    void navigator.serviceWorker.getRegistration("/portal/").then(async reg => {
      if (!reg || userId) return;
      const sub = await reg.pushManager.getSubscription();
      if (sub && !userId) await sub.unsubscribe();
      if (!userId) for (const note of await reg.getNotifications()) {
        if (note.tag.startsWith("gk-push-")) note.close();
      }
    }).catch(() => {});
  });
})();
