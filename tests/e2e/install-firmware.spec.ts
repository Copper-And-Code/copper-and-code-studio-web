// Device → Install Firmware…: upstream's dialog (ui/firmware_dialog.py) on the web. The board
// chooses the way in: esptool-js over Web Serial, DFU over WebUSB, or a copy to the drive of a UF2
// bootloader. The ports, the USB device, the drive and the writers are fakes (the writers are
// tested in tests/unit): no board is written here.
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { dfuse } from '../dfuse.ts';
import { expect, test } from './fixtures.ts';

/** The firmware release upstream was tried with (device/firmware.py RELEASE): it moves with its tags. */
const RELEASE = /^RELEASE = "(v[\d.]+)"/m.exec(
  readFileSync(
    new URL('../../upstream/copper_and_code_studio/device/firmware.py', import.meta.url),
    'utf-8',
  ),
)?.[1];
if (!RELEASE) throw new Error('no RELEASE in upstream device/firmware.py');

async function start(page: Page) {
  await page.goto('./');
  await page.waitForFunction(() => window.lmsStudio?.started !== undefined);
  await page.evaluate(() => window.lmsStudio.started);
  await expect(page.getByTestId('project-name')).not.toBeEmpty();
}

async function openDialog(page: Page, board: string) {
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Device', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Install Firmware…', exact: true }).click();
  const dialog = page.locator('lms-dialogs dialog[open]');
  await expect(dialog.getByRole('heading', { name: 'Install Firmware' })).toBeVisible();
  await dialog.getByLabel('Board').selectOption(board);
  return dialog;
}

type Seen = { seen: unknown[]; release: () => void };

/** Web Serial, WebUSB and a folder picker that answer at once; writers that record, slowly. */
async function fakes(page: Page, info = 'Board-ID: RP2350') {
  await page.addInitScript((info) => {
    const port = {
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    };
    Object.defineProperty(navigator, 'serial', {
      configurable: true,
      value: {
        requestPort: async () => port,
        getPorts: async () => [],
        addEventListener() {},
        removeEventListener() {},
      },
    });
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: {
        requestDevice: async () => ({ productName: 'DFU in FS Mode' }),
        getDevices: async () => [],
        addEventListener() {},
        removeEventListener() {},
      },
    });
    const files: Record<string, unknown> = { 'INFO_UF2.TXT': info };
    (window as unknown as { driveFiles: Record<string, unknown> }).driveFiles = files;
    (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => ({
      name: 'RP2350',
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        if (!(name in files) && !options?.create) throw new DOMException('', 'NotFoundError');
        return {
          getFile: async () => ({ text: async () => String(files[name]) }),
          createWritable: async () => ({
            write: async (data: Uint8Array) => void (files[name] = data.length),
            close: async () => {},
          }),
        };
      },
    });
  }, info);
  await start(page);
  await page.evaluate(() => {
    const studio = window.lmsStudio.studio;
    if (!studio) throw new Error('no studio');
    const state = window as unknown as Seen;
    state.seen = [];
    let release: () => void = () => {};
    state.release = () => release();
    studio.espFlasher = async (_port, choice, report) => {
      state.seen.push({ ...choice, data: choice.data.length });
      report.line('Chip: ESP32-S3');
      report.progress(choice.data.length / 2, choice.data.length);
      await new Promise<void>((resolve) => (release = resolve));
      report.progress(choice.data.length, choice.data.length);
    };
    studio.dfuFlasher = async (_device, image, report) => {
      state.seen.push({ address: image.address, size: image.data.length });
      report.progress(image.data.length, image.data.length);
    };
    studio.bootloader = async () => void state.seen.push('bootloader');
  });
}

async function chooseFile(page: Page, dialog: Locator, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByTestId('firmware-file').click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
  await expect(dialog.getByTestId('firmware-name')).toHaveText(`${name} (${buffer.length} B)`);
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as Seen).seen);

test.describe('Install Firmware', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'the browser APIs are faked once');

  test('ESP32: a .bin of the release written with esptool-js, the flash erased', async ({
    page,
  }) => {
    await fakes(page);
    await page.getByRole('menubar').getByRole('menuitem', { name: 'Device', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Install Firmware…' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menubar').getByRole('menuitem', { name: 'Tools' })).toHaveCount(0);

    const dialog = await openDialog(page, 'esp32_4848s040_480');
    await expect(dialog.getByTestId('firmware-method')).toHaveText(
      'esptool-js, over the serial port of the board (Web Serial)',
    );
    const link = dialog.getByTestId('firmware-release');
    await expect(link).toHaveText(
      `ESP32_4848S040-${RELEASE}.bin, release ${RELEASE} of the board repository`,
    );
    await expect(link).toHaveAttribute(
      'href',
      `https://github.com/Copper-And-Code/copper-and-code-mcu-boards/releases/tag/${RELEASE}`,
    );
    await expect(dialog.getByRole('button', { name: 'Restart in Bootloader' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Choose the firmware file first.');
    await chooseFile(page, dialog, 'other.bin', Buffer.alloc(16, 0));
    await dialog.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'other.bin: not an ESP32 image (it does not start with 0xE9)',
    );
    await chooseFile(page, dialog, `ESP32_4848S040-${RELEASE}.bin`, Buffer.alloc(4096, 0xe9));
    await dialog.getByLabel(/Erase the whole flash first/).check();
    await dialog.getByRole('button', { name: 'Install', exact: true }).click();

    // the question, with the port the browser gave
    const question = page.locator('lms-dialogs dialog[open]');
    await expect(question).toContainText('Write the firmware to the board on USB 303a:1001?');
    await expect(question).toContainText('The whole flash is erased first');
    await question.getByRole('button', { name: 'Yes' }).click();

    const report = page.locator('lms-dialogs dialog[open]');
    await expect(report.getByTestId('flash-state')).toHaveText(
      `Writing ESP32_4848S040-${RELEASE}.bin…`,
    );
    await expect(report.getByTestId('flash-progress')).toHaveJSProperty('value', 2048);
    await expect(report.getByRole('button', { name: 'Close' })).toBeDisabled();
    await page.evaluate(() => (window as unknown as Seen).release());
    await expect(report.getByTestId('flash-state')).toHaveText('Done.');
    await expect(report.getByTestId('flash-log')).toContainText(
      'Done. The board restarts with the new firmware.',
    );
    await report.getByRole('button', { name: 'Close' }).click();
    expect(await seen(page)).toEqual([
      {
        name: `ESP32_4848S040-${RELEASE}.bin`,
        data: 4096,
        address: 0,
        erase: true,
        baud: 460800,
        chip: 'esp32s3',
      },
    ]);
  });

  test('STM32: a .dfu through the DFU bootloader, after a restart in it', async ({ page }) => {
    await fakes(page);
    const dialog = await openDialog(page, 'fk743m5_xih6_1024x600');
    await expect(dialog.getByTestId('firmware-release')).toContainText(
      `FK743M5-XIH6-${RELEASE}.dfu`,
    );
    await expect(dialog.getByLabel(/Erase the whole flash/)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Restart in Bootloader' }).click();
    await expect(dialog.getByTestId('firmware-said')).toHaveText(
      'The board restarts in its bootloader; Refresh when it is there.',
    );
    const file = dfuse([
      { address: 0x08000000, data: [1, 2, 3, 4] },
      { address: 0x08000008, data: [5] },
    ]);
    await chooseFile(page, dialog, `FK743M5-XIH6-${RELEASE}.dfu`, Buffer.from(file));
    await dialog.getByRole('button', { name: 'Install', exact: true }).click();
    const question = page.locator('lms-dialogs dialog[open]');
    await expect(question).toContainText('Write the firmware to the STM32 in DFU mode?');
    await expect(question).toContainText('The files in /flash are kept.');
    await question.getByRole('button', { name: 'Yes' }).click();
    const report = page.locator('lms-dialogs dialog[open]');
    await expect(report.getByTestId('flash-log')).toContainText('9 bytes from 0x08000000');
    await expect(report.getByTestId('flash-log')).toContainText(
      'Done. Press RESET on the board to start the new firmware.',
    );
    expect(await seen(page)).toEqual(['bootloader', { address: 0x08000000, size: 9 }]);
  });

  test('RP2350: the .uf2 copied to the drive of its bootloader', async ({ page }) => {
    await fakes(page);
    const dialog = await openDialog(page, 'waveshare_rp2350_touch_lcd_4_480');
    const uf2 = Buffer.concat([Buffer.from('UF2\nWQ]\x9e', 'latin1'), Buffer.alloc(504)]);
    await chooseFile(page, dialog, `WAVESHARE_RP2350_TOUCH_LCD_4-${RELEASE}.uf2`, uf2);
    await dialog.getByRole('button', { name: 'Install', exact: true }).click();
    const question = page.locator('lms-dialogs dialog[open]');
    await expect(question).toContainText(
      'Copy the firmware to the drive of the RP2350 bootloader?',
    );
    await question.getByRole('button', { name: 'Yes' }).click();
    const report = page.locator('lms-dialogs dialog[open]');
    await expect(report.getByTestId('flash-log')).toContainText('Copying to RP2350…');
    await expect(report.getByTestId('flash-state')).toHaveText('Done.');
    const files = await page.evaluate(
      () => (window as unknown as { driveFiles: Record<string, unknown> }).driveFiles,
    );
    expect(files[`WAVESHARE_RP2350_TOUCH_LCD_4-${RELEASE}.uf2`]).toBe(512);
  });

  test('RP2350: a folder that is not its drive is refused', async ({ page }) => {
    await fakes(page, 'Board-ID: RPI-RP2');
    const dialog = await openDialog(page, 'waveshare_rp2350_touch_lcd_4_240');
    const uf2 = Buffer.concat([Buffer.from('UF2\nWQ]\x9e', 'latin1'), Buffer.alloc(8)]);
    await chooseFile(page, dialog, 'fw.uf2', uf2);
    await dialog.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'no RP2350 drive: put the board in its bootloader, then install again.',
    );
  });
});

test('Install Firmware: a browser without Web Serial says so, and cannot install', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'chromium', 'Chromium has Web Serial');
  await start(page);
  test.skip(
    await page.evaluate(() => 'serial' in navigator),
    'this engine has Web Serial (recent Firefox)',
  );
  const dialog = await openDialog(page, 'esp32_4848s040_480');
  await expect(dialog.getByTestId('firmware-state')).toHaveText(
    'Writing a firmware needs a browser with Web Serial, such as Chrome or Edge on a PC.',
  );
  await expect(dialog.getByRole('button', { name: 'Install', exact: true })).toBeDisabled();
});
