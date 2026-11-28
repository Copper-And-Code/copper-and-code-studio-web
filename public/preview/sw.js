// Serves the web versions the IDE builds (src/app/web.ts) under preview/<id>/, from the Cache
// Storage where the IDE's page put them: the desktop serves dist/<name>-web on 127.0.0.1 for the
// same reason, JavaScript modules do not load from files. Nothing here reaches the network.
//
// These addresses are of the IDE's own site, and what is served is made from a project, whose
// code must not run with the IDE's storage within reach. So a page is served in the IDE's origin
// only if the IDE made it: the host page of src/web/host-page.ts, which runs the folder in a
// sandboxed frame and is marked with a header. Any other file opened as a page is given an
// origin of its own with Content-Security-Policy: sandbox.
const CACHE = 'lms-web-preview';
const HOST = 'X-Lms-Preview-Host';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(url.origin + path))
      .then((found) => {
        if (!found) return new Response('Not found', { status: 404 });
        if (event.request.mode !== 'navigate' || found.headers.get(HOST) === '1') return found;
        const headers = new Headers(found.headers);
        headers.set('Content-Security-Policy', 'sandbox');
        return new Response(found.body, { status: 200, headers });
      }),
  );
});
