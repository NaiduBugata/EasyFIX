// EasyFIX service worker: one worker for every portal (scope "/"). It only handles notifications and does not cache pages.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", (event) =>
  event.waitUntil(
    (async () => {
      let d = {};
      try {
        d = event.data.json();
      } catch {}
      // The open EasyFIX window shows its own in-app message, so the same event is not shown twice.
      if (d.inApp && (await windows()).some((c) => c.focused)) return;
      await self.registration.showNotification(d.title || "EasyFIX", {
        body: d.body || "",
        icon: "/mark.svg",
        tag: d.tag || "easyfix",
        renotify: Boolean(d.offer),
        requireInteraction: Boolean(d.offer),
        silent: Boolean(d.silent || d.closed),
        data: { url: d.url || "/", until: d.until || 0 },
      });
    })(),
  ),
);

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    (async () => {
      const open = await windows();
      const page = open.find((c) => c.focused) || open.find((c) => c.visibilityState === "visible") || open[0];
      if (!page) return self.clients.openWindow(url);
      page.postMessage({ type: "easyfix-open", url });
      return page.focus();
    })(),
  );
});

// The browser may replace a subscription at any time. If the sign-in has lapsed, the page renews it at the next visit.
self.addEventListener("pushsubscriptionchange", (event) =>
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      const key = old?.options?.applicationServerKey;
      const sub = event.newSubscription || (key && (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })));
      if (!sub) return;
      const { endpoint, keys } = sub.toJSON();
      // The page names the address of the backend when it is not the address of the website.
      const server = new URL(self.location.href).searchParams.get("api") || "";
      await fetch(server + "/api/push", {
        method: "POST",
        credentials: server ? "include" : "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint, keys, replaces: old?.endpoint || "" }),
      });
    })(),
  ),
);
