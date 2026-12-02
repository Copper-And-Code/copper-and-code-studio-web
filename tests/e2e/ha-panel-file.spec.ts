// The page that writes HA Panel's ha_panel.json (ha-panel-file.html), on its own beside the IDE:
// a paste ticked by the rules of the guide, a file already there kept with its key, the file
// downloaded, and nothing asked of the network with what is pasted.
import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures.ts';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';

const PASTED = `lights:
  Kitchen | light.kitchen | Kitchen
  - | light.camera_front_status_led | Front camera Status LED
plugs:
  Living room | switch.tv_plug | TV plug
  - | switch.camera_front_siren | Front camera Siren
temperature:
  Kitchen | sensor.kitchen_temperature | Kitchen Temperature
humidity:
  Kitchen | sensor.kitchen_humidity | Kitchen Humidity
weather:
  - | weather.home | Home
power:
  - | sensor.house_power | House power
energy:
  - | sensor.house_energy | House energy
  - | sensor.house_energy_returned | House energy returned
`;

const fileText = async (page: import('@playwright/test').Page) =>
  JSON.parse((await page.getByTestId('file').textContent()) ?? '') as Record<string, unknown>;

test('makes ha_panel.json from a paste, with a new key, without the network', async ({ page }) => {
  const requests: string[] = [];
  await page.goto('./ha-panel-file.html');
  page.on('request', (request) => requests.push(request.url()));
  await expect(page.getByTestId('template')).toContainText("'plugs': states.switch | list");
  await expect(page.getByTestId('empty')).toBeVisible();

  await page.getByTestId('pasted').fill(PASTED);
  await expect(page.getByTestId('list-lights')).toContainText('1 of 2 ticked');
  await expect(page.getByTestId('list-lights')).toContainText('a setting of a device');
  const file = await fileText(page);
  expect(file).toMatchObject({
    lights: ['light.kitchen'],
    plugs: ['switch.tv_plug'],
    rooms: [
      {
        name: 'Kitchen',
        temperature: 'sensor.kitchen_temperature',
        humidity: 'sensor.kitchen_humidity',
      },
    ],
    weather: 'weather.home',
    power: [{ entity: 'sensor.house_power', history: true }],
    energy: [{ entity: 'sensor.house_energy', daily: true }],
  });
  const key = String(file.encryption_key);
  expect(atob(key)).toHaveLength(32);
  await expect(page.getByTestId('new-key')).toContainText(key);

  // a tick changes the file; the key stays the same
  await page.getByTestId('tick-light.camera_front_status_led').check();
  await page.getByTestId('room-name-0').fill('Cucina');
  const changed = await fileText(page);
  expect(changed.lights).toEqual(['light.kitchen', 'light.camera_front_status_led']);
  expect(changed.rooms).toEqual([expect.objectContaining({ name: 'Cucina' })]);
  expect(changed.encryption_key).toBe(key);

  const download = page.waitForEvent('download');
  await page.getByTestId('download').click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('ha_panel.json');
  const path = await saved.path();
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(changed);
  expect(requests.filter((url) => !url.startsWith('blob:'))).toEqual([]);
});

test('keeps the key and the entities of an ha_panel.json already there', async ({ page }) => {
  await page.goto('./ha-panel-file.html');
  await page.getByTestId('open-current-input').setInputFiles({
    name: 'ha_panel.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        name: 'hall-panel',
        encryption_key: KEY,
        lights: [{ entity: 'light.hall', name: 'Hall' }],
      }),
    ),
  });
  await expect(page.getByTestId('current-state')).toHaveText('Opened: ha_panel.json.');
  await page.getByTestId('pasted').fill(PASTED);
  await expect(page.getByTestId('kept-key')).toBeVisible();
  const file = await fileText(page);
  expect(file.name).toBe('hall-panel');
  expect(file.encryption_key).toBe(KEY);
  // the lights of the file stay, the new one waits for a tick; the other lists follow the rules
  expect(file.lights).toEqual([{ entity: 'light.hall', name: 'Hall' }]);
  expect(file.plugs).toEqual(['switch.tv_plug']);
  await expect(page.getByTestId('list-lights')).toContainText('only in your file');
});

test('speaks Italian', async ({ page }) => {
  await page.goto('./ha-panel-file.html');
  await page.getByTestId('language').selectOption('it');
  await expect(page.locator('h1')).toHaveText('HA Panel: il tuo ha_panel.json');
  await expect(page.getByTestId('download')).toHaveText('Scarica ha_panel.json');
});

test('speaks German, as the guide in German, also from a link with its language', async ({
  page,
}) => {
  await page.goto('./ha-panel-file.html?lang=de');
  await expect(page.getByTestId('language')).toHaveValue('de');
  await expect(page.locator('h1')).toHaveText('HA Panel: deine ha_panel.json');
  await expect(page.getByTestId('download')).toHaveText('ha_panel.json herunterladen');
  await expect(page.getByTestId('machine-translation')).toBeVisible();
  // the board draws no umlauts: the room of the area Küche is Kueche, as in the German guide
  await page
    .getByTestId('pasted')
    .fill('temperature:\n  Küche | sensor.kueche_temperatur | Küche Temperatur');
  await expect(page.getByTestId('room-name-0')).toHaveValue('Kueche');
  await page.getByTestId('language').selectOption('en');
  await expect(page.getByTestId('room-name-0')).toHaveValue('Küche');
  await expect(page.locator('h1')).toHaveText('HA Panel: your ha_panel.json');
  await expect(page.getByTestId('machine-translation')).toHaveCount(0);
});
