// Tools → Flash ESP32 Firmware…: the dialog, the file from the PC, the port, the writing and its
// report. The port is a fake and so is the writer (esptool-js is tested in
// tests/unit/esp-flash.test.ts): no board is written here.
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
  await page.getByRole('menuitem', { name: 'Flash ESP32 Firmware…', exact: true }).click();
  const dialog = page.locator('lms-dialogs dialog[open]');
  await expect(dialog.getByRole('heading', { name: 'Flash ESP32 Firmware' })).toBeVisible();
  return dialog;
}

/** A port the browser "chose", and a writer that reports as esptool-js does, slowly. */
async function fakes(page: Page, fail = false) {
  await page.addInitScript(() => {
    const port = { getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) };
    Object.defineProperty(navigator, 'serial', {
      configurable: true,
      value: {
        requestPort: async () => port,
        getPorts: async () => [],
        addEventListener() {},
        removeEventListener() {},
      },
    });
  });
  await start(page);
  await page.evaluate((fail) => {
    const studio = window.lmsStudio.studio;
    if (!studio) throw new Error('no studio');
    const seen: unknown[] = [];
    (window as unknown as { flashed: unknown[] }).flashed = seen;
    let release: () => void = () => {};
    (window as unknown as { release: () => void }).release = () => release();
    studio.espFlasher = async (_port, choice, report) => {
      seen.push({ ...choice, data: choice.data.length });
      report.line('Chip: ESP32-S3');
      report.progress(choice.data.length / 2, choice.data.length);
      await new Promise<void>((resolve) => (release = resolve));
      if (fail) throw new Error('Failed to connect with the device');
      report.progress(choice.data.length, choice.data.length);
    };
  }, fail);
}

const firmware = { name: 'ESP32_4848S040-v0.1.8.bin', mimeType: 'application/octet-stream' };

async function chooseFile(page: Page, dialog: ReturnType<Page['locator']>) {
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByTestId('esp-flash-file').click();
  await (await chooser).setFiles({ ...firmware, buffer: Buffer.alloc(4096, 0xe9) });
  await expect(dialog.getByTestId('esp-flash-name')).toHaveText(`${firmware.name} (4096 B)`);
}

test('Flash ESP32 Firmware: a file of the PC written at its address, with a report', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'the file chooser and Web Serial are faked once');
  await fakes(page);
  const dialog = await openTool(page);
  // nothing chosen yet, then an address that is not one
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose the firmware file first.');
  await chooseFile(page, dialog);
  await dialog.getByLabel('Address').fill('ten');
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('The address is not a number');
  await dialog.getByLabel('Address').fill('0x0');
  await dialog.getByLabel('Speed').selectOption('921600');
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();

  await expect(dialog.getByTestId('esp-flash-state')).toHaveText(`Writing ${firmware.name}…`);
  await expect(dialog.getByTestId('esp-flash-log')).toContainText('Chip: ESP32-S3');
  await expect(dialog.getByTestId('esp-flash-progress')).toHaveJSProperty('value', 2048);
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled();
  // Escape does not close it while the port is in use
  await page.keyboard.press('Escape');
  await expect(dialog.getByTestId('esp-flash-state')).toBeVisible();
  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  await expect(dialog.getByTestId('esp-flash-state')).toHaveText('Done.');
  await expect(dialog.getByTestId('esp-flash-log')).toContainText(
    'The firmware is written; the board starts again.',
  );
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { flashed: unknown[] }).flashed)).toEqual([
    { name: firmware.name, data: 4096, address: 0, erase: true, baud: 921600 },
  ]);

  // the choices are kept for the next time
  const again = await openTool(page);
  await expect(again.getByLabel('Speed')).toHaveValue('921600');
  await expect(again.getByLabel('Address')).toHaveValue('0x0');
});

test('Flash ESP32 Firmware: a failure is said, and the dialog can be closed', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'the file chooser and Web Serial are faked once');
  await fakes(page, true);
  const dialog = await openTool(page);
  await chooseFile(page, dialog);
  await dialog.getByLabel(/Erase the whole flash first/).uncheck();
  await dialog.getByRole('button', { name: 'Flash', exact: true }).click();
  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  await expect(dialog.getByTestId('esp-flash-state')).toHaveText('Failed.');
  await expect(dialog.getByTestId('esp-flash-log')).toContainText(
    'The firmware was not written: Failed to connect with the device',
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Flash ESP32 Firmware: without Web Serial it says what it needs', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'chromium', 'Chromium has Web Serial');
  await start(page);
  test.skip(
    await page.evaluate(() => 'serial' in navigator),
    'this engine has Web Serial (recent Firefox)',
  );
  const dialog = await openTool(page);
  await expect(dialog).toContainText(
    'Writing a firmware needs a browser with Web Serial, such as Chrome or Edge on a PC.',
  );
});
