// The dialog a firmware is written in (Tools → Flash ESP32 Firmware…, Flash STM32 Firmware…): what
// is being done, a bar and the log, then Close; it stays until the writing ends.
import { html } from 'lit';
import { tr } from '../i18n/tr.ts';
import type { Dialogs } from '../ui/dialogs.ts';

/** What the flashing reports while it runs. */
export interface FlashReport {
  line(text: string): void;
  /** Bytes written of the image, of its whole size. */
  progress(written: number, total: number): void;
}

/** The writing, in a dialog that stays until it ends: a log and a bar, then Close. */
export async function runFlash(
  dialogs: Dialogs,
  title: string,
  name: string,
  size: number,
  work: (report: FlashReport) => Promise<void>,
): Promise<boolean> {
  const lines: string[] = [];
  let written = 0;
  let total = size;
  let state: 'running' | 'done' | 'failed' = 'running';
  const report: FlashReport = {
    line: (text) => {
      lines.push(text.replace(/\s+$/, ''));
      if (lines.length > 400) lines.splice(0, lines.length - 400);
      dialogs.refresh();
    },
    progress: (done, size) => {
      written = done;
      total = size;
      dialogs.refresh();
    },
  };
  const finished = work(report).then(
    () => {
      state = 'done';
      report.line(tr('The firmware is written; the board starts again.'));
    },
    (error: unknown) => {
      state = 'failed';
      report.line(
        tr('The firmware was not written: {error}', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    },
  );
  const shown = dialogs.custom<boolean>(
    title,
    (finish) => html`
      <p data-testid="flash-state">
        ${
          state === 'running'
            ? tr('Writing {name}…', { name })
            : state === 'done'
              ? tr('Done.')
              : tr('Failed.')
        }
      </p>
      <progress
        data-testid="flash-progress"
        max=${total || 1}
        .value=${written}
        style="width: 100%"
      ></progress>
      <pre
        data-testid="flash-log"
        style="max-height: 16rem; overflow: auto; white-space: pre-wrap; font-size: 0.85em"
      >
${lines.join('\n')}</pre>
      <div class="buttons">
        <button
          type="button"
          class="primary"
          ?disabled=${state === 'running'}
          @click=${() => finish(state === 'done')}
        >
          ${tr('Close')}
        </button>
      </div>
    `,
    false,
    false,
    // Escape does not close it while the port is in use
    () => state !== 'running',
  );
  await finished;
  dialogs.refresh();
  return shown;
}
