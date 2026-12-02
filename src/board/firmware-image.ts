// The firmware files of the STM32 boards, read into what is written where: a DfuSe file (.dfu,
// ST's container, with the addresses in it, as the board repository releases them).

/** Bytes to write from an address of the flash. */
export interface Segment {
  address: number;
  data: Uint8Array;
}

import { tr } from '../i18n/tr.ts';

export class FirmwareError extends Error {}

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

/** The CRC of a DFU suffix: CRC-32 without its final inversion, as dfu-util computes it. */
export function dfuCrc(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return crc >>> 0;
}

/** A DfuSe file (UM0391): its prefix, targets and elements, and the DFU suffix with its CRC. */
export function parseDfuSe(bytes: Uint8Array): Segment[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 11 + 16 || text(bytes.subarray(0, 5)) !== 'DfuSe') {
    throw new FirmwareError(tr('Not a DfuSe file: it does not start with "DfuSe".'));
  }
  const suffix = bytes.subarray(bytes.length - 16);
  if (text(suffix.subarray(8, 11)) !== 'UFD') {
    throw new FirmwareError(tr('The DfuSe file has no DFU suffix.'));
  }
  if (dfuCrc(bytes.subarray(0, bytes.length - 4)) !== view.getUint32(bytes.length - 4, true)) {
    throw new FirmwareError(tr('The DfuSe file is damaged: its CRC does not match.'));
  }
  const targets = view.getUint8(10);
  const segments: Segment[] = [];
  let at = 11;
  const need = (size: number) => {
    if (at + size > bytes.length - 16) throw new FirmwareError(tr('The DfuSe file is cut short.'));
  };
  for (let target = 0; target < targets; target++) {
    need(274);
    if (text(bytes.subarray(at, at + 6)) !== 'Target') {
      throw new FirmwareError(tr('The DfuSe file is damaged: a target is not where it should be.'));
    }
    const elements = view.getUint32(at + 270, true);
    at += 274;
    for (let element = 0; element < elements; element++) {
      need(8);
      const address = view.getUint32(at, true);
      const size = view.getUint32(at + 4, true);
      at += 8;
      need(size);
      segments.push({ address, data: bytes.slice(at, at + size) });
      at += size;
    }
  }
  if (!segments.length) throw new FirmwareError(tr('The DfuSe file has nothing to write.'));
  return segments;
}

/** The largest gap between two segments that is filled to make one image: erased flash, 0xFF. */
export const MAX_GAP = 1 << 20;

/**
 * The segments as one image from the first address, the gaps filled with 0xFF as erased flash
 * reads: the DFU writer leaves the bootloader after one image, so it is written at once.
 */
export function oneImage(segments: Segment[]): Segment {
  const sorted = [...segments].sort((a, b) => a.address - b.address);
  const first = sorted[0];
  if (!first) throw new FirmwareError(tr('There is nothing to write.'));
  let end = first.address;
  for (const segment of sorted) {
    if (segment.address < end) throw new FirmwareError(tr('Two parts of the firmware overlap.'));
    if (segment.address - end > MAX_GAP) {
      throw new FirmwareError(
        tr('Parts of the firmware are too far apart ({from} to {to}).', {
          from: `0x${end.toString(16)}`,
          to: `0x${segment.address.toString(16)}`,
        }),
      );
    }
    end = segment.address + segment.data.length;
  }
  const data = new Uint8Array(end - first.address).fill(0xff);
  for (const segment of sorted) data.set(segment.data, segment.address - first.address);
  return { address: first.address, data };
}
