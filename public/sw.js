/* Hub service worker — notifications only (H290, 5 Oct 2026; WhatsApp alerts 30 Nov 2026).
 *
 * It does ONE job: show a notification when the server pushes one, and open
 * the right screen when it is tapped. It deliberately has NO 'fetch' handler,
 * so it never caches or intercepts a single request — the app behaves exactly
 * as it does without it, and this cannot break any screen.
 *
 * WhatsApp alerts carry the customer's name and number as the title, the
 * message as the text, and the count of unread chats for the number on the
 * app icon (where the phone or computer supports it).
 */
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: "Grohub Hub", body: event.data && event.data.text ? event.data.text() : "" }; }
  const title = data.title || "Grohub Hub";
  const options = {
    body: data.body || "",
    icon: data.icon || "/icon-192.png",
    badge: data.badge || "/badge-72.png",
    tag: data.tag || undefined,          // same tag replaces, so a phone is not buried
    renotify: !!(data.tag && data.renotify),   // …but a new message in the same chat still rings
    data: { url: data.url || "/me" },
    vibrate: [120, 60, 120],
    timestamp: Date.now(),
  };
  const jobs = [self.registration.showNotification(title, options)];
  if (typeof data.badgeCount === "number" && self.navigator && "setAppBadge" in self.navigator) {
    jobs.push(data.badgeCount > 0 ? self.navigator.setAppBadge(data.badgeCount) : self.navigator.clearAppBadge());
  }
  /* An open tab of the app plays its own ringtone and pop-up; tell it. */
  jobs.push(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) c.postMessage({ type: "push", data });
  }));
  event.waitUntil(Promise.all(jobs).catch(() => null));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/me";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) { if ("focus" in c) { c.navigate(url); return c.focus(); } }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
