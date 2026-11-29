// Tools → Flash STM32 Firmware… (src/app/stm32-flash.ts): what is asked of the `dfu` package,
// here a fake that records its calls and plays its events.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let ending: 'end' | 'error after write' | 'error before write' = 'end';

vi.mock('dfu', () => ({
  WebDFU: class {
    interfaces = [
      { name: '@Option Bytes  /0x5200201C/01*128 e' },
      { name: '@Internal Flash  /0x08000000/16*128Kg' },
    ];
    properties = { TransferSize: 2048, ManifestationTolerant: true };
    currentInterfaceSettings?: { name: string };
    dfuseStartAddress = Number.NaN;
    async init() {
      calls.push('init');
    }
    async connect(index: number) {
      calls.push(`connect ${index}`);
      this.currentInterfaceSettings = this.interfaces[index];
    }
    getDfuseSegment(address: number) {
      return address >= 0x08000000 && address < 0x08200000 ? {} : null;
    }
    write(size: number, data: ArrayBuffer) {
      calls.push(`write ${size} ${data.byteLength} at 0x${this.dfuseStartAddress.toString(16)}`);
      const handlers = new Map<string, (...args: unknown[]) => void>();
      setTimeout(() => {
        handlers.get('erase/start')?.();
        if (ending === 'error before write') {
          handlers.get('error')?.(new Error('DFU DOWNLOAD failed'));
          return;
        }
        handlers.get('write/process')?.(data.byteLength, data.byteLength);
        handlers.get('write/end')?.();
        if (ending === 'end') handlers.get('end')?.();
        else handlers.get('error')?.(new Error('ControlTransferIn failed: NotFoundError'));
      }, 0);
      return {
        events: {
          on: (name: string, handler: (...args: unknown[]) => void) => handlers.set(name, handler),
        },
      };
    }
    async close() {
      calls.push('close');
    }
  },
}));

const { webDfuFlasher } = await import('../../src/app/stm32-flash.ts');

describe('webDfuFlasher', () => {
  beforeEach(() => {
    calls.length = 0;
    ending = 'end';
  });
  const image = { address: 0x08000000, data: new Uint8Array(4096) };
  const run = async () => {
    const lines: string[] = [];
    await webDfuFlasher({} as USBDevice, image, { line: (t) => lines.push(t), progress: () => {} });
    return lines;
  };

  it('writes the internal flash, not the option bytes, from the image address', async () => {
    const lines = await run();
    expect(calls).toEqual(['init', 'connect 1', 'write 2048 4096 at 0x8000000', 'close']);
    expect(lines).toContain('Memory: @Internal Flash  /0x08000000/16*128Kg');
  });

  it('takes the device going away after the writing for the bootloader leaving', async () => {
    ending = 'error after write';
    const lines = await run();
    expect(lines).toContain('The device left the bootloader before its last status was read.');
  });

  it('fails when the writing fails, and lets the device go', async () => {
    ending = 'error before write';
    await expect(run()).rejects.toThrow('DFU DOWNLOAD failed');
    expect(calls.at(-1)).toBe('close');
  });

  it('refuses an address outside the memory of the device', async () => {
    await expect(
      webDfuFlasher(
        {} as USBDevice,
        { address: 0x20000000, data: new Uint8Array(1) },
        {
          line: () => {},
          progress: () => {},
        },
      ),
    ).rejects.toThrow('The address 0x20000000 is not in the memory of the device.');
    expect(calls).not.toContain('write');
  });
});
