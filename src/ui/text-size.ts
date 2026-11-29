// Settings → Text Size, as upstream's ui/fonts.py (v0.9.3): the size of the code, in points, for
// the code editors, the signature line under them and the terminals; and the size of the rest of
// the interface, as a share of the IDE's font. Both are kept under the desktop's keys. Neither
// touches the canvas of the designer, which LVGL draws with the fonts of the project.
//
// The desktop applies the interface size from the next start (Qt's widgets do not all follow a
// new font of the application); a page follows the font of its root at once, so here both apply
// at once.
import { Settings } from '../storage/settings.ts';

export const CODE_KEY = 'fonts/codeSize';
export const INTERFACE_KEY = 'fonts/interfacePercent';
export const CODE_DEFAULT = 10;
export const CODE_MIN = 8;
export const CODE_MAX = 24;
export const INTERFACE_DEFAULT = 100;
export const INTERFACE_MIN = 90;
export const INTERFACE_MAX = 150;
/** The font of the IDE at 100% (src/theme.css), in CSS pixels. */
const INTERFACE_BASE_PX = 14;
/** The custom property the editors and the signature line take their size from. */
export const CODE_PROPERTY = '--lms-code-font-size';
/** What is sent on window when the sizes change. */
export const TEXT_SIZE_EVENT = 'lms-text-size';

export interface TextSizes {
  code: number;
  interface: number;
}

/** fonts.py _clamp: an integer within the range, the default for what is not a number. */
export function clamp(value: unknown, low: number, high: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(number) ? Math.max(low, Math.min(high, Math.trunc(number))) : fallback;
}

/**
 * The code size in CSS pixels, a whole number so xterm's cells stay sharp: 10 pt is 13 px, the
 * size the editors and terminals had before there was a setting.
 */
export function codePixels(points: number): number {
  return Math.round((points * 4) / 3);
}

let settings = new Settings();
let sizes: TextSizes | null = null;

function read(): TextSizes {
  return {
    code: clamp(settings.get<unknown>(CODE_KEY, CODE_DEFAULT), CODE_MIN, CODE_MAX, CODE_DEFAULT),
    interface: clamp(
      settings.get<unknown>(INTERFACE_KEY, INTERFACE_DEFAULT),
      INTERFACE_MIN,
      INTERFACE_MAX,
      INTERFACE_DEFAULT,
    ),
  };
}

/** The sizes chosen. */
export function textSizes(): TextSizes {
  return (sizes ??= read());
}

/** The code size in CSS pixels, for the terminals. */
export function codeFontPixels(): number {
  return codePixels(textSizes().code);
}

function apply(root: HTMLElement | undefined = globalThis.document?.documentElement): void {
  if (!root) return;
  const { code, interface: percent } = textSizes();
  root.style.setProperty(CODE_PROPERTY, `${codePixels(code)}px`);
  // only when it is not the default, so theme.css keeps the size it gives
  if (percent === INTERFACE_DEFAULT) root.style.removeProperty('font-size');
  else root.style.fontSize = `${(INTERFACE_BASE_PX * percent) / 100}px`;
}

/** At start: the sizes kept, on the page. */
export function installTextSizes(): void {
  sizes = read();
  apply();
}

/** fonts.py set_sizes: change one or both sizes, keep them, apply them; out of range is clamped. */
export function setTextSizes(change: Partial<TextSizes>): void {
  const old = textSizes();
  const next: TextSizes = {
    code: change.code === undefined ? old.code : clamp(change.code, CODE_MIN, CODE_MAX, old.code),
    interface:
      change.interface === undefined
        ? old.interface
        : clamp(change.interface, INTERFACE_MIN, INTERFACE_MAX, old.interface),
  };
  if (next.code === old.code && next.interface === old.interface) return;
  sizes = next;
  settings.set(CODE_KEY, next.code);
  settings.set(INTERFACE_KEY, next.interface);
  apply();
  globalThis.dispatchEvent?.(new CustomEvent(TEXT_SIZE_EVENT, { detail: { ...next } }));
}

/** For tests: another place to keep the sizes, read again. */
export function useTextSizeSettings(other: Settings): void {
  settings = other;
  sizes = null;
}
