// Device → Install Firmware… (src/app/install-firmware.ts): the checks of firmware.check_file, what
// a browser lacks, the drive of a UF2 bootloader, and the restart in the bootloader.
import { describe, expect, it } from 'vitest';
import {
  type Drive,
  FirmwareFileError,
  checkFirmware,
  copyUf2,
  isUf2Drive,
  missingTool,
  serialBootloader,
} from '../../src/app/install-firmware.ts';

const UF2 = Uint8Array.from([0x55, 0x46, 0x32, 0x0a, 0x57, 0x51, 0x5d, 0x9e, 0]);

describe('checkFirmware', () => {
  it('takes the file of the method, by its name and its first bytes', () => {
    checkFirmware('ESP32_4848S040-v0.1.8.bin', Uint8Array.from([0xe9, 0]), 'esptool');
    checkFirmware('FK743M5-XIH6-v0.1.8.DFU', new TextEncoder().encode('DfuSe\x01'), 'dfu');
    checkFirmware('WAVESHARE_RP2350_TOUCH_LCD_4-v0.1.8.uf2', UF2, 'uf2');
  });

  it('refuses another kind of file, or one that is not what it says', () => {
    expect(() => checkFirmware('fw.hex', Uint8Array.from([0xe9]), 'esptool')).toThrow(
      'fw.hex: this board takes a .bin file',
    );
    expect(() => checkFirmware('fw.bin', Uint8Array.from([0]), 'esptool')).toThrow(
      'fw.bin: not an ESP32 image (it does not start with 0xE9)',
    );
    expect(() => checkFirmware('fw.dfu', Uint8Array.from([0]), 'dfu')).toThrow(
      'fw.dfu: not a DfuSe file',
    );
    expect(() => checkFirmware('fw.uf2', UF2.slice(1), 'uf2')).toThrow(FirmwareFileError);
  });
});

describe('missingTool', () => {
  const none = { serial: null, usb: null, pickFolder: null };
  it('says what the browser lacks for the method, and nothing when it has it', () => {
    expect(missingTool('esptool', none)).toMatch(/Web Serial/);
    expect(missingTool('dfu', none)).toMatch(/WebUSB/);
    expect(missingTool('uf2', none)).toMatch(/folder of the PC/);
    const all = {
      serial: {} as Serial,
      usb: {} as USB,
      pickFolder: async () => ({}) as Drive,
    };
    for (const method of ['esptool', 'dfu', 'uf2'] as const)
      expect(missingTool(method, all)).toBe('');
  });
});

/** A folder of the PC as File System Access gives it, in memory. */
function folder(files: Record<string, string | Uint8Array>): Drive & { closed: string[] } {
  const closed: string[] = [];
  return {
    name: 'RP2350',
    closed,
    async getFileHandle(name, options) {
      if (!(name in files) && !options?.create) throw new DOMException('', 'NotFoundError');
      return {
        getFile: async () => ({ text: async () => String(files[name]) }),
        createWritable: async () => ({
          write: async (data: Uint8Array) => void (files[name] = data),
          close: async () => void closed.push(name),
        }),
      };
    },
  };
}

describe('the drive of a UF2 bootloader', () => {
  it('is the folder whose INFO_UF2.TXT names the family', async () => {
    const info = 'UF2 Bootloader v1.0\nModel: Raspberry Pi RP2350\nBoard-ID: RP2350\n';
    expect(await isUf2Drive(folder({ 'INFO_UF2.TXT': info }), 'RP2350')).toBe(true);
    expect(await isUf2Drive(folder({ 'INFO_UF2.TXT': 'Board-ID: RPI-RP2' }), 'RP2350')).toBe(false);
    expect(await isUf2Drive(folder({}), 'RP2350')).toBe(false);
  });

  it('gets the file copied, and closed', async () => {
    const files: Record<string, string | Uint8Array> = {};
    const drive = folder(files);
    await copyUf2(drive, 'fw.uf2', UF2);
    expect(files['fw.uf2']).toEqual(UF2);
    expect(drive.closed).toEqual(['fw.uf2']);
  });
});

describe('serialBootloader', () => {
  it('stops the program, calls machine.bootloader() and lets the port go', async () => {
    const written: string[] = [];
    const events: string[] = [];
    const port = {
      open: async (options: SerialOptions) => void events.push(`open ${options.baudRate}`),
      close: async () => void events.push('close'),
      writable: {
        getWriter: () => ({
          write: async (data: Uint8Array) => void written.push(new TextDecoder().decode(data)),
          releaseLock: () => void events.push('release'),
        }),
      },
    } as unknown as SerialPort;
    await serialBootloader(port);
    expect(written).toEqual(['\r\x03\x03', 'import machine\rmachine.bootloader()\r']);
    expect(events).toEqual(['open 115200', 'release', 'close']);
  });
});
