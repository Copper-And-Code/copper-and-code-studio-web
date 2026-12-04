// Phase 2 gate: open an example, change it, save it in the workspace, reload the page and find
// the change; export a folder as a zip and import it again, with the same bytes.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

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

async function chooseFolder(page: Page, folder: string, create = false) {
  const d = dialog(page);
  if (create) {
    await d.getByRole('button', { name: 'New Folder' }).click();
    await d.locator('#folder-name').fill(folder);
    await d.locator('#folder-name').press('Enter');
  } else {
    await d.getByRole('option', { name: `📁 ${folder}` }).click();
  }
  await expect(d.locator('.crumbs')).toContainText(folder);
}

async function workspaceFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async (path) => {
    const data = await window.lmsStudio.studio?.stores.get('workspace')?.read(path);
    return data ? new TextDecoder().decode(data) : null;
  }, path);
}

test('an example changed, saved in the workspace, is still changed after a reload', async ({
  page,
}) => {
  await start(page);
  await menu(page, 'File', 'Open Example', 'demo');
  await expect(page.getByTestId('project-file')).toHaveText('Examples: demo.json');
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');

  // the value: the name of the first page, renamed as on the desktop
  await page.getByTestId('page').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename Page' }).click();
  await dialog(page).locator('#text').fill('Welcome Home');
  await dialog(page).getByRole('button', { name: 'OK' }).click();
  await expect(page.getByTestId('page').first()).toHaveText('Welcome Home');
  await expect(page).toHaveTitle('*demo.json — Copper and Code Studio');

  // Save on an example asks where: the workspace, in a new folder
  await page.keyboard.press('ControlOrMeta+s');
  await expect(dialog(page).getByRole('heading', { name: 'Save Project' })).toBeVisible();
  await expect(dialog(page).locator('#place')).toHaveValue('workspace');
  await chooseFolder(page, 'mine', true);
  await expect(dialog(page).locator('#name')).toHaveValue('demo.json');
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');
  await expect(page.getByTestId('project-file')).toHaveText('Workspace: mine/demo.json');

  await page.reload();
  await start(page);
  await expect(page.getByTestId('project-file')).toHaveText('not saved');
  await menu(page, 'File', 'Recent Files', 'Workspace: mine/demo.json');
  await expect(page.getByTestId('page').first()).toHaveText('Welcome Home');
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');
  expect(await workspaceFile(page, 'mine/demo.json')).toContain('"Welcome Home"');
});

test('a folder exported as a zip and imported again has the same bytes', async ({ page }) => {
  await start(page);
  await menu(page, 'File', 'Open Example', '1024x600/snake');
  await menu(page, 'File', 'Save As…');
  await chooseFolder(page, 'zipped', true);
  await expect(dialog(page).locator('#name')).toHaveValue('project.json');
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('project-file')).toHaveText('Workspace: zipped/project.json');

  // export the folder
  await menu(page, 'File', 'Export Folder as Zip…');
  await chooseFolder(page, 'zipped');
  const exported = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Export' }).click();
  const zipPath = await (await exported).path();
  const zip = readFileSync(zipPath);
  expect((await exported).suggestedFilename()).toBe('zipped.zip');

  // import it into another folder
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'File', 'Import into the Workspace…');
  await (await chooser).setFiles({ name: 'zipped.zip', mimeType: 'application/zip', buffer: zip });
  await chooseFolder(page, 'again', true);
  await dialog(page).getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('footer')).toContainText('Imported 1 files');

  const original = await workspaceFile(page, 'zipped/project.json');
  expect(original).not.toBeNull();
  expect(await workspaceFile(page, 'again/project.json')).toBe(original);

  // and the zip of the imported folder is the same zip, byte for byte
  await menu(page, 'File', 'Export Folder as Zip…');
  await chooseFolder(page, 'again');
  const again = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Export' }).click();
  expect(readFileSync(await (await again).path()).equals(zip)).toBe(true);
});

test('unsaved changes are asked about before a new project', async ({ page }) => {
  await start(page);
  await menu(page, 'File', 'Open Example', 'demo');
  await expect(page.getByTestId('project-file')).toHaveText('Examples: demo.json');
  await page.getByTestId('page').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename Page' }).click();
  await dialog(page).locator('#text').fill('Changed');
  await dialog(page).getByRole('button', { name: 'OK' }).click();

  await menu(page, 'File', 'New');
  await expect(dialog(page).getByRole('heading', { name: 'Unsaved Changes' })).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('page').first()).toHaveText('Changed');

  await menu(page, 'File', 'New');
  await dialog(page).getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByTestId('project-file')).toHaveText('not saved');
  await expect(page.getByTestId('project-name')).not.toHaveText('demo');
});

test('undo and redo follow the document', async ({ page }) => {
  await start(page);
  await menu(page, 'File', 'Open Example', 'demo');
  await expect(page.getByTestId('project-file')).toHaveText('Examples: demo.json');
  const name = (await page.getByTestId('page').first().textContent())?.trim() ?? '';
  await page.getByTestId('page').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename Page' }).click();
  await dialog(page).locator('#text').fill('Renamed');
  await dialog(page).getByRole('button', { name: 'OK' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('page').first()).toHaveText(name);
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');
  await menu(page, 'Edit', 'Redo');
  await expect(page.getByTestId('page').first()).toHaveText('Renamed');
});

test('a project changed or deleted by another program: nothing is written without a choice', async ({
  page,
}) => {
  await start(page);
  await menu(page, 'File', 'Open Example', 'demo');
  await menu(page, 'File', 'Save As…');
  await chooseFolder(page, 'shared', true);
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('project-file')).toHaveText('Workspace: shared/demo.json');
  const rename = async (name: string) => {
    await page.getByTestId('page').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename Page' }).click();
    await dialog(page).locator('#text').fill(name);
    await dialog(page).getByRole('button', { name: 'OK' }).click();
    await expect(page.getByTestId('page').first()).toHaveText(name);
  };
  /** Another program writes the file: the same project, with its first page renamed. */
  const outside = (name: string | null) =>
    page.evaluate(async (name) => {
      const store = window.lmsStudio.studio?.stores.get('workspace');
      if (name === null) return store?.remove('shared/demo.json');
      const data = await store?.read('shared/demo.json');
      const project = JSON.parse(new TextDecoder().decode(data ?? undefined)) as {
        pages: { name: string }[];
      };
      if (project.pages[0]) project.pages[0].name = name;
      await store?.write('shared/demo.json', new TextEncoder().encode(JSON.stringify(project)));
    }, name);

  // changed outside while it has changes here: Save asks, and Cancel writes nothing
  await rename('Mine');
  await outside('Theirs');
  await page.keyboard.press('ControlOrMeta+s');
  const question = dialog(page);
  await expect(
    question.getByRole('heading', { name: 'File changed by another program' }),
  ).toBeVisible();
  await expect(question).toContainText(
    'the unsaved changes made here and the undo history are lost',
  );
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect(await workspaceFile(page, 'shared/demo.json')).toContain('"Theirs"');
  await expect(page).toHaveTitle('*demo.json — Copper and Code Studio');
  // Reload takes the other version
  await page.keyboard.press('ControlOrMeta+s');
  await question.getByRole('button', { name: 'Reload' }).click();
  await expect(page.getByTestId('page').first()).toHaveText('Theirs');
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');
  // again, and Overwrite keeps the version here
  await rename('Mine again');
  await outside('Theirs again');
  await page.keyboard.press('ControlOrMeta+s');
  await question.getByRole('button', { name: 'Overwrite' }).click();
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');
  expect(await workspaceFile(page, 'shared/demo.json')).toContain('"Mine again"');

  // deleted outside: Recreate writes it where it was
  await rename('Still here');
  await outside(null);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(
    question.getByRole('heading', { name: 'File deleted by another program' }),
  ).toBeVisible();
  await question.getByRole('button', { name: 'Recreate the file' }).click();
  await expect(page).toHaveTitle('demo.json — Copper and Code Studio');
  expect(await workspaceFile(page, 'shared/demo.json')).toContain('"Still here"');

  // Save As over another file asks first; No leaves both as they are
  await page.evaluate(async () => {
    const store = window.lmsStudio.studio?.stores.get('workspace');
    await store?.write('shared/other.json', new TextEncoder().encode('{"kept": true}'));
  });
  await menu(page, 'File', 'Save As…');
  await dialog(page).locator('#name').fill('other.json');
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog(page)).toContainText(
    'other.json already exists. Replace it with this project?',
  );
  await dialog(page).getByRole('button', { name: 'No' }).click();
  expect(await workspaceFile(page, 'shared/other.json')).toBe('{"kept": true}');
  await expect(page.getByTestId('project-file')).toHaveText('Workspace: shared/demo.json');
});

test('a folder made in the Files panel, a file of the PC imported, the project file exported', async ({
  page,
}) => {
  await start(page);
  // a project not saved yet has no file to export
  await menu(page, 'File', 'Export Project File');
  await expect(dialog(page)).toContainText('Save the project first.');
  await dialog(page).getByRole('button', { name: 'OK' }).click();

  // New Folder…, in the folder the Files panel shows
  await page.evaluate(() =>
    window.lmsStudio.studio?.setFilesFolder({ store: 'workspace', path: '' }),
  );
  const tree = page.locator('lms-files-panel .tree');
  await tree.click({ button: 'right', position: { x: 20, y: 20 } });
  await page.getByRole('menuitem', { name: 'New Folder…' }).click();
  await dialog(page).locator('#text').fill('assets');
  await dialog(page).getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('treeitem', { name: /assets/ })).toBeVisible();

  // Import into the Workspace…: one file, where the chooser says
  const importFile = async (text: string) => {
    const chooser = page.waitForEvent('filechooser');
    await menu(page, 'File', 'Import into the Workspace…');
    await (
      await chooser
    ).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
    await expect(
      dialog(page).getByRole('heading', { name: 'Import into the Workspace' }),
    ).toBeVisible();
    await expect(dialog(page).locator('#name')).toHaveValue('notes.txt');
    await dialog(page).getByRole('button', { name: 'Import', exact: true }).click();
  };
  await importFile('first');
  await expect(page.locator('footer')).toContainText('Imported: notes.txt');
  expect(await workspaceFile(page, 'notes.txt')).toBe('first');
  // the same name again: asked before it is replaced
  await importFile('second');
  await expect(dialog(page)).toContainText('notes.txt already exists. Replace it?');
  await dialog(page).getByRole('button', { name: 'No' }).click();
  expect(await workspaceFile(page, 'notes.txt')).toBe('first');
  await importFile('second');
  await dialog(page).getByRole('button', { name: 'Yes' }).click();
  await expect.poll(() => workspaceFile(page, 'notes.txt')).toBe('second');

  // saved, the project file is what Export Project File downloads
  await menu(page, 'File', 'Open Example', 'demo');
  await menu(page, 'File', 'Save As…');
  await chooseFolder(page, 'assets');
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('project-file')).toHaveText('Workspace: assets/demo.json');
  const exported = page.waitForEvent('download');
  await menu(page, 'File', 'Export Project File');
  const file = await exported;
  expect(file.suggestedFilename()).toBe('demo.json');
  expect(readFileSync(await file.path(), 'utf8')).toBe(
    await workspaceFile(page, 'assets/demo.json'),
  );
});
