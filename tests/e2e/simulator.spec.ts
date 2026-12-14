// Phase 3 gate: the shell example runs, and `sleep 2` + Ctrl-C brings the prompt back each time
// with no traceback; a game starts, and its first frame is the desktop runtime's, pixel for pixel
// (tests/fixtures/frames, from scripts/frames.py; threshold 0, upstream's visual tests' default).
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { differentPixels, readPng, rgb565ToRgb } from './png.ts';

const PROMPT = '\x1b[1;32mmpy@browser\x1b[0m:\x1b[1;34m/\x1b[0m$ ';

async function start(page: Page) {
  await page.goto('./');
  await page.waitForFunction(() => window.lmsStudio?.started !== undefined);
  await page.evaluate(() => window.lmsStudio.started);
  await expect(page.getByTestId('project-name')).not.toBeEmpty();
}

async function menu(page: Page, top: string, ...path: string[]) {
  await page.getByRole('menubar').getByRole('menuitem', { name: top, exact: true }).click();
  for (const item of path) await page.getByRole('menuitem', { name: item, exact: true }).click();
}

const dialog = (page: Page) => page.locator('lms-dialogs dialog[open]');
const transcript = (page: Page) =>
  page.evaluate(() => window.lmsStudio.studio?.run?.transcript ?? '');
const count = (text: string, part: string) => text.split(part).length - 1;
/** The line editor redraws the prompt at every key; a new prompt starts a new line. */
const NEW_PROMPT = `\n\r\x1b[K${PROMPT}`;

/** Types a command and waits for the prompt after its output. */
async function command(page: Page, line: string) {
  const before = count(await transcript(page), NEW_PROMPT);
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
  await expect.poll(async () => count(await transcript(page), NEW_PROMPT)).toBe(before + 1);
}

async function runShell(page: Page) {
  await menu(page, 'Run', 'Run Program…');
  const d = dialog(page);
  await expect(d.getByRole('heading', { name: 'Run Program' })).toBeVisible();
  await d.locator('#place').selectOption('examples');
  await d.getByRole('option', { name: '📁 shell' }).click();
  await d.getByRole('option', { name: 'shell.py' }).click();
  await d.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByTestId('sim-status')).toHaveText('Program running');
  await expect.poll(() => transcript(page)).toContain(PROMPT);
}

test('the shell example: sleep 2 and Ctrl-C ten times, the prompt comes back each time', async ({
  page,
}) => {
  await start(page);
  await runShell(page);
  const terminal = page.getByTestId('sim-terminal');
  await terminal.click();
  for (let round = 1; round <= 10; round++) {
    const before = count(await transcript(page), NEW_PROMPT);
    await page.keyboard.type('sleep 2');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await transcript(page)).endsWith('sleep 2\n')).toBe(true);
    await page.keyboard.press('Control+c');
    await expect
      .poll(async () => (await transcript(page)).endsWith(`^C${NEW_PROMPT}`), {
        message: `round ${round}`,
        timeout: 1500, // well before the 2 s of sleep: the Ctrl-C stopped it
      })
      .toBe(true);
    expect(count(await transcript(page), NEW_PROMPT)).toBe(before + 1);
  }
  expect(await transcript(page)).not.toContain('Traceback');
  await menu(page, 'Run', 'Stop');
  await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');
});

test('a program keeps its flash between runs, and Erase Program Flash empties it', async ({
  page,
}) => {
  await start(page);
  await runShell(page);
  await page.getByTestId('sim-terminal').click();
  await command(page, 'echo kept > note.txt');
  await page.keyboard.press('Shift+F5');
  await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');

  await runShell(page);
  await page.getByTestId('sim-terminal').click();
  await command(page, 'cat note.txt');
  expect(await transcript(page)).toContain('cat note.txt\nkept\n');
  await page.keyboard.press('Shift+F5');

  await menu(page, 'Run', 'Erase Program Flash…');
  await dialog(page).getByRole('button', { name: 'Yes' }).click();
  await runShell(page);
  await page.getByTestId('sim-terminal').click();
  await command(page, 'cat note.txt');
  expect(await transcript(page)).not.toContain('kept');
});

test('a program without pages of the workspace runs, and its prints reach the terminal', async ({
  page,
}) => {
  await start(page);
  await page.evaluate(async () => {
    const workspace = window.lmsStudio.studio?.stores.get('workspace');
    const code = 'import sys\nprint("hello from", sys.platform)\nprint(sum(range(10)))\n';
    await workspace?.write('hello/main.py', new TextEncoder().encode(code));
  });
  await page.evaluate(() =>
    window.lmsStudio.studio?.run?.runProgram({ store: 'workspace', path: 'hello/main.py' }),
  );
  await expect.poll(() => transcript(page)).toContain('hello from webassembly\n45\n');
  await expect.poll(() => transcript(page)).toContain('>>> ');
  await page.getByTestId('sim-terminal').click();
  await page.keyboard.type('6 * 7');
  await page.keyboard.press('Enter');
  await expect.poll(() => transcript(page)).toContain('6 * 7\r\n42\n');
});

for (const game of ['1024x600/snake', '480x480/fifteen']) {
  test(`${game} starts, and its first frame is the desktop runtime's`, async ({ page }) => {
    await start(page);
    await menu(page, 'File', 'Open Example', game);
    await expect(page.getByTestId('project-file')).toHaveText(`Examples: ${game}/project.json`);
    await page.keyboard.press('F5');
    await expect(page.getByTestId('sim-status')).toContainText('RGB565');
    await expect(page.getByTestId('sim-frame')).toBeVisible();
    await page.keyboard.press('Shift+F5');
    await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');

    const pixels = await page.evaluate(async () => {
      const frame = await window.lmsStudio.studio?.run?.firstFrame();
      return frame ? btoa(Array.from(frame, (byte) => String.fromCharCode(byte)).join('')) : null;
    });
    expect(pixels, await transcript(page)).not.toBeNull();
    const expected = readPng(`tests/fixtures/frames/${game}.png`);
    const actual = rgb565ToRgb(new Uint8Array(Buffer.from(pixels ?? '', 'base64')));
    expect(actual.length).toBe(expected.width * expected.height * 3);
    expect(differentPixels(expected.rgb, actual)).toBe(0);
  });
}

// On a board these serve over the network. Until upstream v0.9.2 FTP Server and Photo Frame
// imported `socket` when they started, and stopped there: the browser's runtime has none (upstream
// request 15). HA Panel (v0.9.4) runs with invented values, without its server for Home Assistant.
for (const example of ['480x480/ftp-server', '480x480/photo-frame', '480x480/ha-panel']) {
  test(`${example} starts without sockets, and draws its first screen`, async ({ page }) => {
    await start(page);
    await menu(page, 'File', 'Open Example', example);
    await expect(page.getByTestId('project-file')).toHaveText(`Examples: ${example}/project.json`);
    await page.keyboard.press('F5');
    await expect(page.getByTestId('sim-status')).toContainText('RGB565', { timeout: 60_000 });
    await expect(page.getByTestId('sim-frame')).toBeVisible();
    await page.waitForTimeout(2000); // a program that fails, fails at once
    const printed = await transcript(page);
    expect(printed).not.toContain('Traceback');
    expect(printed).not.toContain('ImportError');
    await page.keyboard.press('Shift+F5');
    await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');
    const drawn = await page.evaluate(async () => {
      const frame = await window.lmsStudio.studio?.run?.firstFrame();
      return frame ? new Set(frame).size : 0;
    });
    expect(drawn, printed).toBeGreaterThan(1); // more than one colour: a screen, not a blank
  });
}

// The desktop's simulator gives an app the folder of its project file (LVSIM_PROJECT_DIR), for
// files of its own there; the web's gives it those files in its current folder, where HA Panel
// looks for its ha_panel.json when that variable is missing.
test('an app reads a file next to its project.json in the simulator', async ({ page }) => {
  await start(page);
  await page.evaluate(async () => {
    const studio = window.lmsStudio.studio;
    const examples = studio?.stores.get('examples');
    const workspace = studio?.stores.get('workspace');
    if (!examples || !workspace) throw new Error('no stores');
    for (const entry of await examples.list('480x480/ha-panel')) {
      if (entry.kind !== 'file') continue;
      const data = await examples.read(`480x480/ha-panel/${entry.name}`);
      if (data) await workspace.write(`panel/${entry.name}`, data);
    }
    // a light that is not an entity id: the app says so, naming the file it read
    await workspace.write('panel/ha_panel.json', new TextEncoder().encode('{"lights": [42]}'));
    await studio?.session.open({ store: 'workspace', path: 'panel/project.json' });
  });
  await expect(page.getByTestId('project-file')).toHaveText('Workspace: panel/project.json');
  await page.keyboard.press('F5');
  await expect(page.getByTestId('sim-status')).toContainText('RGB565', { timeout: 60_000 });
  await expect.poll(() => transcript(page), { timeout: 20_000 }).toContain('ha_panel.json: lights');
  const printed = await transcript(page);
  expect(printed).not.toContain('Traceback');
  await page.keyboard.press('Shift+F5');
  await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');
});

test('the key that starts a project lets its Buzzer play', async ({ page }) => {
  await start(page);
  await menu(page, 'File', 'Open Example', '1024x600/repeat');
  await expect(page.getByTestId('project-file')).toHaveText(
    'Examples: 1024x600/repeat/project.json',
  );
  const tones = () =>
    page.evaluate(() => {
      const player = window.lmsStudio.studio?.run?.simulator.tones;
      return [player?.ready, typeof AudioContext];
    });
  expect((await tones())[0]).toBe(false);
  await page.keyboard.press('F5');
  await expect(page.getByTestId('sim-status')).toContainText('RGB565', { timeout: 60_000 });
  // nothing prepared the sound: every tone of a game was counted and none was played
  const [ready, audio] = await tones();
  expect(ready).toBe(audio === 'function');
  await page.keyboard.press('Shift+F5');
  await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');
});

test('Start when mpy-cross could not be loaded says why, and starts once it can be', async ({
  page,
}) => {
  test.setTimeout(120_000);
  // the network drops for mpy-cross.wasm, as on a first visit before the site is cached
  let down = true;
  await page.route('**/mpy-cross/mpy-cross.wasm', (route) =>
    down ? route.abort() : route.continue(),
  );
  await start(page);
  await menu(page, 'File', 'Open Example', '1024x600/snake');
  await expect(page.getByTestId('project-file')).toHaveText(
    'Examples: 1024x600/snake/project.json',
  );
  await page.keyboard.press('F5');
  await expect(page.getByTestId('output')).toContainText('mpy-cross:');
  await expect(page.getByTestId('sim-frame')).toHaveCount(0);
  // the network is back: no reload of the page is needed
  down = false;
  await page.keyboard.press('F5');
  await expect(page.getByTestId('sim-status')).toContainText('RGB565', { timeout: 60_000 });
  await page.keyboard.press('Shift+F5');
});

test('Run Program on a changed example runs the copy with the change', async ({ page }) => {
  await start(page);
  // a file of the examples in a tab, with a change: the examples cannot be written
  await page.evaluate(async () => {
    const studio = window.lmsStudio.studio;
    const tab = await studio?.files.open({ store: 'examples', path: 'shell/shell.py' });
    if (!studio || !tab) throw new Error('shell.py did not open');
    studio.files.edit(tab, `print("changed by the test")\n${tab.text}`);
  });
  const running = page.evaluate(() =>
    window.lmsStudio.studio?.run?.runProgram({ store: 'examples', path: 'shell/shell.py' }),
  );
  // "Copy to the Workspace": the folder goes there under the name proposed, with the change
  const d = dialog(page);
  await expect(d.getByRole('heading', { name: 'Copy to the Workspace' })).toBeVisible();
  await d.getByRole('button', { name: 'OK', exact: true }).click();
  expect(await running).toBe(true);
  await expect.poll(() => transcript(page)).toContain('changed by the test');
  // and the program remembered for the next run is the copy
  expect(await page.evaluate(() => window.lmsStudio.studio?.run?.lastProgram())).toEqual({
    store: 'workspace',
    path: 'shell/shell.py',
  });
});

test('machine.reset() in a program starts it again with what it wrote in its flash', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await start(page);
  // counts its starts in a file of its flash, and resets itself twice
  await page.evaluate(async () => {
    const code = [
      'import machine',
      'try:',
      '    count = int(open("count.txt").read())',
      'except OSError:',
      '    count = 0',
      'count += 1',
      'f = open("count.txt", "w")',
      'f.write(str(count))',
      'f.close()',
      'print("start", count)',
      'if count < 3:',
      '    machine.reset()',
      'print("stays up after", count, "starts")',
      '',
    ].join('\n');
    const workspace = window.lmsStudio.studio?.stores.get('workspace');
    await workspace?.write('reset/main.py', new TextEncoder().encode(code));
  });
  await page.evaluate(() =>
    window.lmsStudio.studio?.run?.runProgram({ store: 'workspace', path: 'reset/main.py' }),
  );
  await expect
    .poll(() => transcript(page), { timeout: 90_000 })
    .toContain('stays up after 3 starts');
  const printed = await transcript(page);
  for (const line of ['start 1', 'start 2', 'start 3']) expect(count(printed, line)).toBe(1);
  expect(count(printed, 'machine.reset(): the page starts again')).toBe(2);
  // the flash the IDE keeps for the next run has the file as the last start left it
  await page.keyboard.press('Shift+F5');
  await expect(page.getByTestId('sim-status')).toHaveText('Simulator stopped');
  await page.evaluate(() =>
    window.lmsStudio.studio?.run?.runProgram({ store: 'workspace', path: 'reset/main.py' }),
  );
  await expect.poll(() => transcript(page), { timeout: 60_000 }).toContain('start 4');
});
