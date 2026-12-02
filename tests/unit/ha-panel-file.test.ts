// The page that writes ha_panel.json (src/ha-panel-file): reading what Home Assistant lists,
// the entities ticked by the rules of upstream's guide, and the file kept or made with its key.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TEMPLATE,
  format,
  leftOut,
  make,
  newKey,
  parse,
  propose,
  readFile,
  screenName,
  validKey,
  type Proposal,
} from '../../src/ha-panel-file/entities.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';

/** The result of the template in a house made up for the test. */
const HOUSE = `
lights:
  Kitchen | light.kitchen | Kitchen
  Hall | light.hall_ceiling | Hall ceiling
  - | light.camera_front_status_led | Front camera Status LED
  Living room | light.copper_panel_backlight | Backlight
  Living room | light.living_room_copper_and_code_panel_backlight | Copper and Code panel Backlight
plugs:
  Living room | switch.tv_plug | TV plug
  Office | switch.desk_socket_1 | Desk socket 1
  - | switch.camera_front_record | Front camera Record
  - | switch.camera_front_siren | Front camera Siren
  - | switch.copper_panel_touch_sounds | Touch sounds
  Garden | switch.irrigation_valve | Irrigation valve
temperature:
  Kitchen | sensor.kitchen_temperature | Kitchen Temperature
  Hall | sensor.hall_motion_temperature | Hall motion Temperature
  Bedroom | sensor.bedroom_temperature | Bedroom Temperature
humidity:
  Kitchen | sensor.kitchen_humidity | Kitchen Humidity
  Bedroom | sensor.bedroom_humidity | Bedroom Humidity
weather:
  - | weather.home | Home
power:
  - | sensor.tv_plug_power | TV plug Power
  - | sensor.house_power | House power
  - | sensor.solar_power | Solar power
energy:
  - | sensor.house_energy | House energy
  - | sensor.house_energy_returned | House energy returned
  - | sensor.solar_energy_today | Solar energy today
scenes:
  - | scene.good_night | Good night
  - | script.leaving_home | Leaving home
automations:
  - | automation.garden_lights | Garden lights
`;

const ticked = (proposal: Proposal, key: keyof Proposal['lists']) =>
  proposal.lists[key].filter((choice) => choice.ticked).map((choice) => choice.entity.id);

describe('the page that writes ha_panel.json', () => {
  it('offers the template of upstream guide, as the guide has it', () => {
    const guide = readFileSync(join(ROOT, 'upstream/docs/ha-panel.md'), 'utf8');
    const block = /```jinja\n([\s\S]*?)\n```/.exec(guide)?.[1];
    expect(block).toBe(TEMPLATE);
  });

  it('reads the result of the template: group, area, id and name', () => {
    const entities = parse(HOUSE);
    expect(entities).toHaveLength(26);
    expect(entities[0]).toEqual({
      id: 'light.kitchen',
      group: 'lights',
      area: 'Kitchen',
      name: 'Kitchen',
    });
    expect(entities.find((e) => e.id === 'light.camera_front_status_led')?.area).toBe('');
  });

  it('reads any text with entity ids, such as a copy of the states', () => {
    const entities = parse(
      'light.soffitta_luce\ton\tSoffitta Luce\nsensor.shellyhtg3_camera_temperatura 19.5 °C\n' +
        'sensor.shellyhtg3_camera_umidita 54 %\nswitch.presa_ups on\nsensor.uptime 3 h',
    );
    expect(entities.map((e) => [e.id, e.group])).toEqual([
      ['light.soffitta_luce', 'lights'],
      ['sensor.shellyhtg3_camera_temperatura', 'temperature'],
      ['sensor.shellyhtg3_camera_umidita', 'humidity'],
      ['switch.presa_ups', 'plugs'],
    ]);
  });

  it('leaves out what the guide says to leave out', () => {
    const entities = parse(HOUSE);
    const reasons = Object.fromEntries(entities.map((e) => [e.id, leftOut(e)]));
    expect(reasons['light.camera_front_status_led']).toBe('a setting of a device');
    expect(reasons['switch.camera_front_record']).toBe('a setting of a device');
    expect(reasons['switch.camera_front_siren']).toBe('a setting of a device');
    expect(reasons['light.copper_panel_backlight']).toBe('the panel itself');
    expect(reasons['switch.copper_panel_touch_sounds']).toBe('the panel itself');
    expect(reasons['light.living_room_copper_and_code_panel_backlight']).toBe('the panel itself');
    expect(reasons['sensor.hall_motion_temperature']).toBe('measured by a device of itself');
    expect(reasons['sensor.house_energy_returned']).toBe('returned to the grid');
    expect(reasons['light.kitchen']).toBeNull();
  });

  it('ticks by the rules, and pairs the rooms by their area', () => {
    const proposal = propose(parse(HOUSE));
    expect(ticked(proposal, 'lights')).toEqual(['light.kitchen', 'light.hall_ceiling']);
    // a valve is listed, not ticked: only plugs and relays are
    expect(ticked(proposal, 'plugs')).toEqual(['switch.tv_plug', 'switch.desk_socket_1']);
    expect(ticked(proposal, 'weather')).toEqual(['weather.home']);
    // the house first, two at most; a plug's own power stays out
    expect(ticked(proposal, 'power')).toEqual(['sensor.house_power', 'sensor.solar_power']);
    expect(ticked(proposal, 'energy')).toEqual([
      'sensor.house_energy',
      'sensor.solar_energy_today',
    ]);
    expect(ticked(proposal, 'scenes')).toEqual(['scene.good_night']);
    expect(ticked(proposal, 'automations')).toEqual([]);
    expect(proposal.rooms).toEqual([
      {
        name: 'Kitchen',
        temperature: 'sensor.kitchen_temperature',
        humidity: 'sensor.kitchen_humidity',
        ticked: true,
        proposed: 'Kitchen',
      },
      {
        name: 'Bedroom',
        temperature: 'sensor.bedroom_temperature',
        humidity: 'sensor.bedroom_humidity',
        ticked: true,
        proposed: 'Bedroom',
      },
    ]);
  });

  it('pairs a room by its ids when the text has no area', () => {
    const proposal = propose(
      parse('sensor.shellyhtg3_cucina_temperatura\nsensor.shellyhtg3_cucina_umidita'),
    );
    expect(proposal.rooms).toEqual([
      {
        name: 'Cucina',
        temperature: 'sensor.shellyhtg3_cucina_temperatura',
        humidity: 'sensor.shellyhtg3_cucina_umidita',
        ticked: true,
        proposed: 'Cucina',
      },
    ]);
  });

  it('knows the words of a German house, as the guide in German', () => {
    // a text without the template, as a copy of Entwicklerwerkzeuge → Zustände
    const text = [
      'switch.wohnzimmer_steckdose',
      'switch.kamera_aufnahme',
      'switch.bewasserung_ventil',
      'sensor.kuche_temperatur',
      'sensor.kuche_luftfeuchtigkeit',
      'sensor.flur_bewegungsmelder_temperatur',
      'sensor.stromzahler_leistung',
      'sensor.wohnzimmer_steckdose_leistung',
      'sensor.stromzahler_energie',
      'sensor.stromzahler_energie_einspeisung',
    ].join('\n');
    const proposal = propose(parse(text));
    expect(ticked(proposal, 'plugs')).toEqual(['switch.wohnzimmer_steckdose']);
    expect(proposal.lists.plugs.map((choice) => choice.reason)).toEqual([
      '',
      'a setting of a device',
      '',
    ]);
    // the temperature of a motion sensor is no room
    expect(proposal.rooms).toEqual([
      {
        name: 'Kuche',
        temperature: 'sensor.kuche_temperatur',
        humidity: 'sensor.kuche_luftfeuchtigkeit',
        ticked: true,
        proposed: 'Kuche',
      },
    ]);
    expect(ticked(proposal, 'power')[0]).toBe('sensor.stromzahler_leistung');
    expect(ticked(proposal, 'energy')).toEqual(['sensor.stromzahler_energie']);
  });

  it('writes the name of a room without umlauts in German, as the board draws it', () => {
    expect(screenName('Küche', 'de')).toBe('Kueche');
    expect(screenName('Gäste Bad Öl Übung Fuß', 'de')).toBe('Gaeste Bad Oel Uebung Fuss');
    expect(screenName('Küche', 'it')).toBe('Küche');
    const [room] = propose(parse('temperature:\n  Küche | sensor.k_temperatur | Temperatur')).rooms;
    expect(room?.proposed).toBe('Küche');
  });

  it('makes a new file with a new key, said', () => {
    const made = make(propose(parse(HOUSE)), null, () => KEY);
    expect(made.newKey).toBe(true);
    expect(made.empty).toBe(false);
    expect(made.file).toEqual({
      encryption_key: KEY,
      lights: ['light.kitchen', 'light.hall_ceiling'],
      plugs: ['switch.tv_plug', 'switch.desk_socket_1'],
      rooms: [
        {
          name: 'Kitchen',
          temperature: 'sensor.kitchen_temperature',
          humidity: 'sensor.kitchen_humidity',
        },
        {
          name: 'Bedroom',
          temperature: 'sensor.bedroom_temperature',
          humidity: 'sensor.bedroom_humidity',
        },
      ],
      weather: 'weather.home',
      power: [{ entity: 'sensor.house_power', history: true }, 'sensor.solar_power'],
      // a meter counts up: daily; an energy of today does not need it
      energy: [{ entity: 'sensor.house_energy', daily: true }, 'sensor.solar_energy_today'],
      scenes: ['scene.good_night'],
    });
  });

  it('keeps the key, the other settings, and the options and order of a file already there', () => {
    const current = {
      name: 'hall-panel',
      encryption_key: KEY,
      quiet_hours: ['22:00', '07:00'],
      lights: [{ entity: 'light.hall_ceiling', name: 'Hall' }, 'light.attic'],
      plugs: ['switch.old_plug'],
    };
    const proposal = propose(parse(HOUSE), current);
    // the file decides its lists: what it names first and ticked, the new ones not ticked
    expect(proposal.lists.lights.map((c) => [c.entity.id, c.ticked, c.onlyInFile])).toEqual([
      ['light.hall_ceiling', true, false],
      ['light.attic', true, true],
      ['light.kitchen', false, false],
      ['light.camera_front_status_led', false, false],
      ['light.copper_panel_backlight', false, false],
      ['light.living_room_copper_and_code_panel_backlight', false, false],
    ]);
    // a list the file does not have yet is ticked by the rules
    expect(ticked(proposal, 'weather')).toEqual(['weather.home']);
    const [, , kitchen] = proposal.lists.lights;
    const [oldPlug] = proposal.lists.plugs;
    if (!kitchen || !oldPlug) throw new Error('no kitchen, or no old plug');
    kitchen.ticked = true; // the person ticks the kitchen
    oldPlug.ticked = false; // and unticks the old plug
    const made = make(proposal, current, () => 'never asked');
    expect(made.newKey).toBe(false);
    expect(made.file.name).toBe('hall-panel');
    expect(made.file.encryption_key).toBe(KEY);
    expect(made.file.quiet_hours).toEqual(['22:00', '07:00']);
    expect(made.file.lights).toEqual([
      { entity: 'light.hall_ceiling', name: 'Hall' },
      'light.attic',
      'light.kitchen',
    ]);
    expect(made.file.plugs).toBeUndefined();
    expect(Object.keys(made.file).slice(0, 3)).toEqual(['name', 'encryption_key', 'lights']);
  });

  it('keeps the rooms of a file, and offers the new ones unticked', () => {
    const current = {
      encryption_key: KEY,
      rooms: [{ name: 'Cucina', temperature: 'sensor.kitchen_temperature' }],
    };
    const proposal = propose(parse(HOUSE), current);
    expect(proposal.rooms.map((room) => [room.name, room.ticked])).toEqual([
      ['Cucina', true],
      ['Bedroom', false],
      ['Kitchen', false],
    ]);
    // the kitchen's humidity is not in the file's room: it makes a room of its own, not ticked
    expect(proposal.rooms[2]).toMatchObject({
      temperature: '',
      humidity: 'sensor.kitchen_humidity',
    });
    expect(make(proposal, current).file.rooms).toEqual([
      { name: 'Cucina', temperature: 'sensor.kitchen_temperature' },
    ]);
  });

  it('makes a new key when the file has none, or one that is not right', () => {
    expect(make(propose([]), { encryption_key: 'short' }, () => KEY).newKey).toBe(true);
    expect(make(propose([]), null, () => KEY).empty).toBe(true);
    expect(validKey(newKey())).toBe(true);
    expect(newKey()).not.toBe(newKey());
  });

  it('writes one key a line, as the guide does, and reads it back', () => {
    const file = { encryption_key: KEY, lights: ['light.a', { entity: 'light.b', name: 'B' }] };
    const text = format(file);
    expect(text).toBe(
      `{\n  "encryption_key": "${KEY}",\n  "lights": ["light.a", {"entity": "light.b", "name": "B"}]\n}\n`,
    );
    expect(readFile(text)).toEqual(file);
    expect(() => readFile('[1]')).toThrow('not an object');
  });
});
