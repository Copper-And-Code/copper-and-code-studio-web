// The firmware files of the STM32 boards (src/board/firmware-image.ts): DfuSe, and the one image
// the DFU writer is given.
import { describe, expect, it } from 'vitest';
import { FirmwareError, oneImage, parseDfuSe } from '../../src/board/firmware-image.ts';
import { dfuse } from '../dfuse.ts';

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
