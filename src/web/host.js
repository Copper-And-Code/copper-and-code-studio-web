// @ts-check
// The page the IDE shows a web version in (Run → Open in Browser): a page of the IDE's own, in
// the IDE's origin, that runs no code of the project. It reads the folder's files from the Cache
// Storage where src/app/web.ts put them, and gives them to a sandboxed iframe (src/web/frame.js),
// where the game runs with an origin of its own.
//
// src/web/host-page.ts writes what the page is given in place of the text below: the script of
// the sandboxed frame, the name of the cache, the folder's page.

/** @type {{ frame: string, cache: string, entry: string }} */
const given = JSON.parse('__LMS_GIVEN__');
const { frame: frameScript, cache: cacheName, entry } = given;

/** @param {string} text */
function say(text) {
  const line = document.createElement('p');
  line.textContent = text;
  document.body.replaceChildren(line);
}

async function open() {
  const base = new URL('./', location.href);
  const cache = await caches.open(cacheName);
  /** @type {Record<string, { type: string, data: ArrayBuffer }>} */
  const files = {};
  for (const request of await cache.keys()) {
    if (!request.url.startsWith(base.href)) continue;
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname.slice(base.pathname.length));
    // this page itself has the place of the folder's own page, kept under ?lms-page
    if (path === entry && !url.searchParams.has('lms-page')) continue;
    const response = await cache.match(request);
    if (!response) continue;
    files[path] = {
      type: response.headers.get('Content-Type') ?? '',
      data: await response.arrayBuffer(),
    };
  }
  if (!files[entry]) {
    say('This web version is no longer here: build it again from the IDE.');
    return;
  }
  const frame = document.createElement('iframe');
  // no allow-same-origin: the origin of the frame is opaque, whatever it loads
  frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock');
  frame.setAttribute('allow', 'autoplay; fullscreen');
  frame.title = document.title;
  // A classic script, not a module: the frame adds an import map for the folder's modules, and
  // a browser takes an import map only before the first module of the page.
  frame.srcdoc =
    '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>' +
    frameScript.replace(/<\/(script)/gi, '<\\/$1') +
    '</' +
    'script></body></html>';
  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.data?.type !== 'lms-preview-hello') return;
    // again after the page reloads itself (machine.reset() of a program)
    frame.contentWindow?.postMessage(
      { type: 'lms-preview-files', base: base.href, entry, files },
      '*',
    );
  });
  document.body.replaceChildren(frame);
  frame.focus();
  window.addEventListener('focus', () => frame.focus());
}

open().catch((error) => say(String(error instanceof Error ? error.message : error)));

// a module of its own for the type checker
export {};
