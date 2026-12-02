// esptool-js over Web Serial, as `esptool write_flash` does on a PC: the writer of Device →
// Install Firmware… for the ESP32 boards (src/app/install-firmware.ts).
import { tr } from '../i18n/tr.ts';
import type { FlashReport } from './flash-report.ts';

/** What the dialog asks for. */
export interface FlashChoice {
  name: string;
  data: Uint8Array;
  address: number;
  erase: boolean;
  baud: number;
  /** firmware.BOARDS' chip, as esptool's --chip: another chip is refused. */
  chip?: string;
}

export type { FlashReport } from './flash-report.ts';

/** Writes a firmware through a port: esptool-js, or a fake in the tests. */
export type Flasher = (port: SerialPort, choice: FlashChoice, report: FlashReport) => Promise<void>;

/** "ESP32-S3 (QFN56) (revision v0.2)" → "esp32s3qfn56revisionv02": compared with --chip. */
const chipKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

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
    const found = await loader.main();
    report.line(tr('Chip: {name}', { name: found }));
    if (choice.chip && !chipKey(found).startsWith(chipKey(choice.chip))) {
      throw new Error(
        tr('The chip of the board is {found}, not {chip}.', { found, chip: choice.chip }),
      );
    }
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
