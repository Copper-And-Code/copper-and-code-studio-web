// Playwright's WebKit has no private file system (OPFS) in its default, throw-away profile;
// Safari has it, and so has WebKit with a profile on disk. Each WebKit test gets a new profile
// on disk, deleted afterwards; the other engines use the default context.
//
// Service workers are blocked unless a test file allows them (playwright.config.ts).
//
// With LMS_COVERAGE=1 (pnpm coverage) Chromium records which lines of the site's scripts each
// test runs, and the record goes to coverage/e2e/ for scripts/coverage.mjs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Page, test as base } from '@playwright/test';

const COVERAGE = join(import.meta.dirname, '..', '..', 'coverage', 'e2e');

export const test = base.extend({
  context: async ({ browserName, playwright, baseURL, serviceWorkers, locale, context }, use) => {
    if (browserName !== 'webkit') {
      await use(context);
      return;
    }
    const profile = mkdtempSync(join(tmpdir(), 'lms-webkit-'));
    const persistent = await playwright.webkit.launchPersistentContext(profile, {
      baseURL,
      acceptDownloads: true,
      serviceWorkers,
      locale,
    });
    try {
      await use(persistent);
    } finally {
      await persistent.close();
      rmSync(profile, { recursive: true, force: true });
    }
  },
  page: async ({ context, browserName }, use, testInfo) => {
    const page = context.pages()[0] ?? (await context.newPage());
    if (!process.env.LMS_COVERAGE || browserName !== 'chromium') {
      await use(page);
      return;
    }
    // every page of the test: a web version opens in a tab of its own
    const recorded: Page[] = [];
    const record = async (one: Page) => {
      try {
        await one.coverage.startJSCoverage({ resetOnNavigation: false });
        recorded.push(one);
      } catch {
        // closed at once: nothing to record
      }
    };
    await record(page);
    context.on('page', (one) => void record(one));
    type Recorded = Awaited<ReturnType<Page['coverage']['stopJSCoverage']>>;
    const scripts: Recorded = [];
    // A page loaded again keeps, of the script it had, only that it ran: what its functions did
    // is gone. So the record is taken before the test loads the page again, and started anew.
    for (const method of ['goto', 'reload'] as const) {
      const load = page[method].bind(page) as (...args: unknown[]) => Promise<unknown>;
      (page as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
        try {
          scripts.push(...(await page.coverage.stopJSCoverage()));
          await page.coverage.startJSCoverage({ resetOnNavigation: false });
        } catch {
          // closed meanwhile
        }
        return load(...args);
      };
    }
    await use(page);
    for (const one of recorded) {
      try {
        scripts.push(...(await one.coverage.stopJSCoverage()));
      } catch {
        // a page the test closed: its record went with it
      }
    }
    mkdirSync(COVERAGE, { recursive: true });
    writeFileSync(
      join(COVERAGE, `${testInfo.testId}-${testInfo.retry}.json`),
      JSON.stringify(
        scripts
          // the site's own scripts, and those the IDE writes into a page (about:srcdoc); the
          // runtime's, loaded from blob: URLs, are upstream's
          .filter((script) => /^https?:/.test(script.url) || script.url === 'about:srcdoc')
          .map((script) => ({
            url: script.url,
            // the text only of the scripts written into a page: the built ones are in dist/
            source: script.url === 'about:srcdoc' ? script.source : undefined,
            functions: script.functions,
          })),
      ),
    );
  },
});

export { expect } from '@playwright/test';
