// @ts-check
// The page of a web version opened from the IDE (Run → Open in Browser), inside a sandboxed
// iframe: its origin is opaque, so the code of the project, which reaches JavaScript through
// MicroPython's `js` module, has nothing of the IDE within reach: not the workspace, not the
// settings, not the folders of the PC, not the cached site. src/web/host.js, in a page of the
// IDE's own, makes this frame and gives it the folder's files.
//
// A page with an opaque origin is not served by a service worker, and a module loaded from a
// blob: URL cannot resolve "./micropython.mjs" nor new URL(x, import.meta.url). So the folder is
// run from memory: fetch answers with its files, and its modules are loaded from blob: URLs
// through an import map, with their relative imports and import.meta.url written out as the
// addresses the files would have on a host. Upstream request 16 asks for a loader that takes
// its files from the page, which would need none of this.

/** @typedef {{ type: string, data: ArrayBuffer }} PreviewFile */
/**
 * @typedef {{ type: 'lms-preview-files', base: string, entry: string,
 *   files: Record<string, PreviewFile> }} Files
 */

let started = false;

/** @param {unknown} error */
function failed(error) {
  const line = document.createElement('p');
  line.style.cssText = 'font: 14px system-ui, sans-serif; color: #ff8a80; margin: 2rem';
  line.textContent = String(error instanceof Error ? error.message : error);
  document.body.replaceChildren(line);
}

/** @param {Files} message */
function start({ base, entry, files }) {
  /** @param {string} path the file's address, as if the folder were on a host at `base` */
  const urlOf = (path) => new URL(path.split('/').map(encodeURIComponent).join('/'), base).href;
  const byUrl = new Map(Object.entries(files).map(([path, file]) => [urlOf(path), file]));
  /** @param {PreviewFile} file */
  const text = (file) => new TextDecoder().decode(file.data);
  /** @param {string} address */
  const plain = (address) => {
    const url = new URL(address, base);
    url.hash = '';
    url.search = '';
    return url.href;
  };

  // What the page fetches from its folder: answered from memory. Anything else is the network's.
  const network = window.fetch.bind(window);
  window.fetch = (input, init) => {
    let address;
    try {
      address = plain(input instanceof Request ? input.url : String(input));
    } catch {
      return network(input, init);
    }
    const file = byUrl.get(address);
    if (file) {
      return Promise.resolve(
        new Response(file.data.slice(0), {
          status: 200,
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
        }),
      );
    }
    if (address.startsWith(base)) {
      return Promise.resolve(new Response('Not found', { status: 404, statusText: 'Not Found' }));
    }
    return network(input, init);
  };

  // The modules: each from a blob: URL, found through the import map by the address it would have.
  /** @type {Record<string, string>} */
  const imports = {};
  for (const [url, file] of byUrl) {
    if (!/\.m?js$/.test(new URL(url).pathname)) continue;
    /** @param {string} specifier */
    const absolute = (specifier) => JSON.stringify(new URL(specifier, url).href);
    const source = text(file)
      .replace(/\bimport\.meta\.url\b/g, JSON.stringify(url))
      .replace(/(\bfrom\s*)(["'])(\.{1,2}\/[^"'\n]+)\2/g, (_all, lead, _quote, specifier) => {
        return lead + absolute(specifier);
      })
      .replace(
        /(\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\n]+)\2/g,
        (_all, lead, _quote, specifier) => lead + absolute(specifier),
      );
    imports[url] = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  }

  const page = byUrl.get(urlOf(entry));
  if (!page) throw new Error(`${entry} is not in the folder`);
  // DOMParser runs no script, and a script it parsed never runs: each is made again below.
  const parsed = new DOMParser().parseFromString(text(page), 'text/html');
  /** @type {HTMLScriptElement[]} */
  const scripts = [];
  for (const old of [...parsed.querySelectorAll('script')]) {
    const script = document.createElement('script');
    for (const attribute of old.attributes) script.setAttribute(attribute.name, attribute.value);
    const source = old.getAttribute('src');
    const address = source === null ? null : plain(new URL(source, base).href);
    if (address !== null && byUrl.has(address)) {
      script.removeAttribute('src');
      // a module by its address, for the import map; a classic script as it is
      if (old.type === 'module') script.textContent = `import ${JSON.stringify(address)};`;
      else script.src = imports[address] ?? address;
    } else if (address === null) {
      script.textContent = old.textContent;
    }
    const slot = parsed.createElement('lms-script');
    slot.dataset.index = String(scripts.push(script) - 1);
    old.replaceWith(slot);
  }
  const at = document.createElement('base');
  at.href = base;
  const map = document.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({ imports });
  document.documentElement.lang = parsed.documentElement.lang;
  document.head.replaceChildren(
    at,
    map,
    ...[...parsed.head.childNodes].map((node) => document.importNode(node, true)),
  );
  for (const attribute of parsed.body.attributes) {
    document.body.setAttribute(attribute.name, attribute.value);
  }
  document.body.replaceChildren(
    ...[...parsed.body.childNodes].map((node) => document.importNode(node, true)),
  );
  for (const slot of document.querySelectorAll('lms-script')) {
    const script = scripts[Number(/** @type {HTMLElement} */ (slot).dataset.index)];
    if (script) slot.replaceWith(script);
  }
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent || started) return;
  if (event.data?.type !== 'lms-preview-files') return;
  started = true;
  try {
    start(event.data);
  } catch (error) {
    failed(error);
  }
});
window.parent.postMessage({ type: 'lms-preview-hello' }, '*');

// a module of its own for the type checker
export {};
