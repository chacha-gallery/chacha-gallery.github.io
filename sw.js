/* Cleanup Service Worker: clears any previous image caches and unregisters itself immediately. */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith("chagao-img-")).map(k => caches.delete(k))
      ))
      .then(() => self.registration.unregister())
      .catch(() => {})
  );
});
