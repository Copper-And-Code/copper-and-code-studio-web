// @ts-check
// The page of a web version opened from the IDE (Run → Open in Browser), inside a sandboxed
// iframe: its origin is opaque, so the code of the project, which reaches JavaScript through
// MicroPython's `js` module, has nothing of the IDE within reach: not the workspace, not the
// settings, not the folders of the PC, not the cached site. src/web/host.js, in a page of the
// IDE's own, makes this frame and gives it the folder's files.
//
// A page with an opaque origin is not served by a service worker, so nothing of the folder can
// be fetched. Upstream's loaders (lms_web.js, lms_program.js, from v0.9.2) take their files and
// MicroPython from the page when it offers them: window.lmsFiles(name) and window.lmsRuntime.
// This script offers them from memory, then puts the folder's page in place of its own, with
// the folder's scripts loaded from blob: URLs as they are.

/** @typedef {{ type: string, data: ArrayBuffer }} PreviewFile */
/**
 * @typedef {{ type: 'lms-preview-files', base: string, entry: string,
 *   files: Record<string, PreviewFile> }} Files
 */
/**
 * What upstream's loaders look for in the page (upstream's docs/publish-web.md, section 7).
 * @typedef {{ lmsFiles?: (name: string) => Promise<ArrayBuffer>,
 *   lmsRuntime?: { module: unknown, wasm: ArrayBuffer } }} Hosted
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
async function start({ base, entry, files }) {
  /** @param {string} path the file's address, as if the folder were on a host at `base` */
  const urlOf = (path) => new URL(path.split('/').map(encodeURIComponent).join('/'), base).href;
  const byUrl = new Map(Object.entries(files).map(([path, file]) => [urlOf(path), file]));
  /**
   * @param {string} address
   * @param {string} [from]
   */
  const plain = (address, from = base) => {
    const url = new URL(address, from);
    url.hash = '';
    url.search = '';
    return url.href;
  };
  /** @param {PreviewFile} file */
  const script = (file) => URL.createObjectURL(new Blob([file.data], { type: 'text/javascript' }));

  const page = byUrl.get(urlOf(entry));
  if (!page) throw new Error(`${entry} is not in the folder`);
  // DOMParser runs no script, and a script it parsed never runs: each is made again below.
  const parsed = new DOMParser().parseFromString(new TextDecoder().decode(page.data), 'text/html');
  /** @type {HTMLScriptElement[]} */
  const scripts = [];
  // where the loader is: the runtime and a program's system/ files are next to it
  let runtime = base;
  for (const old of [...parsed.querySelectorAll('script')]) {
    const made = document.createElement('script');
    for (const attribute of old.attributes) made.setAttribute(attribute.name, attribute.value);
    const source = old.getAttribute('src');
    const address = source === null ? null : plain(source);
    const file = address === null ? undefined : byUrl.get(address);
    if (address !== null && file) {
      made.src = script(file);
      if (old.type === 'module') runtime = new URL('.', address).href;
    } else if (address === null) {
      made.textContent = old.textContent;
    }
    const slot = parsed.createElement('lms-script');
    slot.dataset.index = String(scripts.push(made) - 1);
    old.replaceWith(slot);
  }

  // What the loader asks for, named as it would fetch it: from the page's folder (game/…, a
  // program's flash/…) or from its own (system/…).
  const hosted = /** @type {Hosted} */ (window);
  hosted.lmsFiles = (name) => {
    const file = byUrl.get(plain(name)) ?? byUrl.get(plain(name, runtime));
    return file
      ? Promise.resolve(file.data)
      : Promise.reject(new Error(`${name} is not in the folder`));
  };
  const micropython = byUrl.get(new URL('micropython.mjs', runtime).href);
  const wasm = byUrl.get(new URL('micropython.wasm', runtime).href);
  if (micropython && wasm) {
    hosted.lmsRuntime = { module: await import(script(micropython)), wasm: wasm.data };
  }

  const at = document.createElement('base');
  at.href = base;
  document.documentElement.lang = parsed.documentElement.lang;
  document.head.replaceChildren(
    at,
    ...[...parsed.head.childNodes].map((node) => document.importNode(node, true)),
  );
  for (const attribute of parsed.body.attributes) {
    document.body.setAttribute(attribute.name, attribute.value);
  }
  document.body.replaceChildren(
    ...[...parsed.body.childNodes].map((node) => document.importNode(node, true)),
  );
  for (const slot of document.querySelectorAll('lms-script')) {
    const made = scripts[Number(/** @type {HTMLElement} */ (slot).dataset.index)];
    if (made) slot.replaceWith(made);
  }
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent || started) return;
  if (event.data?.type !== 'lms-preview-files') return;
  started = true;
  start(event.data).catch(failed);
});
window.parent.postMessage({ type: 'lms-preview-hello' }, '*');

// a module of its own for the type checker
export {};
