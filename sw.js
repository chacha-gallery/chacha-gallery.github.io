/* Lightweight cache-first Service Worker for Chagao Gallery image assets.
 * Only caches same-origin thumbs/, images/, and icon.svg (HTML/JS always stay fresh from network).
 * Full URL including ?v=... query strings is used as cache key so cache-busting works seamlessly.
 */
const CACHE_NAME = "chagao-img-v1";
const IMAGE_PATH_RE = /\/(?:thumbs|images)\/.+\.(?:webp|png|jpe?g|avif)$/i;

self.addEventListener("install", event => {
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k.startsWith("chagao-img-") && k !== CACHE_NAME)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (!IMAGE_PATH_RE.test(url.pathname) && !url.pathname.endsWith("/icon.svg")) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(cache =>
      cache.match(req).then(cached => {
        if (cached) return cached;
        return fetch(req).then(res => {
          if (res && res.status === 200 && res.type === "basic") {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        });
      })
    ).catch(() => fetch(req))
  );
});
