# GeoKloud Academy installable web app

The Academy portal remains the same website and Supabase application. Its
manifest, app icons, installation controls and scoped service worker make the
portal installable on supported browsers, without an app-store account.

## Validate on a preview deployment

1. Pull the feature branch and wait for its existing web preview to deploy.
2. Open the preview's `/portal/` path over HTTPS and hard refresh once.
3. In Chrome, inspect Application > Manifest: the app name, start URL, scope,
   and icon sizes should appear without errors. Verify the service worker is
   registered for `/portal/`.
4. On Android use **Install GeoKloud Academy** or Chrome's app installation
   option. On iOS use Safari's Share menu > Add to Home Screen; enable opening
   as a web app when offered. A supported desktop browser can also install it.
5. Launch from the icon. Sign in to a mentee, mentor and administrator account
   separately. Check lessons, chats, menu, and logout. The mobile navigation
   uses the existing role-specific workspace.
6. With the app installed and the service worker active, go offline and
   reload. The public reconnect screen should replace the portal, with no
   cached learning or chat data. Reconnect, tap Try again and verify login.
7. Test on actual devices before merging. An installed preview is associated
   with the preview origin, so remove it and reinstall from the production
   URL after release if needed.

## Offline and privacy design

The service worker is scoped to `/portal/` only. CacheStorage contains just
the public reconnect screen and one public icon. Authenticated navigations
are network-first, and Supabase API requests, signed storage URLs, scripts
and private data are not cached by the worker. Live chat and learning content
require a connection. Existing browser session management is unchanged.

The worker does not take over the rest of the Academy website. Future worker
updates should increment the offline cache version when changing its assets;
old caches belonging to this worker are removed on activation.

## Notifications

This update prepares the app for installation; it does not yet implement
device push delivery. The existing email notification pipeline is unchanged.
Web Push needs consent, per-user device subscriptions, secure VAPID keys,
delivery-time membership checks, subscription cleanup and a controlled test
before it is enabled. No database migration or new secrets are necessary
for this installable app release.

## Local tests

```powershell
node --check portal/pwa.js
node --check portal/sw.js
node tests/portal-pwa.test.cjs
node tests/workspace-navigation.test.cjs
node tests/chat-directory.test.cjs
node tests/chat-private-reply.test.cjs
```

These tests simulate browser events and the worker; actual platform installation
and browser layout still need manual device verification.
