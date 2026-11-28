import { describe, expect, it } from 'vitest';
import { FileTabs } from '../../src/app/file-tabs.ts';
import type { MpyCross } from '../../src/mpy/mpy-cross.ts';
import type { PythonBridge } from '../../src/py/bridge.ts';
import { MemoryStore } from '../../src/storage/memory-store.ts';
import type { FileStore } from '../../src/storage/store.ts';
import type { Dialogs } from '../../src/ui/dialogs.ts';

/** A store whose write takes its time, as the board's does over the serial port. */
class SlowStore extends MemoryStore {
  /** Lets the write under way finish. */
  finish: () => void = () => {};
  private entered: () => void = () => {};
  /** Resolves when a write has started. */
  readonly writing = new Promise<void>((resolve) => (this.entered = resolve));

  override async write(path: string, data: Uint8Array) {
    if (path !== 'notes.txt') return super.write(path, data);
    this.entered();
    await new Promise<void>((resolve) => (this.finish = resolve));
    return super.write(path, data);
  }
}

describe('FileTabs', () => {
  it('keeps as unsaved what is typed while the file is being written', async () => {
    const store = new SlowStore('workspace');
    await store.write('other.txt', new Uint8Array());
    store.files.set('notes.txt', new TextEncoder().encode('one'));
    const files = new FileTabs(
      new Map<string, FileStore>([['workspace', store]]),
      {} as Dialogs,
      {} as PythonBridge,
      {} as MpyCross,
      () => {},
      () => {},
    );
    const tab = await files.open({ store: 'workspace', path: 'notes.txt' });
    if (!tab) throw new Error('not opened');
    files.edit(tab, 'one two');
    const saving = files.save(tab);
    await store.writing;
    files.edit(tab, 'one two three');
    store.finish();
    expect(await saving).toBe(true);
    expect(new TextDecoder().decode((await store.read('notes.txt')) ?? undefined)).toBe('one two');
    // "three" is not in the file: the tab still has changes, and closing it asks
    expect(files.modified(tab)).toBe(true);
    expect(files.title(tab)).toBe('notes.txt *');
  });

  it('a tab closed again while its save is being written closes that tab only', async () => {
    const store = new SlowStore('board');
    store.files.set('notes.txt', new TextEncoder().encode('one'));
    store.files.set('other.txt', new TextEncoder().encode('kept'));
    // the answers to "Save changes to …?", in the order they are asked
    const answers = ['save', 'discard'];
    const asked: string[] = [];
    const dialogs = {
      message: async (_title: string, text: string) => {
        asked.push(text);
        return answers.shift();
      },
      notice: async () => {},
    } as unknown as Dialogs;
    const files = new FileTabs(
      new Map<string, FileStore>([['board', store]]),
      dialogs,
      {} as PythonBridge,
      {} as MpyCross,
      () => {},
      () => {},
    );
    const notes = await files.open({ store: 'board', path: 'notes.txt' });
    const other = await files.open({ store: 'board', path: 'other.txt' });
    if (!notes || !other) throw new Error('not opened');
    files.edit(notes, 'one two');
    files.edit(other, 'kept, with changes');
    // ×, Save: the board takes seconds to write; × again meanwhile
    const first = files.close(notes);
    await store.writing;
    const second = files.close(notes);
    store.finish();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    // the tab was asked about once, and the other tab is still there with its text
    expect(asked).toEqual(['Save changes to notes.txt?']);
    expect(files.tabs).toEqual([other]);
    expect(files.modified(other)).toBe(true);
    expect(new TextDecoder().decode((await store.read('notes.txt')) ?? undefined)).toBe('one two');
  });

  it('a file opened again while it is being read is one tab', async () => {
    // a file of the board takes seconds to read: a second double click comes meanwhile
    const store = new MemoryStore('board');
    store.files.set('main.py', new TextEncoder().encode('print(1)\n'));
    const read = store.read.bind(store);
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    store.read = async (path) => {
      await released;
      return read(path);
    };
    const files = new FileTabs(
      new Map<string, FileStore>([['board', store]]),
      {} as Dialogs,
      {} as PythonBridge,
      { compile: async () => ({ code: 0, output: '', mpy: null }) } as unknown as MpyCross,
      () => {},
      () => {},
    );
    const first = files.open({ store: 'board', path: 'main.py' });
    const second = files.open({ store: 'board', path: 'main.py' });
    release();
    const tab = await first;
    expect(tab).not.toBeNull();
    expect(await second).toBe(tab);
    expect(files.tabs).toHaveLength(1);
    // once read, it can be opened and closed as before
    expect(await files.open({ store: 'board', path: 'main.py' })).toBe(tab);
  });

  it('the tabs of the files under a renamed folder follow it', async () => {
    const store = new MemoryStore('board');
    for (const path of ['flash/app/main.py', 'flash/app/lib/x.py', 'flash/apple.py']) {
      store.files.set(path, new TextEncoder().encode('pass\n'));
    }
    const files = new FileTabs(
      new Map<string, FileStore>([['board', store]]),
      {} as Dialogs,
      {} as PythonBridge,
      { compile: async () => ({ code: 0, output: '', mpy: null }) } as unknown as MpyCross,
      () => {},
      () => {},
    );
    for (const path of store.files.keys()) await files.open({ store: 'board', path });
    files.renamed('board', 'flash/app', 'flash/game');
    // "apple.py" starts with the old name and is not in the folder
    expect(files.tabs.map((tab) => tab.location.path)).toEqual([
      'flash/game/main.py',
      'flash/game/lib/x.py',
      'flash/apple.py',
    ]);
    // a file renamed is its own tab only, and another place is not touched
    files.renamed('board', 'flash/apple.py', 'flash/pear.py');
    files.renamed('workspace', 'flash/game', 'flash/other');
    expect(files.tabs.map((tab) => tab.location.path)).toEqual([
      'flash/game/main.py',
      'flash/game/lib/x.py',
      'flash/pear.py',
    ]);
  });
});

/** FileTabs on stores in memory, with dialogs that answer from a list and record what they say. */
function bench(options: { answers?: unknown[]; compile?: MpyCross['compile'] } = {}) {
  const workspace = new MemoryStore('workspace', 'Workspace');
  const examples = new MemoryStore('examples', 'Examples');
  /** Once its files are there: the examples cannot be written. */
  const lock = () => void Object.defineProperty(examples, 'readOnly', { value: true });
  const said: string[] = [];
  const statuses: string[] = [];
  const copied: string[] = [];
  const answers = [...(options.answers ?? [])];
  const dialogs = {
    notice: async (_title: string, text: string) => void said.push(text),
    message: async (_title: string, text: string) => {
      said.push(text);
      return answers.shift();
    },
    askText: async (_title: string, text: string) => {
      said.push(text);
      return answers.shift() ?? null;
    },
  } as unknown as Dialogs;
  const python = {
    call: async (method: string, output: string) =>
      method === 'syntax_errors' ? [{ line: 2, message: output.trim() }] : null,
  } as unknown as PythonBridge;
  const mpyCross = {
    compile: options.compile ?? (async () => ({ code: 0, output: '', mpy: null })),
  } as unknown as MpyCross;
  const files = new FileTabs(
    new Map<string, FileStore>([
      ['workspace', workspace],
      ['examples', examples],
    ]),
    dialogs,
    python,
    mpyCross,
    (message) => void statuses.push(message),
    (folder) => void copied.push(`${folder.store}:${folder.path}`),
  );
  /** Through write(), so that the folders of the path exist too. */
  const put = (store: MemoryStore, path: string, text: string) =>
    store.write(path, new TextEncoder().encode(text));
  const text = async (store: MemoryStore, path: string) =>
    new TextDecoder().decode((await store.read(path)) ?? undefined);
  return { files, workspace, examples, lock, said, statuses, copied, put, text };
}

describe('FileTabs: what cannot be opened', () => {
  it('says why, and makes no tab', async () => {
    const { files, workspace, said, put } = bench();
    expect(await files.open({ store: 'workspace', path: 'gone.py' })).toBeNull();
    workspace.files.set('picture.bin', new Uint8Array([1, 0, 2]));
    expect(await files.open({ store: 'workspace', path: 'picture.bin' })).toBeNull();
    await put(workspace, 'big.txt', 'x'.repeat(2 * 1024 * 1024 + 1));
    expect(await files.open({ store: 'workspace', path: 'big.txt' })).toBeNull();
    expect(await files.open({ store: 'nowhere', path: 'a.py' })).toBeNull();
    expect(said).toEqual([
      'No such file: gone.py',
      'picture.bin is not a text file the editor can open.',
      'big.txt is not a text file the editor can open.',
      'No such place: nowhere',
    ]);
    expect(files.tabs).toEqual([]);
  });

  it('keeps the line endings of a file, and writes them back', async () => {
    const { files, workspace, put, text } = bench();
    await put(workspace, 'dos.txt', 'one\r\ntwo\r\n');
    const tab = await files.open({ store: 'workspace', path: 'dos.txt' });
    if (!tab) throw new Error('not opened');
    expect(tab.text).toBe('one\ntwo\n');
    files.edit(tab, 'one\ntwo\nthree\n');
    expect(files.anyModified).toBe(true);
    expect(await files.save(tab)).toBe(true);
    expect(await text(workspace, 'dos.txt')).toBe('one\r\ntwo\r\nthree\r\n');
    expect(files.anyModified).toBe(false);
    expect(files.get(tab.id)).toBe(tab);
  });
});

describe('FileTabs: a file changed outside the IDE', () => {
  it('Save does not replace the other version at once: a notice first, then Save or Reload', async () => {
    const { files, workspace, put, text, statuses } = bench();
    await put(workspace, 'notes.txt', 'mine');
    const tab = await files.open({ store: 'workspace', path: 'notes.txt' });
    if (!tab) throw new Error('not opened');
    files.edit(tab, 'mine, changed here');
    await put(workspace, 'notes.txt', 'changed by another program');
    expect(await files.save(tab)).toBe(false);
    expect(tab.notice).toContain('The file changed on disk');
    expect(tab.offerReload).toBe(true);
    expect(await text(workspace, 'notes.txt')).toBe('changed by another program');
    // Reload takes the other version, and the tab has no changes
    await files.reload(tab);
    expect(tab.text).toBe('changed by another program');
    expect(files.modified(tab)).toBe(false);
    expect(tab.notice).toBe('');
    expect(tab.version).toBe(2);
    // again, and this time Save a second time: the version here wins
    files.edit(tab, 'mine again');
    await put(workspace, 'notes.txt', 'theirs again');
    expect(await files.save(tab)).toBe(false);
    expect(await files.save(tab)).toBe(true);
    expect(await text(workspace, 'notes.txt')).toBe('mine again');
    expect(statuses.at(-1)).toBe('Saved notes.txt');
  });

  it('when the page comes back: reloaded if untouched here, a notice if changed here, a notice if deleted', async () => {
    const { files, workspace, put } = bench();
    await put(workspace, 'a.txt', 'a');
    await put(workspace, 'b.txt', 'b');
    await put(workspace, 'c.txt', 'c');
    const [a, b, c] = await Promise.all(
      ['a.txt', 'b.txt', 'c.txt'].map((path) => files.open({ store: 'workspace', path })),
    );
    if (!a || !b || !c) throw new Error('not opened');
    files.edit(b, 'b, changed here');
    await put(workspace, 'a.txt', 'a, changed outside');
    await put(workspace, 'b.txt', 'b, changed outside');
    workspace.files.delete('c.txt');
    await files.refreshFromStores();
    expect(a.text).toBe('a, changed outside');
    expect(a.notice).toBe('');
    expect(b.text).toBe('b, changed here');
    expect(b.notice).toContain('Reload loses your changes');
    expect(b.offerReload).toBe(true);
    expect(c.notice).toBe('The file was deleted on disk: Save writes it again.');
    expect(c.offerReload).toBe(false);
    // Save writes the deleted file again
    files.edit(c, 'c again');
    expect(await files.save(c)).toBe(true);
    expect(workspace.files.has('c.txt')).toBe(true);
  });

  it('a store that fails to write leaves the tab with its changes, and says why', async () => {
    const { files, workspace, put, said } = bench();
    await put(workspace, 'notes.txt', 'one');
    const tab = await files.open({ store: 'workspace', path: 'notes.txt' });
    if (!tab) throw new Error('not opened');
    files.edit(tab, 'one two');
    workspace.write = async () => {
      throw new Error('The disk is full.');
    };
    expect(await files.save(tab)).toBe(false);
    expect(said).toEqual(['The disk is full.']);
    expect(files.modified(tab)).toBe(true);
  });
});

describe('FileTabs: a file of the examples', () => {
  it('is saved into a copy of its folder in the workspace, with the tabs of the folder', async () => {
    const { files, workspace, examples, lock, put, text, copied, said } = bench({
      answers: ['mine'],
    });
    await put(examples, 'shell/shell.py', 'print(1)\n');
    await put(examples, 'shell/ansi.py', 'X = 1\n');
    await put(examples, 'other/main.py', 'pass\n');
    lock();
    const shell = await files.open({ store: 'examples', path: 'shell/shell.py' });
    const ansi = await files.open({ store: 'examples', path: 'shell/ansi.py' });
    const other = await files.open({ store: 'examples', path: 'other/main.py' });
    if (!shell || !ansi || !other) throw new Error('not opened');
    files.edit(shell, 'print(2)\n');
    // the program about to run is the one of the copy
    expect(await files.saveProgram({ store: 'examples', path: 'shell/shell.py' })).toEqual({
      store: 'workspace',
      path: 'mine/shell.py',
    });
    expect(said[0]).toContain('The examples cannot be changed. The folder shell is copied');
    expect(await text(workspace, 'mine/shell.py')).toBe('print(2)\n');
    expect(await text(workspace, 'mine/ansi.py')).toBe('X = 1\n');
    expect(await text(examples, 'shell/shell.py')).toBe('print(1)\n');
    expect(copied).toEqual(['workspace:mine']);
    expect(shell.location).toEqual({ store: 'workspace', path: 'mine/shell.py' });
    expect(ansi.location).toEqual({ store: 'workspace', path: 'mine/ansi.py' });
    expect(other.location).toEqual({ store: 'examples', path: 'other/main.py' });
  });

  it('is not saved when the name is refused, or the folder there is kept', async () => {
    const { files, workspace, examples, lock, put, said } = bench({
      answers: [null, 'a/b', 'taken', false],
    });
    await put(examples, 'shell/shell.py', 'print(1)\n');
    lock();
    await put(workspace, 'taken/readme.txt', 'kept');
    const tab = await files.open({ store: 'examples', path: 'shell/shell.py' });
    if (!tab) throw new Error('not opened');
    files.edit(tab, 'print(2)\n');
    expect(await files.save(tab)).toBe(false); // Cancel
    expect(await files.save(tab)).toBe(false); // a name with a slash
    expect(said.at(-1)).toBe('A name without / or \\, please.');
    expect(await files.save(tab)).toBe(false); // the folder exists: No
    expect(said.at(-1)).toContain('taken already exists in the workspace');
    expect([...workspace.files.keys()]).toEqual(['taken/readme.txt']);
    expect(tab.location.store).toBe('examples');
    expect(files.modified(tab)).toBe(true);
    // a program in that folder does not run, then: its changes were not saved
    expect(await files.saveProgram({ store: 'examples', path: 'shell/shell.py' })).toBeNull();
  });
});

describe('FileTabs: the syntax check of a Python file', () => {
  it('shows what mpy-cross says, and nothing when it cannot be asked', async () => {
    let fail = false;
    const { files, workspace, put } = bench({
      compile: async (_name, source) => {
        if (fail) throw new Error('mpy-cross: not loaded');
        const text = typeof source === 'string' ? source : new TextDecoder().decode(source);
        return text.includes('= =')
          ? { code: 1, output: 'SyntaxError: invalid syntax\n', mpy: null }
          : { code: 0, output: '', mpy: new Uint8Array([77]) };
      },
    });
    await put(workspace, 'main.py', 'x = 1\n');
    const tab = await files.open({ store: 'workspace', path: 'main.py' });
    if (!tab) throw new Error('not opened');
    expect(await files.checkSyntax(tab)).toEqual([]);
    files.edit(tab, 'x = 1\ny = = 2\n');
    expect(await files.checkSyntax(tab)).toEqual([
      { line: 2, message: 'SyntaxError: invalid syntax' },
    ]);
    expect(tab.errors).toHaveLength(1);
    fail = true;
    expect(await files.checkSyntax(tab)).toEqual([]);
    expect(tab.errors).toEqual([]);
    expect(files.idle).toBe(true);
  });
});
