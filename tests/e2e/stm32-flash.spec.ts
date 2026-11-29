// Tools → Flash STM32 Firmware…: the dialog, a file of the PC read into one image, the device, the
// writing and its report. The USB device is a fake and so is the writer (the `dfu` package is
// tested in tests/unit/stm32-flash.test.ts): no board is written here.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

async function start(page: Page) {
  await page.goto('./');
  await page.waitForFunction(() => window.lmsStudio?.started !== undefined);
  await page.evaluate(() => window.lmsStudio.started);
  await expect(page.getByTestId('project-name')).not.toBeEmpty();
}

async function openTool(page: Page) {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Flash STM32 Firmware…', exact: true }).click();
  const dialog = page.locator('lms-dialogs dialog[open]');
  await expect(dialog.getByRole('heading', { name: 'Flash STM32 Firmware' })).toBeVisible();
  return dialog;
}

async function fakes(page: Page) {
  await page.addInitScript(() => {
    const filters: unknown[] = [];
    (window as unknown as { usbFilters: unknown[] }).usbFilters = filters;
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: {
        requestDevice: async (options: { filters: unknown[] }) => {
          filters.push(...options.filters);
          return { productName: 'DFU in FS Mode' };
        },
        getDevices: async () => [],
        addEventListener() {},
        removeEventListener() {},
      },
    });
  });
  await start(page);
  await page.evaluate(() => {
    const studio = window.lmsStudio.studio;
    if (!studio) throw new Error('no studio');
    const seen: unknown[] = [];
    (window as unknown as { flashed: unknown[] }).flashed = seen;
    studio.dfuFlasher = async (_device, image, report) => {
      seen.push({ address: image.address, size: image.data.length, first: image.data[0] });
      report.line('Memory: @Internal Flash  /0x08000000/16*128Kg');
      report.progress(image.data.length, image.data.length);
    };
  });
}

async function chooseFile(
  page: Page,
  dialog: ReturnType<Page['locator']>,
  name: string,
  buffer: Buffer,
) {
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByTestId('stm32-flash-file').click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
  await expect(dialog.getByTestId('stm32-flash-name')).toHaveText(`${name} (${buffer.length} B)`);
}

// two records at 0x08000000 and 0x08000004, then the end
const HEX = ':020000040800F2\n:0400000001020304F2\n:020004000506EF\n:00000001FF\n';

test('Flash STM32 Firmware: a .hex of the PC written through the DFU bootloader', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'the file chooser and WebUSB are faked once');
  await fakes(page);
  const dialog = await openTool(page);
  await chooseFile(page, dialog, 'STM32H7_CORE-V10-v0.1.8.hex', Buffer.from(HEX));
  // a .hex carries its addresses: no field for one
  await expect(dialog.getByLabel('Address')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await expect(dialog.getByTestId('flash-state')).toHaveText('Done.');
  await expect(dialog.getByTestId('flash-log')).toContainText('6 bytes from 0x08000000');
  await expect(dialog.getByTestId('flash-log')).toContainText('Memory: @Internal Flash');
  await dialog.getByRole('button', { name: 'Close' }).click();
  expect(await page.evaluate(() => (window as unknown as { flashed: unknown[] }).flashed)).toEqual([
    { address: 0x08000000, size: 6, first: 1 },
  ]);
  // only ST's bootloader is offered in the browser's chooser
  expect(
    await page.evaluate(() => (window as unknown as { usbFilters: unknown[] }).usbFilters),
  ).toEqual([{ vendorId: 0x0483, productId: 0xdf11 }]);
});

test('Flash STM32 Firmware: a .bin at its address, and a damaged file refused', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'the file chooser and WebUSB are faked once');
  await fakes(page);
  const dialog = await openTool(page);
  await chooseFile(page, dialog, 'broken.hex', Buffer.from(HEX.replace('F2\n:04', 'F2\n:05')));
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('A wrong length at line 2.');
  await chooseFile(page, dialog, 'app.bin', Buffer.alloc(1024, 0x42));
  await expect(dialog.getByLabel('Address')).toHaveValue('0x08000000');
  await dialog.getByLabel('Address').fill('0x08020000');
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await expect(dialog.getByTestId('flash-state')).toHaveText('Done.');
  await dialog.getByRole('button', { name: 'Close' }).click();
  expect(await page.evaluate(() => (window as unknown as { flashed: unknown[] }).flashed)).toEqual([
    { address: 0x08020000, size: 1024, first: 0x42 },
  ]);
});

test('Flash STM32 Firmware: without WebUSB it says what it needs', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'chromium', 'Chromium has WebUSB');
  await start(page);
  test.skip(await page.evaluate(() => 'usb' in navigator), 'this engine has WebUSB');
  const dialog = await openTool(page);
  await expect(dialog).toContainText('Writing a firmware over USB needs a browser with WebUSB');
});
