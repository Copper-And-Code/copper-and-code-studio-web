// The firmware files of the boards (src/board/firmware-image.ts): DfuSe, Intel HEX and plain
// images, and the one image the DFU writer is given.
import { describe, expect, it } from 'vitest';
import {
  FirmwareError,
  dfuCrc,
  oneImage,
  parseDfuSe,
  parseIntelHex,
  readFirmware,
} from '../../src/board/firmware-image.ts';

/** A DfuSe file as ST's tools and MicroPython's dfu.py make it. */
function dfuse(elements: { address: number; data: number[] }[]): Uint8Array {
  const body: number[] = [];
  const u32 = (value: number) =>
    [value, value >>> 8, value >>> 16, value >>> 24].map((b) => b & 0xff);
  for (const element of elements)
    body.push(...u32(element.address), ...u32(element.data.length), ...element.data);
  const target = [...'Target'].map((c) => c.charCodeAt(0));
  target.push(
    0,
    ...u32(1),
    ...new Array(255).fill(0),
    ...u32(body.length),
    ...u32(elements.length),
  );
  const image = [...target, ...body];
  const prefix = [...'DfuSe'].map((c) => c.charCodeAt(0));
  prefix.push(1, ...u32(11 + image.length), 1);
  const file = [
    ...prefix,
    ...image,
    0xff,
    0xff,
    0x11,
    0xdf,
    0x83,
    0x04,
    0x1a,
    0x01,
    0x55,
    0x46,
    0x44,
    16,
  ];
  const crc = dfuCrc(Uint8Array.from(file));
  return Uint8Array.from([...file, ...u32(crc)]);
}

describe('parseDfuSe', () => {
  it('reads the elements with their addresses', () => {
    const file = dfuse([
      { address: 0x08000000, data: [1, 2, 3] },
      { address: 0x08020000, data: [4] },
    ]);
    const segments = parseDfuSe(file);
    expect(segments.map((s) => [s.address, [...s.data]])).toEqual([
      [0x08000000, [1, 2, 3]],
      [0x08020000, [4]],
    ]);
  });

  it('refuses a damaged file, one cut short, and what is not one', () => {
    const file = dfuse([{ address: 0x08000000, data: [1, 2, 3] }]);
    const damaged = file.slice();
    damaged[300] = (damaged[300] ?? 0) ^ 1;
    expect(() => parseDfuSe(damaged)).toThrow(/CRC/);
    expect(() => parseDfuSe(file.subarray(0, 200))).toThrow(FirmwareError);
    expect(() => parseDfuSe(new TextEncoder().encode('not a firmware at all, no'))).toThrow(
      /DfuSe/,
    );
  });
});

describe('parseIntelHex', () => {
  const hex = [':020000040800F2', ':0400000001020304F2', ':020004000506EF', ':00000001FF'].join(
    '\n',
  );

  it('reads the data at their linear addresses, joining what follows on', () => {
    const segments = parseIntelHex(hex);
    expect(segments.map((s) => [s.address, [...s.data]])).toEqual([
      [0x08000000, [1, 2, 3, 4, 5, 6]],
    ]);
  });

  it('says what is wrong, and where', () => {
    expect(() => parseIntelHex(hex.replace(':0400000001020304F2', ':0400000001020304F3'))).toThrow(
      'A wrong checksum at line 2.',
    );
    expect(() => parseIntelHex(':0400000001020304F2')).toThrow(/no end record/);
    expect(() => parseIntelHex('hello\n:00000001FF')).toThrow('Not an Intel HEX line: line 1.');
  });
});

describe('oneImage', () => {
  it('fills a gap with erased flash, and refuses overlaps and far parts', () => {
    const image = oneImage([
      { address: 0x10, data: Uint8Array.from([3]) },
      { address: 0x0c, data: Uint8Array.from([1, 2]) },
    ]);
    expect(image.address).toBe(0x0c);
    expect([...image.data]).toEqual([1, 2, 0xff, 0xff, 3]);
    expect(() =>
      oneImage([
        { address: 0, data: new Uint8Array(4) },
        { address: 2, data: new Uint8Array(4) },
      ]),
    ).toThrow(/overlap/);
    expect(() =>
      oneImage([
        { address: 0, data: new Uint8Array(1) },
        { address: 0x08000000, data: new Uint8Array(1) },
      ]),
    ).toThrow(/too far apart/);
  });
});

describe('readFirmware', () => {
  it('goes by the extension, a .bin at the address given', () => {
    const bin = readFirmware('fw.BIN', Uint8Array.from([9]), 0x08000000);
    expect(bin).toEqual([{ address: 0x08000000, data: Uint8Array.from([9]) }]);
    const dfu = readFirmware('fw.dfu', dfuse([{ address: 0x08000000, data: [7] }]), 0);
    expect(dfu[0]?.address).toBe(0x08000000);
  });
});
