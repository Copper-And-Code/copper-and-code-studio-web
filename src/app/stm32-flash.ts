// Tools → Flash STM32 Firmware…: the firmware of an STM32 written from the browser through the
// chip's own USB bootloader (DFU, with ST's DfuSe extensions), over WebUSB, as dfu-util does on a
// PC. The file is one the user downloaded: a .dfu or a .hex of the board repository's release, or
// a .bin at an address. Only on the web: the desktop IDE has no such tool (docs/decisions.md).
import { html, nothing } from 'lit';
import { FirmwareError, type Segment, oneImage, readFirmware } from '../board/firmware-image.ts';
import { tr } from '../i18n/tr.ts';
import { pickFiles } from '../storage/download.ts';
import type { Settings } from '../storage/settings.ts';
import type { Dialogs } from '../ui/dialogs.ts';
import { parseAddress } from './esp-flash.ts';
import { type FlashReport, runFlash } from './flash-report.ts';

/** ST's DFU bootloader in the system memory of every STM32 with USB. */
export const ST_DFU = { vendorId: 0x0483, productId: 0xdf11 };
/** Where the internal flash of an STM32 starts: the address of a .bin unless one is given. */
export const FLASH_START = 0x08000000;
const KEY = 'tools/stm32Flash';

/** Writes one image through a DFU device: the `dfu` package, or a fake in the tests. */
export type DfuFlasher = (device: USBDevice, image: Segment, report: FlashReport) => Promise<void>;

/** The `dfu` package (Flipper's WebDFU), loaded when it is first used. */
export const webDfuFlasher: DfuFlasher = async (device, image, report) => {
  const { WebDFU } = await import('dfu');
  const dfu = new WebDFU(
    device,
    { forceInterfacesName: true },
    { info: (text) => report.line(text), warning: (text) => report.line(text), progress: () => {} },
  );
  try {
    await dfu.init();
    // the internal flash, not the option bytes or the OTP area the bootloader also offers
    const index = Math.max(
      0,
      dfu.interfaces.findIndex((one) => one.name?.startsWith('@Internal Flash')),
    );
    if (!dfu.interfaces.length) throw new Error(tr('The device has no DFU interface.'));
    await dfu.connect(index);
    report.line(tr('Memory: {name}', { name: dfu.currentInterfaceSettings?.name ?? '?' }));
    if (dfu.getDfuseSegment(image.address) === null) {
      throw new Error(
        tr('The address {address} is not in the memory of the device.', {
          address: `0x${image.address.toString(16)}`,
        }),
      );
    }
    dfu.dfuseStartAddress = image.address;
    const size = dfu.properties?.TransferSize || 1024;
    const data = image.data.buffer.slice(
      image.data.byteOffset,
      image.data.byteOffset + image.data.byteLength,
    ) as ArrayBuffer;
    let written = false;
    await new Promise<void>((resolve, reject) => {
      const writing = dfu.write(size, data, dfu.properties?.ManifestationTolerant ?? true);
      writing.events.on('erase/start', () => report.line(tr('Erasing the sectors it needs…')));
      writing.events.on('erase/process', (done, total) => report.progress(done, total));
      writing.events.on('write/start', () => report.line(tr('Writing…')));
      writing.events.on('write/process', (done, total) => report.progress(done, total));
      writing.events.on('write/end', () => (written = true));
      writing.events.on('end', () => resolve());
      writing.events.on('error', (error: unknown) => {
        // the bootloader leaves for the firmware as soon as it has it: the device goes away
        // while its last status is asked, as dfu-util also reports
        if (written) {
          report.line(tr('The device left the bootloader before its last status was read.'));
          resolve();
        } else reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  } finally {
    await dfu.close().catch(() => {});
  }
};

interface Hooks {
  dialogs: Dialogs;
  settings: Settings;
  usb: USB | null;
  connected: () => boolean;
  disconnect: () => Promise<void>;
  flasher: DfuFlasher;
}

/** The dialog: the file, an address for a .bin; then the device, then the writing. */
export async function flashStm32(hooks: Hooks): Promise<boolean> {
  const { dialogs, settings, usb } = hooks;
  const title = tr('Flash STM32 Firmware');
  if (!usb) {
    await dialogs.notice(
      title,
      tr(
        'Writing a firmware over USB needs a browser with WebUSB, such as Chrome or Edge on a PC.',
      ),
    );
    return false;
  }
  if (hooks.connected()) {
    const go = await dialogs.message(
      title,
      tr(
        'The IDE is connected to a board. Disconnect it before the board goes into its bootloader?',
      ),
      [
        { label: tr('Cancel'), value: false },
        { label: tr('Disconnect'), value: true, primary: true },
      ],
      false,
    );
    if (!go) return false;
    await hooks.disconnect();
  }

  let file: { name: string; data: Uint8Array } | null = null;
  let address = settings.get<string>(`${KEY}/address`, '0x08000000');
  let problem = '';
  const isBin = () => !!file && !/\.(dfu|hex)$/i.test(file.name);

  const chosen = await dialogs.custom<{ device: USBDevice; image: Segment; name: string } | null>(
    title,
    (finish) => html`
      <p>
        ${tr(
          'The board must be in its USB bootloader: hold BOOT0 while pressing RESET, or call machine.bootloader() at its prompt. The firmware is a .dfu or .hex file of the board, or a .bin at an address. On Linux the browser needs a udev rule for the ST device 0483:df11 (dfu-util installs one); on Windows, the WinUSB driver.',
        )}
      </p>
      <div class="row">
        <button
          type="button"
          data-testid="stm32-flash-file"
          @click=${async () => {
            const [picked] = await pickFiles('.dfu,.hex,.bin', false);
            if (picked) {
              file = { name: picked.name, data: new Uint8Array(await picked.arrayBuffer()) };
              problem = '';
            }
            dialogs.refresh();
          }}
        >
          ${tr('Choose Firmware…')}
        </button>
        <span data-testid="stm32-flash-name"
          >${file ? `${file.name} (${file.data.length} B)` : tr('No file chosen')}</span
        >
      </div>
      ${
        isBin()
          ? html`<div class="row">
              <label for="stm32-address">${tr('Address')}</label>
              <input
                id="stm32-address"
                .value=${address}
                @input=${(event: Event) => (address = (event.target as HTMLInputElement).value)}
              />
            </div>`
          : nothing
      }
      ${problem ? html`<p class="detail" role="alert">${problem}</p>` : nothing}
      <div class="buttons">
        <button type="button" @click=${() => finish(null)}>${tr('Cancel')}</button>
        <button
          type="button"
          class="primary"
          @click=${async () => {
            if (!file) {
              problem = tr('Choose the firmware file first.');
              dialogs.refresh();
              return;
            }
            const at = isBin() ? parseAddress(address) : FLASH_START;
            let image: Segment;
            try {
              if (at === null) {
                throw new FirmwareError(
                  tr('The address is not a number: write it as 0x0 or 65536.'),
                );
              }
              image = oneImage(readFirmware(file.name, file.data, at));
            } catch (error) {
              problem = error instanceof Error ? error.message : String(error);
              dialogs.refresh();
              return;
            }
            let device: USBDevice;
            try {
              // in the click, as the browser asks: its chooser of the USB devices
              device = await usb.requestDevice({ filters: [ST_DFU] });
            } catch {
              return; // the chooser was closed, or no device was there
            }
            if (isBin()) settings.set(`${KEY}/address`, address.trim());
            finish({ device, image, name: file.name });
          }}
        >
          ${tr('Flash')}
        </button>
      </div>
    `,
    null,
  );
  if (!chosen) return false;
  const { device, image, name } = chosen;
  return runFlash(dialogs, title, name, image.data.length, async (report) => {
    report.line(
      tr('{size} bytes from {address}', {
        size: image.data.length,
        address: `0x${image.address.toString(16).padStart(8, '0')}`,
      }),
    );
    await hooks.flasher(device, image, report);
  });
}
