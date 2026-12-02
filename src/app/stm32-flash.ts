// DFU over WebUSB, with ST's DfuSe extensions, as dfu-util does on a PC: the writer of Device →
// Install Firmware… for the STM32 boards, from the chip's own USB bootloader
// (src/app/install-firmware.ts).
import type { Segment } from '../board/firmware-image.ts';
import { tr } from '../i18n/tr.ts';
import type { FlashReport } from './flash-report.ts';

/** ST's DFU bootloader in the system memory of every STM32 with USB. */
export const ST_DFU = { vendorId: 0x0483, productId: 0xdf11 };

/** Writes one image through a DFU device: the `dfu` package, or a fake in the tests. */
export type DfuFlasher = (device: USBDevice, image: Segment, report: FlashReport) => Promise<void>;

/** The `dfu` package (Flipper's WebDFU), loaded when it is first used. */
export const webDfuFlasher: DfuFlasher = async (device, image, report) => {
  const { WebDFU } = await import('dfu');
  const dfu = new WebDFU(
    device,
    { forceInterfacesName: true },
    { info: (text) => report.line(text), warning: (text) => report.line(text), progress: () => {} },
  );
  try {
    await dfu.init();
    // the internal flash, not the option bytes or the OTP area the bootloader also offers
    const index = Math.max(
      0,
      dfu.interfaces.findIndex((one) => one.name?.startsWith('@Internal Flash')),
    );
    if (!dfu.interfaces.length) throw new Error(tr('The device has no DFU interface.'));
    await dfu.connect(index);
    report.line(tr('Memory: {name}', { name: dfu.currentInterfaceSettings?.name ?? '?' }));
    if (dfu.getDfuseSegment(image.address) === null) {
      throw new Error(
        tr('The address {address} is not in the memory of the device.', {
          address: `0x${image.address.toString(16)}`,
        }),
      );
    }
    dfu.dfuseStartAddress = image.address;
    const size = dfu.properties?.TransferSize || 1024;
    const data = image.data.buffer.slice(
      image.data.byteOffset,
      image.data.byteOffset + image.data.byteLength,
    ) as ArrayBuffer;
    let written = false;
    await new Promise<void>((resolve, reject) => {
      const writing = dfu.write(size, data, dfu.properties?.ManifestationTolerant ?? true);
      writing.events.on('erase/start', () => report.line(tr('Erasing the sectors it needs…')));
      writing.events.on('erase/process', (done, total) => report.progress(done, total));
      writing.events.on('write/start', () => report.line(tr('Writing…')));
      writing.events.on('write/process', (done, total) => report.progress(done, total));
      writing.events.on('write/end', () => (written = true));
      writing.events.on('end', () => resolve());
      writing.events.on('error', (error: unknown) => {
        // the bootloader leaves for the firmware as soon as it has it: the device goes away
        // while its last status is asked, as dfu-util also reports
        if (written) {
          report.line(tr('The device left the bootloader before its last status was read.'));
          resolve();
        } else reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  } finally {
    await dfu.close().catch(() => {});
  }
};
