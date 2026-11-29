// The Device Console, as upstream's DeviceConsole (ui/device_panel.py): a terminal that sends each
// key to the board as it is typed, Ctrl-C and Ctrl-D buttons, Clear, and Cancel operation while
// the IDE uses the board. Messages of the IDE are grey, so they are not taken for the board's.
import { captureOptions } from '../capture/options.ts';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';
import xtermCss from '@xterm/xterm/css/xterm.css?inline';
import { LitElement, css, html, nothing, unsafeCSS } from 'lit';
import { tr } from '../i18n/tr.ts';
import { openTerminal } from './terminal.ts';
import { TEXT_SIZE_EVENT, codeFontPixels } from './text-size.ts';

export class DeviceConsole extends LitElement {
  static override properties = {
    ready: { state: true },
    busy: { state: true },
    reason: { state: true },
  };

  ready = false;
  busy = false;
  reason = '';
  private terminal: Terminal | null = null;
  private fit: FitAddon | null = null;
  private observer: ResizeObserver | null = null;
  private textSize: (() => void) | null = null;
  private written = '';
  private column = 0;
  /** focusTerminal() asked before the terminal was there. */
  private wantsFocus = false;
  /** Bytes typed, for the board. */
  onKeys: (data: Uint8Array) => void = () => {};
  onCancel: () => void = () => {};

  static override styles = [
    unsafeCSS(xtermCss),
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        gap: 4px;
      }
      .terminal {
        flex: 1 1 0;
        min-height: 60px;
        background: #000;
        padding: 4px;
        border-radius: 4px;
        overflow: hidden;
      }
      .row {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      .row .grow {
        flex: 1;
      }
      .status {
        color: var(--muted);
        font-size: 0.85rem;
      }
    `,
  ];

  override firstUpdated(): void {
    const host = this.renderRoot.querySelector<HTMLElement>('.terminal');
    if (!host) return;
    // xterm.js comes after the IDE's first script (terminal.ts): what was written meanwhile is
    // in `written`
    void openTerminal(host, {
      convertEol: true, // a lone LF becomes CR LF, as on a serial terminal
      cursorBlink: !captureOptions.enabled,
      fontSize: codeFontPixels(),
      scrollback: 5000,
      theme: { background: '#000000' },
    }).then(
      ({ terminal, fit }) => {
        const encoder = new TextEncoder();
        terminal.onData((data) => {
          if (this.ready) this.onKeys(encoder.encode(data));
        });
        this.terminal = terminal;
        this.fit = fit;
        if (host.offsetParent !== null) fit.fit();
        if (this.written) terminal.write(this.written);
        if (this.wantsFocus) terminal.focus();
        this.wantsFocus = false;
      },
      () => {}, // not loaded: the board still works, what it prints is in `written`
    );
    this.observer = new ResizeObserver(() => {
      if (host.offsetParent !== null) this.fit?.fit();
    });
    this.observer.observe(host);
    // Settings → Text Size: the terminal's cells, measured again
    this.textSize = () => {
      if (!this.terminal) return;
      this.terminal.options.fontSize = codeFontPixels();
      if (host.offsetParent !== null) this.fit?.fit();
    };
    window.addEventListener(TEXT_SIZE_EVENT, this.textSize);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.observer?.disconnect();
    if (this.textSize) window.removeEventListener(TEXT_SIZE_EVENT, this.textSize);
  }

  private feed(text: string): void {
    this.written = (this.written + text).slice(-200_000);
    const last = text.lastIndexOf('\n');
    this.column = last < 0 ? this.column + text.length : text.length - last - 1;
    this.terminal?.write(text);
  }

  /** What the board printed. */
  write(text: string): void {
    if (text) this.feed(text);
  }

  /** A message of the IDE, on a line of its own and in grey. */
  message(text: string): void {
    if (!text) return;
    const lead = this.column ? '\r\n' : '';
    const body = text.replace(/\n+$/, '').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    this.feed(`${lead}\x1b[90m${body}\x1b[0m\r\n`);
  }

  clear(): void {
    this.written = '';
    this.column = 0;
    this.terminal?.reset();
  }

  focusTerminal(): void {
    if (this.terminal) this.terminal.focus();
    else this.wantsFocus = true;
  }

  /** What the console received, escapes left out: for tests. */
  get text(): string {
    // eslint-disable-next-line no-control-regex
    return this.written.replace(/\x1b\[[0-9;]*m/g, '');
  }

  private key(data: number): void {
    this.onKeys(new Uint8Array([data]));
  }

  override render() {
    return html`
      ${
        this.reason && !this.ready
          ? html`<div class="status" role="status" data-testid="device-console-status">
              ${this.reason}
            </div>`
          : nothing
      }
      <div
        class="terminal"
        data-testid="device-terminal"
        data-capture="device-console"
        aria-label=${tr('Device Console')}
      ></div>
      <div class="row">
        <button
          type="button"
          title=${tr('Stop the running program, as Ctrl-C in the terminal')}
          ?disabled=${!this.ready}
          @click=${() => this.key(0x03)}
        >
          Ctrl-C
        </button>
        <button
          type="button"
          title=${tr('Soft reset of the board from its prompt, as Ctrl-D in the terminal')}
          ?disabled=${!this.ready}
          @click=${() => this.key(0x04)}
        >
          Ctrl-D
        </button>
        <button type="button" @click=${() => this.clear()}>${tr('Clear')}</button>
        <span class="grow"></span>
        <button
          type="button"
          data-testid="device-cancel"
          ?disabled=${!this.busy}
          @click=${() => this.onCancel()}
        >
          ${tr('Cancel operation')}
        </button>
      </div>
    `;
  }
}

customElements.define('lms-device-console', DeviceConsole);

declare global {
  interface HTMLElementTagNameMap {
    'lms-device-console': DeviceConsole;
  }
}
