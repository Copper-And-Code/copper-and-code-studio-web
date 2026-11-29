// Settings → Text Size…, as upstream's ui/text_size.py (v0.9.3): the size of the code in the
// editors, the signature line and the terminals, and the size of the interface; kept, applied at
// once, Ctrl+wheel in an editor, the defaults.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

async function start(page: Page) {
  await page.goto('./');
  await page.waitForFunction(() => window.lmsStudio?.started !== undefined);
  await page.evaluate(() => window.lmsStudio.started);
  await expect(page.getByTestId('project-name')).not.toBeEmpty();
}

async function textSize(page: Page) {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Text Size…', exact: true }).click();
  const dialog = page.locator('lms-dialogs dialog[open]');
  await expect(dialog.getByRole('heading', { name: 'Text Size' })).toBeVisible();
  return dialog;
}

const fontSize = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).fontSize);
const EDITOR = '[role="tabpanel"]:not([hidden]) lms-code-editor .cm-editor';

test('Text Size: the code and the interface change at once, and are kept', async ({ page }) => {
  await start(page);
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  await expect(page.locator(EDITOR)).toBeVisible();
  // the sizes of before there was a setting: 10 pt is 13 px, the interface 14 px
  expect(await fontSize(page, EDITOR)).toBe('13px');
  expect(await fontSize(page, 'html')).toBe('14px');

  const dialog = await textSize(page);
  await expect(dialog.getByLabel('Code')).toHaveValue('10');
  await expect(dialog.getByLabel('Interface')).toHaveValue('100');
  await dialog.getByLabel('Code').fill('18');
  await dialog.getByLabel('Interface').fill('150');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
  expect(await fontSize(page, EDITOR)).toBe('24px');
  expect(await fontSize(page, '[data-testid="code-signature"]')).toBe('24px');
  expect(await fontSize(page, 'html')).toBe('21px');

  // out of range: the browser says so and the dialog stays, as a QSpinBox takes no such value
  const again = await textSize(page);
  await again.getByLabel('Code').fill('99');
  await again.getByRole('button', { name: 'Apply' }).click();
  await expect(again).toBeVisible();
  await again.getByLabel('Code').fill('24');
  await again.getByRole('button', { name: 'Apply' }).click();
  await expect(again).toBeHidden();
  expect(await fontSize(page, EDITOR)).toBe('32px');

  // kept: the same sizes after a reload
  await page.reload();
  await start(page);
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  expect(await fontSize(page, EDITOR)).toBe('32px');
  expect(await fontSize(page, 'html')).toBe('21px');

  // Cancel changes nothing; Defaults puts back 10 pt and 100 %
  const cancelled = await textSize(page);
  await cancelled.getByLabel('Code').fill('12');
  await cancelled.getByRole('button', { name: 'Cancel' }).click();
  expect(await fontSize(page, EDITOR)).toBe('32px');
  const defaults = await textSize(page);
  await defaults.getByTestId('form-defaults').click();
  await expect(defaults.getByLabel('Code')).toHaveValue('10');
  await expect(defaults.getByLabel('Interface')).toHaveValue('100');
  await defaults.getByRole('button', { name: 'Apply' }).click();
  expect(await fontSize(page, EDITOR)).toBe('13px');
  expect(await fontSize(page, 'html')).toBe('14px');
});

test('Text Size: Ctrl+wheel in an editor changes the code size, a plain wheel scrolls', async ({
  page,
}) => {
  await start(page);
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  const editor = page.locator(EDITOR);
  await editor.hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200); // two notches up: larger
  await page.keyboard.up('Control');
  await expect.poll(() => fontSize(page, EDITOR)).toBe('16px'); // 12 pt
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await expect.poll(() => fontSize(page, EDITOR)).toBe('15px'); // 11 pt
  await page.mouse.wheel(0, 100);
  expect(await fontSize(page, EDITOR)).toBe('15px');
  // the page itself was not zoomed
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);
  const dialog = await textSize(page);
  await expect(dialog.getByLabel('Code')).toHaveValue('11');
});

test('Text Size: the terminal of a program takes the code size at once', async ({ page }) => {
  await start(page);
  const sizes = () =>
    page.evaluate(() => {
      const panel = document.querySelector('lms-app')?.shadowRoot?.querySelector('lms-sim-panel');
      const terminal = (panel as unknown as { terminal?: { options: { fontSize?: number } } })
        ?.terminal;
      return terminal?.options.fontSize ?? null;
    });
  await expect.poll(sizes, { timeout: 30_000 }).toBe(13);
  const dialog = await textSize(page);
  await dialog.getByLabel('Code').fill('15');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(sizes).toBe(20);
});
