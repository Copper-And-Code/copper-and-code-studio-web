import { defineConfig } from 'vite';
import { BASE, REPOSITORY, SITE } from './scripts/site.mjs';
import { swPlugin } from './scripts/sw-plugin.mjs';
import { upstreamInfo } from './scripts/upstream-info.mjs';

// GitHub Pages serves the site under the repository name (scripts/site.mjs). Dev and preview use
// the same base, so a wrong path shows up locally and not only once deployed.
export default defineConfig({
  base: BASE,
  plugins: [
    swPlugin(),
    // index.html names the published site for the preview of a shared link (scripts/site.mjs)
    { name: 'lms-site-address', transformIndexHtml: (html) => html.replaceAll('%SITE%', SITE) },
  ],
  define: {
    __UPSTREAM__: JSON.stringify(upstreamInfo()),
    __REPOSITORY__: JSON.stringify(REPOSITORY),
  },
  build: {
    target: 'es2022',
    // the IDE, and the page that writes HA Panel's ha_panel.json, on its own (src/ha-panel-file)
    rollupOptions: { input: { main: 'index.html', 'ha-panel-file': 'ha-panel-file.html' } },
    // A coverage run (pnpm coverage): the scripts as they are written, with their source maps,
    // so that what the browser records as run can be taken back to the lines of src/.
    ...(process.env.LMS_COVERAGE ? { sourcemap: true, minify: false } : {}),
  },
  worker: {
    format: 'es',
  },
});
