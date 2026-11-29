// Settings → Text Size (src/ui/text-size.ts), as upstream's ui/fonts.py: sizes clamped, kept under
// the desktop's keys, read again.
import { afterEach, describe, expect, it } from 'vitest';
import { Settings, type SettingsBackend } from '../../src/storage/settings.ts';
import {
  CODE_KEY,
  INTERFACE_KEY,
  clamp,
  codePixels,
  setTextSizes,
  textSizes,
  useTextSizeSettings,
} from '../../src/ui/text-size.ts';

function memory(): SettingsBackend & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

describe('text sizes', () => {
  afterEach(() => useTextSizeSettings(new Settings(memory())));

  it('starts at the sizes of before: 10 pt, 13 px, and 100 %', () => {
    useTextSizeSettings(new Settings(memory()));
    expect(textSizes()).toEqual({ code: 10, interface: 100 });
    expect(codePixels(10)).toBe(13);
  });

  it('keeps the sizes, clamped, under the keys of the desktop', () => {
    const backend = memory();
    useTextSizeSettings(new Settings(backend));
    setTextSizes({ code: 14, interface: 120 });
    expect(backend.values.get(`lms.${CODE_KEY}`)).toBe('14');
    expect(backend.values.get(`lms.${INTERFACE_KEY}`)).toBe('120');
    setTextSizes({ code: 99, interface: 10 });
    expect(textSizes()).toEqual({ code: 24, interface: 90 });
    useTextSizeSettings(new Settings(backend));
    expect(textSizes()).toEqual({ code: 24, interface: 90 });
  });

  it('reads what is not a number as the default', () => {
    const backend = memory();
    backend.values.set(`lms.${CODE_KEY}`, '"not a number"');
    useTextSizeSettings(new Settings(backend));
    expect(textSizes().code).toBe(10);
    expect(clamp('12', 8, 24, 10)).toBe(12);
    expect(clamp(null, 8, 24, 10)).toBe(10);
  });
});
