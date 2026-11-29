// Tools → Flash ESP32 Firmware…: the firmware of an ESP32 written from the browser, with Espressif's
// esptool-js over Web Serial, as `esptool write-flash` does on a PC (upstream's
// tools/esp32_kit/README.md, section 1). The file is one the user downloaded and picks from the
// PC. Only on the web: the desktop IDE has no such tool (docs/decisions.md).
import { html, nothing } from 'lit';
import { tr } from '../i18n/tr.ts';
import type { Settings } from '../storage/settings.ts';
import { pickFiles } from '../storage/download.ts';
import type { Dialogs } from '../ui/dialogs.ts';

/** What the dialog asks for. */
export interface FlashChoice {
  name: string;
  data: Uint8Array;
  address: number;
  erase: boolean;
  baud: number;
}

/** What the flashing reports while it runs. */
export interface FlashReport {
  line(text: string): void;
  /** Bytes written of the file, of its whole size. */
  progress(written: number, total: number): void;
}

/** Writes a firmware through a port: esptool-js, or a fake in the tests. */
export type Flasher = (port: SerialPort, choice: FlashChoice, report: FlashReport) => Promise<void>;

export const BAUD_RATES = [115200, 230400, 460800, 921600];
const KEY = 'tools/espFlash';

/** "0x10000", "65536": an address of the flash; null for what is not one. */
export function parseAddress(text: string): number | null {
  const value = text.trim().toLowerCase();
  const number = /^0x[0-9a-f]+$/.test(value)
    ? Number.parseInt(value.slice(2), 16)
    : /^[0-9]+$/.test(value)
      ? Number.parseInt(value, 10)
      : Number.NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

/** esptool-js, loaded when it is first used: it is not part of the IDE's first script. */
export const esptoolFlasher: Flasher = async (port, choice, report) => {
  const { ESPLoader, Transport } = await import('esptool-js');
  const transport = new Transport(port, false);
  const loader = new ESPLoader({
    transport,
    baudrate: choice.baud,
    romBaudrate: 115200,
    terminal: {
      clean: () => {},
      writeLine: (text: string) => report.line(text),
      write: (text: string) => report.line(text),
    },
  });
  try {
    report.line(tr('Chip: {name}', { name: await loader.main() }));
    if (choice.erase) {
      report.line(tr('Erasing the whole flash…'));
      await loader.eraseFlash();
    }
    await loader.writeFlash({
      fileArray: [{ data: choice.data, address: choice.address }],
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (_index, written, total) => report.progress(written, total),
    });
    await loader.after('hard_reset');
  } finally {
    await transport.disconnect().catch(() => {});
  }
};

interface Hooks {
  dialogs: Dialogs;
  settings: Settings;
  serial: Serial | null;
  /** The board the IDE is connected to, which holds the port: it is let go first. */
  connected: () => boolean;
  disconnect: () => Promise<void>;
  flasher: Flasher;
}

/** The dialog: the file, the address, erase or not, the rate; then the port, then the writing. */
export async function flashEsp32(hooks: Hooks): Promise<boolean> {
  const { dialogs, settings, serial } = hooks;
  if (!serial) {
    await dialogs.notice(
      tr('Flash ESP32 Firmware'),
      tr('Writing a firmware needs a browser with Web Serial, such as Chrome or Edge on a PC.'),
    );
    return false;
  }
  if (hooks.connected()) {
    const go = await dialogs.message(
      tr('Flash ESP32 Firmware'),
      tr('The IDE is connected to a board, on the port the firmware may need. Disconnect it?'),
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
  let address = settings.get<string>(`${KEY}/address`, '0x0');
  let erase = settings.get<boolean>(`${KEY}/erase`, true);
  let baud = settings.get<number>(`${KEY}/baud`, 460800);
  if (!BAUD_RATES.includes(baud)) baud = 460800;
  let problem = '';

  const chosen = await dialogs.custom<{ port: SerialPort; choice: FlashChoice } | null>(
    tr('Flash ESP32 Firmware'),
    (finish) => html`
      <p>
        ${tr(
          'The firmware file is one you downloaded, e.g. from the release of the board. The board must be on a USB serial port; some go into their bootloader only with BOOT held while RESET is pressed.',
        )}
      </p>
      <div class="row">
        <button
          type="button"
          data-testid="esp-flash-file"
          @click=${async () => {
            const [picked] = await pickFiles('.bin', false);
            if (picked) {
              file = { name: picked.name, data: new Uint8Array(await picked.arrayBuffer()) };
              problem = '';
            }
            dialogs.refresh();
          }}
        >
          ${tr('Choose Firmware…')}
        </button>
        <span data-testid="esp-flash-name"
          >${file ? `${file.name} (${file.data.length} B)` : tr('No file chosen')}</span
        >
      </div>
      <div class="row">
        <label for="esp-address">${tr('Address')}</label>
        <input
          id="esp-address"
          .value=${address}
          @input=${(event: Event) => (address = (event.target as HTMLInputElement).value)}
        />
      </div>
      <div class="row">
        <label for="esp-baud">${tr('Speed')}</label>
        <select
          id="esp-baud"
          @change=${(event: Event) => (baud = Number((event.target as HTMLSelectElement).value))}
        >
          ${BAUD_RATES.map(
            (rate) => html`<option value=${rate} ?selected=${rate === baud}>${rate} baud</option>`,
          )}
        </select>
      </div>
      <label class="choice">
        <input
          id="esp-erase"
          type="checkbox"
          .checked=${erase}
          @change=${(event: Event) => (erase = (event.target as HTMLInputElement).checked)}
        />
        ${tr('Erase the whole flash first (saved WiFi networks and files too)')}
      </label>
      ${problem ? html`<p class="detail" role="alert">${problem}</p>` : nothing}
      <div class="buttons">
        <button type="button" @click=${() => finish(null)}>${tr('Cancel')}</button>
        <button
          type="button"
          class="primary"
          @click=${async () => {
            const at = parseAddress(address);
            problem = !file
              ? tr('Choose the firmware file first.')
              : at === null
                ? tr('The address is not a number: write it as 0x0 or 65536.')
                : '';
            if (problem || !file || at === null) {
              dialogs.refresh();
              return;
            }
            let port: SerialPort;
            try {
              // in the click, as the browser asks: its chooser of the ports
              port = await serial.requestPort();
            } catch {
              return; // the chooser was closed
            }
            settings.set(`${KEY}/address`, address.trim());
            settings.set(`${KEY}/erase`, erase);
            settings.set(`${KEY}/baud`, baud);
            finish({ port, choice: { ...file, address: at, erase, baud } });
          }}
        >
          ${tr('Flash')}
        </button>
      </div>
    `,
    null,
  );
  if (!chosen) return false;
  return run(dialogs, hooks.flasher, chosen.port, chosen.choice);
}

/** The writing, in a dialog that stays until it ends: a log and a bar, then Close. */
async function run(
  dialogs: Dialogs,
  flasher: Flasher,
  port: SerialPort,
  choice: FlashChoice,
): Promise<boolean> {
  const lines: string[] = [];
  let written = 0;
  let total = choice.data.length;
  let state: 'running' | 'done' | 'failed' = 'running';
  const report: FlashReport = {
    line: (text) => {
      lines.push(text.replace(/\s+$/, ''));
      if (lines.length > 400) lines.splice(0, lines.length - 400);
      dialogs.refresh();
    },
    progress: (done, size) => {
      written = done;
      total = size;
      dialogs.refresh();
    },
  };
  const finished = flasher(port, choice, report).then(
    () => {
      state = 'done';
      report.line(tr('The firmware is written; the board starts again.'));
    },
    (error: unknown) => {
      state = 'failed';
      report.line(
        tr('The firmware was not written: {error}', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    },
  );
  const shown = dialogs.custom<boolean>(
    tr('Flash ESP32 Firmware'),
    (finish) => html`
      <p data-testid="esp-flash-state">
        ${
          state === 'running'
            ? tr('Writing {name}…', { name: choice.name })
            : state === 'done'
              ? tr('Done.')
              : tr('Failed.')
        }
      </p>
      <progress
        data-testid="esp-flash-progress"
        max=${total || 1}
        .value=${written}
        style="width: 100%"
      ></progress>
      <pre
        data-testid="esp-flash-log"
        style="max-height: 16rem; overflow: auto; white-space: pre-wrap; font-size: 0.85em"
      >
${lines.join('\n')}</pre>
      <div class="buttons">
        <button
          type="button"
          class="primary"
          ?disabled=${state === 'running'}
          @click=${() => finish(state === 'done')}
        >
          ${tr('Close')}
        </button>
      </div>
    `,
    false,
    false,
    // Escape does not close it while the port is in use
    () => state !== 'running',
  );
  await finished;
  dialogs.refresh();
  return shown;
}
