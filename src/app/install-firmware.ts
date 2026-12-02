// Device → Install Firmware…: MicroPython with LVGL on a board, with the way in its chip has, as
// upstream's ui/firmware_dialog.py and device/firmware.py do on the desktop:
//
// - esptool-js over Web Serial, for the ESP32-4848S040 (the desktop runs esptool);
// - DFU over WebUSB, for the STM32H743 boards, from the bootloader in the ROM (the desktop runs
//   dfu-util);
// - a copy of the .uf2 file to the drive the RP2350 shows in its bootloader, through the folder
//   the user picks (File System Access).
//
// Which boards, which file and how: upstream's firmware.plan_for, read through the bridge. The
// desktop downloads the file of the release and checks it against its SHA256SUMS; a page cannot,
// as GitHub answers a release download without CORS headers, so the user downloads it and
// chooses it, and the dialog links the release.
import { html, nothing } from 'lit';
import { oneImage, parseDfuSe, type Segment } from '../board/firmware-image.ts';
import { N_, tr } from '../i18n/tr.ts';
import { pickFiles } from '../storage/download.ts';
import type { Dialogs } from '../ui/dialogs.ts';
import type { FlashChoice, Flasher } from './esp-flash.ts';
import { type FlashReport, runFlash } from './flash-report.ts';
import { ST_DFU, type DfuFlasher } from './stm32-flash.ts';

export type Method = 'esptool' | 'dfu' | 'uf2';

/** firmware.plan_for of a profile, with the profile's name. */
export interface FirmwarePlan {
  profile: string;
  name: string;
  method: Method;
  file: string;
  release: string;
  chip?: string;
  address?: string;
  family?: string;
}

export interface FirmwarePlans {
  repository: string;
  release: string;
  boards: FirmwarePlan[];
}

export const SUFFIXES: Record<Method, string> = { esptool: '.bin', dfu: '.dfu', uf2: '.uf2' };
const UF2_MAGIC = [0x55, 0x46, 0x32, 0x0a, 0x57, 0x51, 0x5d, 0x9e]; // "UF2\nWQ]\x9e"
/** esptool's rate in firmware.commands. */
export const ESPTOOL_BAUD = 460800;

const METHODS: Record<Method, string> = {
  esptool: N_('esptool-js, over the serial port of the board (Web Serial)'),
  dfu: N_('DFU over the USB of the board (WebUSB), from the bootloader in the ROM of the STM32'),
  uf2: N_('a copy of the .uf2 file to the drive of the RP2350 bootloader'),
};

const STEPS: Record<Method, string> = {
  esptool: N_(
    'Connect the board with a USB cable that carries data and choose its serial port. esptool puts the board in its bootloader by itself; if it does not answer, hold BOOT, press RESET, release BOOT and install again. On a board that had another firmware, erase the whole flash: without it the board can stop at boot with "The filesystem appears to be corrupted".',
  ),
  dfu: N_(
    'Put the board in DFU mode: from a running firmware of the board repository, Restart in Bootloader; with the buttons, hold BOOT0, press and release RESET, release BOOT0. The screen stays dark: that is normal. When the writing ends, press RESET to start the new firmware. The files in /flash are kept. On Linux the browser needs permission on the USB device 0483:df11 (the udev rule dfu-util installs gives it); on Windows it needs the WinUSB driver, installed with Zadig.',
  ),
  uf2: N_(
    'Put the board in its bootloader: from a running firmware of the board repository, Restart in Bootloader; with the buttons, hold BOOT and press RESET. A drive named RP2350 appears: choose it, the firmware is copied there and the board restarts by itself. Your files are kept.',
  ),
};

/** What a browser lacks for a method, or "". */
export function missingTool(method: Method, browser: Browser): string {
  if (method === 'esptool' && !browser.serial)
    return tr(
      'Writing a firmware needs a browser with Web Serial, such as Chrome or Edge on a PC.',
    );
  if (method === 'dfu' && !browser.usb)
    return tr(
      'Writing a firmware over USB needs a browser with WebUSB, such as Chrome or Edge on a PC.',
    );
  if (method === 'uf2' && !browser.pickFolder)
    return tr(
      'Copying to the drive of the board needs a browser that writes to a folder of the PC, such as Chrome or Edge.',
    );
  return '';
}

export class FirmwareFileError extends Error {}

/** firmware.check_file: a wrong file is caught before the board is erased. */
export function checkFirmware(name: string, data: Uint8Array, method: Method): void {
  const suffix = SUFFIXES[method];
  if (!name.toLowerCase().endsWith(suffix))
    throw new FirmwareFileError(tr('{name}: this board takes a {suffix} file', { name, suffix }));
  if (method === 'esptool' && data[0] !== 0xe9)
    throw new FirmwareFileError(
      tr('{name}: not an ESP32 image (it does not start with 0xE9)', { name }),
    );
  if (method === 'dfu' && String.fromCharCode(...data.subarray(0, 5)) !== 'DfuSe')
    throw new FirmwareFileError(tr('{name}: not a DfuSe file', { name }));
  if (method === 'uf2' && !UF2_MAGIC.every((byte, index) => data[index] === byte))
    throw new FirmwareFileError(tr('{name}: not a UF2 file', { name }));
}

/** "0x0", "65536": firmware.BOARDS gives the ESP32's address as text. */
function address(text: string | undefined): number {
  const value = (text ?? '0x0').trim().toLowerCase();
  return value.startsWith('0x') ? Number.parseInt(value.slice(2), 16) : Number.parseInt(value, 10);
}

/** The folder of a drive, as File System Access gives it: what this module needs of it. */
export interface Drive {
  name: string;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<{
    getFile(): Promise<{ text(): Promise<string> }>;
    createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }>;
  }>;
}

/** What the page can reach of the PC: each null where the browser lacks it. */
export interface Browser {
  serial: Serial | null;
  usb: USB | null;
  pickFolder: (() => Promise<Drive>) | null;
}

/** firmware.uf2_drives on one folder: whether its INFO_UF2.TXT names the family. */
export async function isUf2Drive(drive: Drive, family: string): Promise<boolean> {
  try {
    const info = await (await drive.getFileHandle('INFO_UF2.TXT')).getFile();
    return new RegExp(`\\b${family.replace(/[^A-Za-z0-9]/g, '')}\\b`).test(await info.text());
  } catch {
    return false;
  }
}

/** firmware.copy_uf2: the board writes it and restarts by itself, and the drive goes away. */
export async function copyUf2(drive: Drive, name: string, data: Uint8Array): Promise<void> {
  const writable = await (await drive.getFileHandle(name, { create: true })).createWritable();
  await writable.write(data);
  await writable.close();
}

/**
 * mpremote's `bootloader` on a running board of the board repository: its program stopped with
 * Ctrl-C, then machine.bootloader() typed at its prompt. The board leaves the port as it obeys.
 */
export async function serialBootloader(port: SerialPort): Promise<void> {
  await port.open({ baudRate: 115200 });
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const writer = port.writable?.getWriter();
    if (!writer) throw new Error(tr('The port cannot be written.'));
    const text = new TextEncoder();
    try {
      await writer.write(text.encode('\r\x03\x03'));
      await pause(300);
      await writer.write(text.encode('import machine\rmachine.bootloader()\r'));
      await pause(500);
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close().catch(() => {});
  }
}

export interface InstallHooks {
  dialogs: Dialogs;
  plans: () => Promise<FirmwarePlans>;
  /** The project's board profile, chosen first when it has a firmware. */
  current: string | null;
  browser: Browser;
  /** release_port: the IDE lets its board go before a tool opens the port. */
  releasePort: () => Promise<void>;
  esptool: Flasher;
  dfu: DfuFlasher;
  bootloader: (port: SerialPort) => Promise<void>;
}

/** Where the board's firmware is written, chosen in the click as the browser asks. */
type Target =
  | { method: 'esptool'; port: SerialPort }
  | { method: 'dfu'; device: USBDevice; image: Segment }
  | { method: 'uf2'; drive: Drive };

const hex = (value: number | undefined) => (value ?? 0).toString(16).padStart(4, '0');

/** The dialog: the board, the file, the tool's state; then the confirmation and the writing. */
export async function installFirmware(hooks: InstallHooks): Promise<boolean> {
  const { dialogs, browser } = hooks;
  const title = tr('Install Firmware');
  const { repository, release, boards } = await hooks.plans();
  let plan =
    boards.find((board) => board.profile === hooks.current) ??
    boards[0] ??
    (null as FirmwarePlan | null);
  let file: { name: string; data: Uint8Array } | null = null;
  let erase = false;
  let problem = '';
  let said = '';
  let waiting = false;
  const releasePage = `${repository}/releases/tag/${release}`;

  const chosen = await dialogs.custom<{
    plan: FirmwarePlan;
    file: { name: string; data: Uint8Array };
    target: Target;
    erase: boolean;
  } | null>(
    title,
    (finish) => {
      const missing = plan ? missingTool(plan.method, browser) : '';
      const state = plan ? missing : tr('No firmware of the board repository for this board.');
      const pick = async () => {
        if (!plan) return;
        const [picked] = await pickFiles(SUFFIXES[plan.method], false);
        if (picked) {
          file = { name: picked.name, data: new Uint8Array(await picked.arrayBuffer()) };
          problem = '';
        }
        dialogs.refresh();
      };
      const bootloader = async () => {
        if (!browser.serial || waiting) return;
        let port: SerialPort;
        try {
          port = await browser.serial.requestPort();
        } catch {
          return; // the chooser was closed
        }
        waiting = true;
        problem = '';
        dialogs.refresh();
        try {
          await hooks.releasePort();
          await hooks.bootloader(port);
          said = tr('The board restarts in its bootloader; Refresh when it is there.');
        } catch (error) {
          problem = error instanceof Error ? error.message : String(error);
        }
        waiting = false;
        dialogs.refresh();
      };
      const install = async () => {
        if (!plan || waiting) return;
        if (!file) {
          problem = tr('Choose the firmware file first.');
          dialogs.refresh();
          return;
        }
        let image: Segment | null = null;
        try {
          checkFirmware(file.name, file.data, plan.method);
          if (plan.method === 'dfu') image = oneImage(parseDfuSe(file.data));
        } catch (error) {
          problem = error instanceof Error ? error.message : String(error);
          dialogs.refresh();
          return;
        }
        // in the click, as the browser asks: its chooser of the port, the device or the folder
        let target: Target;
        try {
          if (plan.method === 'esptool' && browser.serial)
            target = { method: 'esptool', port: await browser.serial.requestPort() };
          else if (plan.method === 'dfu' && browser.usb && image)
            target = {
              method: 'dfu',
              device: await browser.usb.requestDevice({ filters: [ST_DFU] }),
              image,
            };
          else if (plan.method === 'uf2' && browser.pickFolder) {
            const drive = await browser.pickFolder();
            const family = plan.family ?? 'UF2';
            if (!(await isUf2Drive(drive, family))) {
              problem = tr(
                'no {family} drive: put the board in its bootloader, then install again.',
                { family },
              );
              dialogs.refresh();
              return;
            }
            target = { method: 'uf2', drive };
          } else return;
        } catch {
          return; // the chooser was closed, or nothing was there
        }
        finish({ plan, file, target, erase });
      };
      return html`
        <div class="row">
          <label for="firmware-board">${tr('Board')}</label>
          <select
            id="firmware-board"
            ?disabled=${waiting}
            @change=${(event: Event) => {
              const id = (event.target as HTMLSelectElement).value;
              const next = boards.find((board) => board.profile === id) ?? null;
              if (next?.method !== plan?.method || next?.file !== plan?.file) file = null;
              plan = next;
              erase = false;
              problem = '';
              said = '';
              dialogs.refresh();
            }}
          >
            ${boards.map(
              (board) =>
                html`<option value=${board.profile} ?selected=${board === plan}>
                  ${board.name}
                </option>`,
            )}
          </select>
        </div>
        ${
          plan
            ? html`
                <div class="row">
                  <span>${tr('Written with')}</span>
                  <span data-testid="firmware-method">${tr(METHODS[plan.method])}</span>
                </div>
                <div class="row">
                  <span>${tr('Firmware')}</span>
                  <a
                    href=${releasePage}
                    target="_blank"
                    rel="noopener"
                    data-testid="firmware-release"
                    >${tr('{file}, release {release} of the board repository', {
                      file: plan.file,
                      release: plan.release,
                    })}</a
                  >
                </div>
                <div class="row">
                  <button
                    type="button"
                    data-testid="firmware-file"
                    ?disabled=${waiting}
                    @click=${pick}
                  >
                    ${tr('Browse…')}
                  </button>
                  <span data-testid="firmware-name"
                    >${file ? `${file.name} (${file.data.length} B)` : tr('No file chosen')}</span
                  >
                </div>
                <p data-testid="firmware-steps">${tr(STEPS[plan.method])}</p>
                ${
                  plan.method === 'esptool'
                    ? html`<label class="choice">
                        <input
                          id="firmware-erase"
                          type="checkbox"
                          .checked=${erase}
                          ?disabled=${waiting}
                          @change=${(event: Event) =>
                            (erase = (event.target as HTMLInputElement).checked)}
                        />
                        ${tr('Erase the whole flash first: the files on the board are lost')}
                      </label>`
                    : nothing
                }
              `
            : nothing
        }
        ${state ? html`<p class="detail" data-testid="firmware-state">${state}</p>` : nothing}
        ${said ? html`<p class="detail" data-testid="firmware-said">${said}</p>` : nothing}
        ${problem ? html`<p class="detail" role="alert">${problem}</p>` : nothing}
        <div class="buttons">
          ${
            plan && plan.method !== 'esptool'
              ? html`<button
                  type="button"
                  ?disabled=${waiting || !browser.serial}
                  title=${browser.serial ? '' : tr('This browser has no Web Serial: the board works in Chrome or Edge')}
                  @click=${bootloader}
                >
                  ${tr('Restart in Bootloader')}
                </button>`
              : nothing
          }
          <button type="button" ?disabled=${waiting} @click=${() => finish(null)}>
            ${tr('Close')}
          </button>
          <button
            type="button"
            class="primary"
            ?disabled=${waiting || !plan || !!missing}
            @click=${install}
          >
            ${tr('Install')}
          </button>
        </div>
      `;
    },
    null,
    true,
    () => !waiting,
  );
  if (!chosen) return false;

  const { target } = chosen;
  const kept =
    chosen.plan.method === 'esptool' && chosen.erase
      ? tr('The whole flash is erased first: the files on the board are lost.')
      : chosen.plan.method === 'dfu'
        ? tr('The files in /flash are kept.')
        : tr('The files on the board are kept.');
  let question: string;
  if (target.method === 'esptool') {
    const info = target.port.getInfo();
    const port = `USB ${hex(info.usbVendorId)}:${hex(info.usbProductId)}`;
    question = tr('Write the firmware to the board on {port}?', { port });
  } else if (target.method === 'dfu') question = tr('Write the firmware to the STM32 in DFU mode?');
  else question = tr('Copy the firmware to the drive of the RP2350 bootloader?');
  const go = await dialogs.message(
    title,
    `${question}\n\n${kept}`,
    [
      { label: tr('No'), value: false },
      { label: tr('Yes'), value: true, primary: true },
    ],
    false,
  );
  if (!go) return false;
  await hooks.releasePort();

  const { plan: chosenPlan, file: chosenFile } = chosen;
  const done =
    target.method === 'dfu'
      ? tr('Done. Press RESET on the board to start the new firmware.')
      : tr('Done. The board restarts with the new firmware.');
  return runFlash(dialogs, title, chosenFile.name, chosenFile.data.length, done, async (report) => {
    report.line(tr('Firmware: {file}', { file: chosenFile.name }));
    await write(hooks, chosenPlan, chosenFile, target, chosen.erase, report);
  });
}

async function write(
  hooks: InstallHooks,
  plan: FirmwarePlan,
  file: { name: string; data: Uint8Array },
  target: Target,
  erase: boolean,
  report: FlashReport,
): Promise<void> {
  if (target.method === 'esptool') {
    const choice: FlashChoice = {
      name: file.name,
      data: file.data,
      address: address(plan.address),
      erase,
      baud: ESPTOOL_BAUD,
      chip: plan.chip,
    };
    await hooks.esptool(target.port, choice, report);
  } else if (target.method === 'dfu') {
    report.line(
      tr('{size} bytes from {address}', {
        size: target.image.data.length,
        address: `0x${target.image.address.toString(16).padStart(8, '0')}`,
      }),
    );
    await hooks.dfu(target.device, target.image, report);
  } else {
    report.line(tr('Copying to {drive}…', { drive: target.drive.name }));
    await copyUf2(target.drive, file.name, file.data);
    report.progress(file.data.length, file.data.length);
  }
}
