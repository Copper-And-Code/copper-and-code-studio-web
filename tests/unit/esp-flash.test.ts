// Tools → Flash ESP32 Firmware… (src/app/esp-flash.ts): the address as esptool reads it, and what
// is asked of esptool-js, here a fake that records its calls.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let failWrite = false;

vi.mock('esptool-js', () => ({
  Transport: class {
    constructor(readonly port: unknown) {}
    async disconnect() {
      calls.push('disconnect');
    }
  },
  ESPLoader: class {
    constructor(readonly options: { baudrate: number; romBaudrate: number }) {
      calls.push(`loader ${options.baudrate} ${options.romBaudrate}`);
    }
    async main() {
      calls.push('main');
      return 'ESP32-S3 (QFN56) (revision v0.2)';
    }
    async eraseFlash() {
      calls.push('erase');
      return 0;
    }
    async writeFlash(options: {
      fileArray: { data: Uint8Array; address: number }[];
      flashMode: string;
      compress: boolean;
      reportProgress: (index: number, written: number, total: number) => void;
    }) {
      const [file] = options.fileArray;
      calls.push(
        `write ${file?.address} ${file?.data.length} ${options.flashMode} ${options.compress}`,
      );
      options.reportProgress(0, 2, 4);
      if (failWrite) throw new Error('Failed to write');
      options.reportProgress(0, 4, 4);
    }
    async after(mode: string) {
      calls.push(`after ${mode}`);
    }
  },
}));

const { esptoolFlasher, parseAddress } = await import('../../src/app/esp-flash.ts');

describe('parseAddress', () => {
  it('reads hexadecimal and decimal, and nothing else', () => {
    expect(parseAddress('0x0')).toBe(0);
    expect(parseAddress(' 0x10000 ')).toBe(0x10000);
    expect(parseAddress('0X1A')).toBe(26);
    expect(parseAddress('65536')).toBe(65536);
    for (const text of ['', '0x', '-1', '1e3', '0x1g', 'ten'])
      expect(parseAddress(text)).toBeNull();
  });
});

describe('esptoolFlasher', () => {
  beforeEach(() => {
    calls.length = 0;
    failWrite = false;
  });
  const choice = { name: 'fw.bin', data: new Uint8Array(4), address: 0, erase: true, baud: 460800 };

  it('finds the chip, erases, writes, resets and lets the port go', async () => {
    const lines: string[] = [];
    const progress: number[] = [];
    await esptoolFlasher({} as SerialPort, choice, {
      line: (text) => lines.push(text),
      progress: (written) => progress.push(written),
    });
    expect(calls).toEqual([
      'loader 460800 115200',
      'main',
      'erase',
      'write 0 4 keep true',
      'after hard_reset',
      'disconnect',
    ]);
    expect(lines[0]).toBe('Chip: ESP32-S3 (QFN56) (revision v0.2)');
    expect(progress).toEqual([2, 4]);
  });

  it('does not erase when not asked, and lets the port go after a failure', async () => {
    failWrite = true;
    await expect(
      esptoolFlasher(
        {} as SerialPort,
        { ...choice, erase: false, address: 0x10000 },
        {
          line: () => {},
          progress: () => {},
        },
      ),
    ).rejects.toThrow('Failed to write');
    expect(calls).toEqual([
      'loader 460800 115200',
      'main',
      'write 65536 4 keep true',
      'disconnect',
    ]);
  });
});
