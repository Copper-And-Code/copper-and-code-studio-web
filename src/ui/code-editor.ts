// The editor of the Code tab and of file tabs, as upstream's ui/code/editor.py CodeEditor:
// Python highlighting, line numbers, completion, the lines with errors marked.
import { captureOptions } from '../capture/options.ts';
import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  autocompletion,
  closeBrackets,
  completionKeymap,
  completionStatus,
  currentCompletions,
  selectedCompletionIndex,
  startCompletion,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  insertNewline,
  insertTab,
} from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import {
  Compartment,
  EditorState,
  type Extension,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { LitElement, css, html } from 'lit';
import { setTextSizes, textSizes } from './text-size.ts';

/**
 * ui/code/highlighter.py with ui/theme.py's CodeColors: keywords, strings, comments, numbers and
 * errors in the colours of the desktop, light or dark as the system (src/theme.css).
 */
const highlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.bool,
      tags.null,
      tags.self,
    ],
    color: 'var(--code-keyword)',
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' },
  { tag: [tags.comment, tags.lineComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: tags.number, color: 'var(--code-number)' },
  { tag: tags.invalid, color: 'var(--code-error)' },
]);

/** The editor's own parts in the IDE's colours, which follow the system's light or dark. */
const look = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--panel)' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg)',
    color: 'var(--muted)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLine, .cm-activeLineGutter': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: 'var(--selection)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 18%, transparent)' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--panel)',
    color: 'var(--text)',
    border: '1px solid var(--border)',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'var(--accent)',
    color: 'var(--on-accent)',
  },
});

/** What completes the dotted name before the cursor: names, or [label, text to insert]. */
export type CompletionProvider = (
  qualified: string,
) => (string | [string, string])[] | Promise<(string | [string, string])[]>;

/** core/actions.py CURSOR: where the cursor goes after an action is inserted. */
const CURSOR = '§';

/** A line and a column of the text, both from 1, as lmsCapture.editor() gives them. */
export interface TextPoint {
  line: number;
  column: number;
}

/** What lmsCapture.editor() says of an editor (docs/capture.md). */
export interface EditorCapture {
  text: string;
  caret: TextPoint;
  selection: { from: TextPoint; to: TextPoint } | null;
  visible: { first: number; last: number };
  completion: { open: boolean; options: string[]; selected: number | null };
}

/** Capture mode: the list opens and updates as soon as the answer is there, with no wait. */
const CAPTURE_TIMING = captureOptions.enabled
  ? { activateOnTypingDelay: 0, interactionDelay: 0, updateSyncTime: 0 }
  : {};

/** editor=plain: the text exactly as typed; Enter is a new line, Tab a tab. */
const PLAIN = captureOptions.enabled && captureOptions.editor === 'plain';

const setErrors = StateEffect.define<number[]>();
const errorLine = Decoration.line({ class: 'cm-error-line' });

/** The lines with an error: a red band, as CodeEditor.show_errors paints them. */
const errorLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(lines, transaction) {
    lines = lines.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setErrors)) continue;
      const builder = new RangeSetBuilder<Decoration>();
      const doc = transaction.state.doc;
      for (const number of [...new Set(effect.value)].sort((a, b) => a - b)) {
        if (number >= 1 && number <= doc.lines) {
          const line = doc.line(number);
          builder.add(line.from, line.from, errorLine);
        }
      }
      lines = builder.finish();
    }
    return lines;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export class CodeEditor extends LitElement {
  static override properties = {
    label: {},
  };

  label = 'Code';
  private view: EditorView | null = null;
  private readonly editable = new Compartment();
  private pendingText = '';
  private loading = false;
  private locked = false;
  provider: CompletionProvider = () => [];
  /** Called on every change typed by the user, not on setText. */
  onChange: (text: string) => void = () => {};

  static override styles = css`
    :host {
      display: block;
      min-height: 0;
      height: 100%;
      border: 1px solid var(--border);
      border-radius: 4px;
      overflow: hidden;
      background: var(--panel);
    }
    .host {
      height: 100%;
    }
    .cm-editor {
      height: 100%;
      /* Settings → Text Size (src/ui/text-size.ts) */
      font-size: var(--lms-code-font-size, 13px);
    }
    .cm-editor.cm-focused {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
    .cm-scroller {
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
    }
    .cm-error-line {
      background: color-mix(in srgb, var(--danger) 18%, transparent);
    }
    .cm-gutters {
      background: var(--bg);
      color: var(--muted);
      border-right: 1px solid var(--border);
    }
    .cm-activeLine,
    .cm-activeLineGutter {
      background: color-mix(in srgb, var(--accent) 8%, transparent);
    }
    .cm-content {
      caret-color: var(--text);
    }
    .cm-editor {
      color: var(--text);
    }
  `;

  override firstUpdated(): void {
    const host = this.renderRoot.querySelector<HTMLElement>('.host');
    if (!host) return;
    this.view = new EditorView({
      parent: host,
      root: this.renderRoot as ShadowRoot,
      state: this.state(this.pendingText),
    });
    // not passive: Ctrl+wheel would otherwise zoom the whole page
    host.addEventListener('wheel', (event) => this.wheel(event), { passive: false });
  }

  /** Wheel deltas not yet a step of Ctrl+wheel: a touchpad sends many small ones. */
  private wheeled = 0;

  /**
   * editor.py wheelEvent: Ctrl+wheel changes the size of the code, as in most editors; it is
   * kept in Settings → Text Size. A step is a notch of a mouse wheel.
   */
  private wheel(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const notch =
      event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
        ? 100
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 3
          : 1;
    this.wheeled += event.deltaY;
    const steps = Math.trunc(this.wheeled / notch);
    if (!steps) return;
    this.wheeled -= steps * notch;
    // the wheel away from one makes the text larger, as a wheel up does
    setTextSizes({ code: textSizes().code - steps });
  }

  private state(text: string): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        history(),
        // capture mode: a cursor that does not blink, the same in every frame
        drawSelection(captureOptions.enabled ? { cursorBlinkRate: 0 } : {}),
        indentUnit.of('    '),
        bracketMatching(),
        this.typing(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        syntaxHighlighting(highlight),
        look,
        python(),
        keymap.of([
          ...completionKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        errorLines,
        this.editable.of(EditorView.editable.of(!this.locked)),
        // in the Tab order also when read-only, so the code can be read from the keyboard
        EditorView.contentAttributes.of({ 'aria-label': this.label, tabindex: '0' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !this.loading) this.onChange(update.state.doc.toString());
        }),
      ],
    });
  }

  /** What the editor does while one types: indent, close brackets, complete; none with plain. */
  private typing(): Extension {
    if (PLAIN)
      return Prec.highest(
        keymap.of([
          { key: 'Enter', run: insertNewline },
          { key: 'Tab', run: insertTab },
        ]),
      );
    return [
      indentOnInput(),
      closeBrackets(),
      autocompletion({ override: [(context) => this.complete(context)], ...CAPTURE_TIMING }),
    ];
  }

  private async complete(context: CompletionContext): Promise<CompletionResult | null> {
    const word = context.matchBefore(/[A-Za-z_][\w.]*$/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    const qualified = word.text;
    const dot = qualified.lastIndexOf('.');
    if (dot < 0 && !context.explicit && qualified.length < 2) return null;
    const entries = await this.provider(qualified);
    if (!entries.length) return null;
    const options: Completion[] = entries.map((entry) =>
      typeof entry === 'string'
        ? { label: entry }
        : {
            label: entry[0],
            apply: (view: EditorView, _completion: Completion, from: number, to: number) =>
              this.insertAt(view, from, to, entry[1]),
          },
    );
    return { from: word.from + dot + 1, options, validFor: /^\w*$/ };
  }

  /**
   * CodeEditor.insert_code: the code without its CURSOR mark (§), the cursor left at the mark;
   * after a dot, the completion opens again.
   */
  private insertAt(view: EditorView, from: number, to: number, code: string): void {
    const mark = code.indexOf(CURSOR);
    const text = code.replace(CURSOR, '');
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + (mark >= 0 ? mark : text.length) },
      scrollIntoView: true,
    });
    // after the double click that asked for it, the focus would stay on the list (mark_line);
    // WebKit puts the caret at the start when the editor takes the focus back: set it again
    const anchor = view.state.selection.main.anchor;
    const inserted = view.state.doc;
    setTimeout(() => {
      view.focus();
      // only if nothing was typed meanwhile: then the caret is where the typing left it
      if (view.state.doc === inserted) view.dispatch({ selection: { anchor } });
      if (code.endsWith('.')) startCompletion(view);
    }, 0);
  }

  /**
   * CodePanel.insert_action: on a line that has text the code goes on a new line below, with
   * its indentation; then insert_code.
   */
  insertCode(code: string): void {
    const view = this.view;
    if (!view || this.locked) return;
    view.focus();
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    if (line.text.trim()) {
      const indent = /^\s*/.exec(line.text)?.[0] ?? '';
      view.dispatch({ changes: { from: line.to, insert: `\n${indent}` } });
      const at = line.to + 1 + indent.length;
      this.insertAt(view, at, at, code);
    } else {
      this.insertAt(view, head, head, code);
    }
  }

  get text(): string {
    return this.view?.state.doc.toString() ?? this.pendingText;
  }

  /** lmsCapture.editor(): the text, the caret, the lines in view, the completion list. */
  captureState(): EditorCapture | null {
    const view = this.view;
    if (!view) return null;
    const state = view.state;
    const point = (position: number): TextPoint => {
      const line = state.doc.lineAt(position);
      return { line: line.number, column: position - line.from + 1 };
    };
    const main = state.selection.main;
    const scroller = view.scrollDOM.getBoundingClientRect();
    const first = view.lineBlockAtHeight(scroller.top - view.documentTop);
    const last = view.lineBlockAtHeight(scroller.bottom - view.documentTop - 1);
    const open = completionStatus(state) === 'active' && currentCompletions(state).length > 0;
    return {
      text: state.doc.toString(),
      caret: point(main.head),
      selection: main.empty ? null : { from: point(main.from), to: point(main.to) },
      visible: {
        first: state.doc.lineAt(first.from).number,
        last: state.doc.lineAt(last.from).number,
      },
      completion: {
        open,
        options: open ? currentCompletions(state).map((option) => option.label) : [],
        selected: open ? selectedCompletionIndex(state) : null,
      },
    };
  }

  /** No completion asked and not answered yet: for lmsCapture.idle(). */
  get settled(): boolean {
    return !this.view || completionStatus(this.view.state) !== 'pending';
  }

  /**
   * lmsCapture.editorPoint: where a line and column of the text are in the viewport, in CSS
   * pixels, the middle of the caret there; null when not in view.
   */
  pointAt(line: number, column: number): { x: number; y: number } | null {
    const view = this.view;
    if (!view || line < 1 || line > view.state.doc.lines) return null;
    const text = view.state.doc.line(line);
    if (column < 1 || column > text.length + 1) return null;
    const coords = view.coordsAtPos(text.from + column - 1);
    if (!coords) return null;
    const scroller = view.scrollDOM.getBoundingClientRect();
    const y = (coords.top + coords.bottom) / 2;
    if (y < scroller.top || y > scroller.bottom) return null;
    return { x: coords.left, y };
  }

  /** lmsCapture.paste: as Ctrl+V with the text on the clipboard, one undo step. */
  paste(text: string): boolean {
    const view = this.view;
    if (!view || this.locked) return false;
    view.focus();
    view.dispatch({
      ...view.state.replaceSelection(text.replace(/\r\n?/g, '\n')),
      userEvent: 'input.paste',
      scrollIntoView: true,
    });
    return true;
  }

  /** New text, as when another file is opened: the undo history starts again. */
  setText(text: string): void {
    this.pendingText = text;
    if (!this.view) return;
    this.loading = true;
    try {
      this.view.setState(this.state(text));
    } finally {
      this.loading = false;
    }
  }

  /** Replaces the text keeping the undo history, as an outside change (undo in the project). */
  replaceText(text: string): void {
    if (!this.view || text === this.text) return;
    this.loading = true;
    try {
      this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
    } finally {
      this.loading = false;
    }
  }

  set readOnly(value: boolean) {
    this.locked = value;
    this.view?.dispatch({
      effects: this.editable.reconfigure(EditorView.editable.of(!value)),
    });
  }

  get readOnly(): boolean {
    return this.locked;
  }

  showErrors(lines: number[]): void {
    this.view?.dispatch({ effects: setErrors.of(lines) });
  }

  goToLine(line: number): void {
    const view = this.view;
    if (!view) return;
    const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
    view.dispatch({ selection: { anchor: target.from }, scrollIntoView: true });
    view.focus();
  }

  override focus(): void {
    this.view?.focus();
  }

  override render() {
    return html`<div class="host"></div>`;
  }
}

customElements.define('lms-code-editor', CodeEditor);

declare global {
  interface HTMLElementTagNameMap {
    'lms-code-editor': CodeEditor;
  }
}
