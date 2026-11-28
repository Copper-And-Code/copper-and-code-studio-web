// The page of the IDE that shows a web version (src/web/host.js), as the text the preview's
// service worker serves in place of the folder's own page.
import frameScript from './frame.js?raw';
import hostScript from './host.js?raw';

/** The Cache Storage of the web versions opened from the IDE (public/preview/sw.js). */
export const PREVIEW_CACHE = 'lms-web-preview';
/** The page of a web folder: the one the IDE opens. */
export const ENTRY = 'index.html';
/** The folder's own page is kept under this query: its place is the host page's. */
export const PAGE_QUERY = '?lms-page';
/** The header of a page made here: the only pages the worker serves in the IDE's origin. */
export const HOST_HEADER = 'X-Lms-Preview-Host';

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );
/** A script inline in a page must not hold the end of its own element. */
const inline = (script: string) => script.replace(/<\/(script)/gi, '<\\/$1');
/** "export {};" is there for the type checker: an inline script is not a module to import. */
const body = (script: string) => script.replace(/^export \{\};\s*$/m, '');

export function hostPage(title: string): string {
  const given = JSON.stringify({ frame: body(frameScript), cache: PREVIEW_CACHE, entry: ENTRY });
  const script = body(hostScript).replace("'__LMS_GIVEN__'", () => JSON.stringify(given));
  if (script.includes('__LMS_GIVEN__')) throw new Error('host.js: its data was not written in');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; }
  html, body { margin: 0; height: 100%; background: #101318; color: #d8dde6; font: 14px system-ui, sans-serif; }
  iframe { display: block; border: 0; width: 100%; height: 100%; }
  p { margin: 2rem; }
</style>
</head>
<body>
<p>Loading…</p>
<script type="module">${inline(script)}</script>
</body>
</html>`;
}
