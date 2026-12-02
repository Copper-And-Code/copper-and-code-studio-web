// A DfuSe file as the tests need one: tests/unit/firmware-image.test.ts and
// tests/e2e/install-firmware.spec.ts.
// Its own CRC, without the source's modules: Playwright loads this file in Node, where the
// translations of tr() do not load. tests/unit/firmware-image.test.ts checks the source's.

/** CRC-32 without its final inversion, as a DFU suffix has it. */
function dfuCrc(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return crc >>> 0;
}

/** A DfuSe file as ST's tools and MicroPython's dfu.py make it. */
export function dfuse(elements: { address: number; data: number[] }[]): Uint8Array {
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
