/* Bot_of_Danilabs service worker – only makes the dashboard installable.
   Nothing is cached (the dashboard is password-locked), so a locked page can never be served offline. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", () => {}); // passthrough
