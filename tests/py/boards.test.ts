// Every board profile that comes with upstream is in the bundle, is valid and generates in
// Pyodide. Upstream checks the same in test_every_builtin_board_is_valid_and_generates, but in
// tests/test_board_support.py, which imports PySide6 when it loads and so stays out of the Pyodide
// run (tests/py/exclusions.json, upstream request 4). The example projects name only three of the
// boards, so the goldens do not reach the others.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { installUpstream, type PythonCall } from '../../src/py/boot.ts';
import { ROOT, startPyodide } from './pyodide-node.mjs';
import type { PyodideInterface } from 'pyodide';

const BOARDS = join(ROOT, 'upstream/copper_and_code_studio/boards');

interface BoardFile {
  id: string;
  kind?: string;
  diagnostics?: unknown[];
  logicalWidth: number;
  logicalHeight: number;
}

const all = readdirSync(BOARDS)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(join(BOARDS, name), 'utf8')) as BoardFile);
/** The boards with LVGL: those without it (upstream 0.9.12) run programs, not projects. */
const files = all.filter((file) => file.kind !== 'plain');

let py: PyodideInterface;
let call: PythonCall;

beforeAll(async () => {
  const bundle = JSON.parse(readFileSync(join(ROOT, 'public/python/bundle.json'), 'utf8')) as {
    file: string;
  };
  py = await startPyodide();
  call = installUpstream(
    py,
    new Uint8Array(readFileSync(join(ROOT, 'public/python', bundle.file))),
  );
}, 120_000);

it('the IDE lists every board of upstream with LVGL, with its size', () => {
  const reply = call('profiles', []);
  if (!reply.ok) throw new Error(reply.error.traceback ?? reply.error.message);
  const listed = (
    reply.result as { id: string; width: number; height: number; origin: string }[]
  ).filter((profile) => profile.origin === 'builtin');
  expect(files.length).toBeGreaterThan(0);
  expect(listed.map(({ id, width, height }) => ({ id, width, height })).sort(byId)).toEqual(
    files
      .map((file) => ({ id: file.id, width: file.logicalWidth, height: file.logicalHeight }))
      .sort(byId),
  );
});

it('Install Firmware lists the boards of firmware.BOARDS that have a profile, with their files', () => {
  const reply = call('firmware_plans', []);
  if (!reply.ok) throw new Error(reply.error.traceback ?? reply.error.message);
  const plans = reply.result as {
    repository: string;
    release: string;
    boards: { profile: string; name: string; method: string; file: string; chip?: string }[];
  };
  expect(plans.repository).toBe('https://github.com/Copper-And-Code/copper-and-code-mcu-boards');
  expect(plans.release).toMatch(/^v\d+\.\d+\.\d+$/);
  const ids = new Set(files.map((file) => file.id));
  expect(plans.boards.length).toBeGreaterThanOrEqual(3);
  for (const board of plans.boards) {
    expect(ids.has(board.profile), board.profile).toBe(true);
    expect(board.name).not.toBe('');
    expect(board.file).toContain(plans.release);
    expect(['esptool', 'dfu', 'uf2']).toContain(board.method);
  }
  expect(plans.boards.find((board) => board.profile === 'esp32_4848s040_480')).toMatchObject({
    method: 'esptool',
    chip: 'esp32s3',
    address: '0x0',
  });
});

it.each(files.map((file) => file.id))('%s is valid and generates', (id) => {
  const result = JSON.parse(
    py.runPython(`
import json, tempfile
from pathlib import Path
from copper_and_code_studio.core.boards import adapter_requirements, builtin_profiles, validate_profile
from copper_and_code_studio.core.model import Project
from copper_and_code_studio.gen.board_gen import generate_board

profile = next(profile for profile in builtin_profiles() if profile["id"] == ${JSON.stringify(id)})
validate_profile(profile)
project = Project("board")
project.set_display_size(profile["logicalWidth"], profile["logicalHeight"])
project.board = profile
project.add_widget(project.pages[0], "button")
target = Path(tempfile.mkdtemp(prefix="lms-board-test-"))
generate_board(project, profile, target)
json.dumps({
    "modules": adapter_requirements(profile)["modules"] == profile["firmware"]["modules"],
    "size": f'LOGICAL_SIZE = ({profile["logicalWidth"]}, {profile["logicalHeight"]})' in (target / "board_adapter.py").read_text(),
    "id": json.loads((target / "board_profile.json").read_text())["id"],
})
`) as string,
  ) as { modules: boolean; size: boolean; id: string };
  expect(result).toEqual({ modules: true, size: true, id });
});

it('a board without LVGL is in the manager only, and can be made, hidden, imported and exported', () => {
  const ask = <T>(method: string, ...args: unknown[]) => {
    const reply = call(method, args);
    if (!reply.ok) throw new Error(reply.error.traceback ?? reply.error.message);
    return reply.result as T;
  };
  const plain = all.filter((file) => file.kind === 'plain');
  expect(plain.map((file) => file.id)).toEqual(['generic_micropython']);
  const ids = files.map((file) => file.id).sort();
  const manager = ask<{ profiles: BoardFile[] }>('profiles_manager').profiles;
  const everyId = [...ids, 'generic_micropython'].sort();
  expect(manager.map((profile) => profile.id).sort()).toEqual(everyId);
  const hidden = ask<BoardFile[]>('profiles_hidden');
  expect(hidden.map((profile) => profile.id).sort()).toEqual(everyId);
  expect(ask<BoardFile>('profile_new', null).logicalWidth).toBeGreaterThan(0);
  expect(ask('resolution_menu')).toBeTruthy();
  expect(ask<{ profiles: unknown[] }>('project_settings_view').profiles).toHaveLength(ids.length);

  const kept = () =>
    JSON.parse(
      py.runPython(`
import json
from copper_and_code_studio.core.boards import ProfileStore
json.dumps([ProfileStore.tolerant().hidden, sorted(ProfileStore.tolerant().custom)])
`) as string,
    ) as [string[], string[]];
  const made = ask<BoardFile>('profile_new', null, true);
  expect(made).toMatchObject({ kind: 'plain', adapter: 'mpremote', origin: 'custom' });
  expect(made.logicalWidth).toBeUndefined();
  ask('profiles_apply', [...manager.filter((profile) => profile.kind !== 'plain'), made]);
  expect(kept()).toEqual([['generic_micropython'], [made.id]]);
  ask('profiles_apply', manager);
  expect(kept()).toEqual([[], []]);

  py.FS.writeFile('/tmp/board-profile.json', JSON.stringify({ ...plain[0], id: 'my_pico' }));
  const imported = ask<{ error: string | null; profile: BoardFile }>('profile_import');
  expect(imported.error).toBeNull();
  expect(imported.profile).toMatchObject({ id: 'my_pico', origin: 'imported', diagnostics: [] });
  const profile = { ...imported.profile }; // the page sends it without what its dialog added
  delete profile.diagnostics;
  const exported = ask<{ error: string | null; text: string }>('profile_export', profile);
  expect(exported.error).toBeNull();
  expect(JSON.parse(exported.text)).toEqual({ ...plain[0], id: 'my_pico' });
});

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
