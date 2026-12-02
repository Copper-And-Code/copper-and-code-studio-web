// The page that writes ha_panel.json (ha-panel-file.html): what Home Assistant lists, read from a
// paste or a file, the entities proposed for each key of the file by the rules of upstream's guide
// (docs/ha-panel.md, "Finding the entity ids"), and the file made from what the person ticks,
// keeping what an ha_panel.json already there has. Nothing here touches the page: it is tested
// alone (tests/unit/ha-panel-file.test.ts).
import { N_ } from '../i18n/tr.ts';

/** The template of upstream's guide, docs/ha-panel.md: its result is what the page reads best. */
export const TEMPLATE = `{%- set groups = {
  'lights': states.light | list,
  'plugs': states.switch | list,
  'temperature': states.sensor | selectattr('attributes.device_class', 'eq', 'temperature') | list,
  'humidity': states.sensor | selectattr('attributes.device_class', 'eq', 'humidity') | list,
  'weather': states.weather | list,
  'power': states.sensor | selectattr('attributes.device_class', 'eq', 'power') | list,
  'energy': states.sensor | selectattr('attributes.device_class', 'eq', 'energy') | list,
  'scenes': (states.scene | list) + (states.script | list),
  'automations': states.automation | list,
} %}
{%- for key, items in groups.items() %}
{{ key }}:
{%- for s in items | sort(attribute='entity_id') %}
  {{ area_name(s.entity_id) or '-' }} | {{ s.entity_id }} | {{ s.name }}
{%- endfor %}
{% endfor %}`;

/** The groups of the template, in its order. */
export const GROUPS = [
  'lights',
  'plugs',
  'temperature',
  'humidity',
  'weather',
  'power',
  'energy',
  'scenes',
  'automations',
] as const;
export type Group = (typeof GROUPS)[number];

/** The keys of ha_panel.json that hold entities: the page writes these, and keeps the others. */
export const ENTITY_KEYS = [
  'lights',
  'plugs',
  'rooms',
  'weather',
  'power',
  'energy',
  'scenes',
  'automations',
] as const;

/** ha_entities.from_config: power and energy take two entities each. */
export const AT_MOST: Partial<Record<Group, number>> = { power: 2, energy: 2, weather: 1 };

/** The device name of the panel when ha_panel.json names none (the README of HA Panel). */
export const DEFAULT_NAME = 'copper-panel';

export interface Entity {
  id: string;
  group: Group;
  /** The area in Home Assistant, '' when the text does not say it. */
  area: string;
  /** Home Assistant's name, '' when the text does not say it. */
  name: string;
}

const DOMAINS = ['light', 'switch', 'sensor', 'weather', 'scene', 'script', 'automation'];
const ENTITY_ID = new RegExp(`\\b(${DOMAINS.join('|')})\\.[a-z0-9_]+\\b`, 'g');

/** The words of an entity, from its id and its name: "light.soffitta_luce_2", "Soffitta Luce". */
function words(entity: Pick<Entity, 'id' | 'name'>): Set<string> {
  const text = `${entity.id.split('.')[1] ?? ''} ${entity.name}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  return new Set(text.split(/[^a-z0-9]+/).filter(Boolean));
}

const has = (found: Set<string>, list: readonly string[]) => list.some((word) => found.has(word));

/**
 * A sensor of a text that is not the template's: its group from the words of its id and name. The
 * word lists of this file are in English, Italian and German, the languages of the guide; a word
 * is without its accents ("Zähler" is zahler), as words() makes it.
 */
const SENSOR_WORDS: [Group, string[]][] = [
  ['temperature', ['temperature', 'temperatura', 'temp', 'temperatur']],
  ['humidity', ['humidity', 'umidita', 'hum', 'luftfeuchtigkeit', 'feuchtigkeit', 'feuchte']],
  ['energy', ['energy', 'energia', 'kwh', 'energie']],
  ['power', ['power', 'potenza', 'watt', 'leistung']],
];

function groupOf(id: string, name: string): Group | null {
  const domain = id.split('.')[0];
  if (domain === 'light') return 'lights';
  if (domain === 'switch') return 'plugs';
  if (domain === 'weather') return 'weather';
  if (domain === 'scene' || domain === 'script') return 'scenes';
  if (domain === 'automation') return 'automations';
  const found = words({ id, name });
  return SENSOR_WORDS.find(([, list]) => has(found, list))?.[0] ?? null;
}

/**
 * What a text lists: the result of the template (a line "key:", then "area | entity id | name"),
 * or any text with entity ids, such as a copy of Developer tools → States. Each entity once, in
 * the order of the text.
 */
export function parse(text: string): Entity[] {
  const result: Entity[] = [];
  const seen = new Set<string>();
  let group: Group | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^([a-z]+):$/.exec(line);
    if (heading) {
      group = (GROUPS as readonly string[]).includes(heading[1] ?? '')
        ? (heading[1] as Group)
        : null;
      continue;
    }
    const parts = line.split('|').map((part) => part.trim());
    if (group && parts.length >= 3 && new RegExp(`^${ENTITY_ID.source}$`).test(parts[1] ?? '')) {
      const id = parts[1] as string;
      const area = parts[0] === '-' ? '' : (parts[0] ?? '');
      const name = parts.slice(2).join(' | ');
      if (!seen.has(`${group} ${id}`)) {
        seen.add(`${group} ${id}`);
        result.push({ id, group, area, name });
      }
      continue;
    }
    for (const match of line.matchAll(ENTITY_ID)) {
      const id = match[0];
      const found = groupOf(id, '');
      if (found && !seen.has(`${found} ${id}`)) {
        seen.add(`${found} ${id}`);
        result.push({ id, group: found, area: '', name: '' });
      }
    }
  }
  return result;
}

// ---- The rules of the guide, "Finding the entity ids" ----

/** The settings of devices that Home Assistant shows as switches and lights. */
const SETTINGS = [
  'record',
  'recording',
  'registrazione',
  'siren',
  'sirena',
  'notification',
  'notifications',
  'notifica',
  'notifiche',
  'infrared',
  'infrarossi',
  'ir',
  'led',
  'leds',
  'indicator',
  'indicatore',
  'status',
  'stato',
  'child',
  'bambini',
  'lock',
  'blocco',
  'mute',
  'muto',
  'silenzioso',
  'dnd',
  'privacy',
  'detection',
  'rilevamento',
  'update',
  'aggiornamento',
  'nightvision',
  'overlay',
  'watermark',
  'wdr',
  'hdr',
  'flip',
  'mirror',
  // the settings of cameras, doorbells and voice assistants, in English and in Italian
  'registra',
  'audio',
  'ftp',
  'mail',
  'push',
  'suoneria',
  'chime',
  'guard',
  'tracciamento',
  'tracking',
  'wake',
  'sound',
  'suono',
  // German
  'aufnahme',
  'aufzeichnung',
  'sirene',
  'benachrichtigung',
  'benachrichtigungen',
  'infrarot',
  'anzeige',
  'kindersicherung',
  'sperre',
  'stumm',
  'erkennung',
  'aktualisierung',
  'nachtsicht',
  'ton',
  'gong',
];

/** A temperature or a humidity that a device measures of itself, not of a room. */
const DEVICE = [
  'motion',
  'movimento',
  'pir',
  'occupancy',
  'presence',
  'presenza',
  'door',
  'porta',
  'window',
  'finestra',
  'contact',
  'contatto',
  'vibration',
  'vibrazione',
  'leak',
  'perdita',
  'smoke',
  'fumo',
  'button',
  'pulsante',
  'remote',
  'telecomando',
  'device',
  'dispositivo',
  'chip',
  'cpu',
  'processor',
  'internal',
  'interna',
  'interno',
  'battery',
  'batteria',
  'plug',
  'presa',
  'relay',
  'switch',
  'interruttore',
  'esp',
  'esp32',
  'board',
  // German
  'bewegung',
  'bewegungsmelder',
  'prasenz',
  'tur',
  'fenster',
  'kontakt',
  'leck',
  'rauch',
  'rauchmelder',
  'taster',
  'fernbedienung',
  'gerat',
  'intern',
  'interne',
  'batterie',
  'steckdose',
  'relais',
  'schalter',
];

/** The energy or the power that a meter with both directions returns to the grid. */
const RETURNED = [
  'returned',
  'return',
  'export',
  'exported',
  'feed',
  'injection',
  'immessa',
  'immissione',
  'ceduta',
  'restituita',
  'einspeisung',
  'eingespeist',
  'ruckspeisung',
];

/** A switch that is a plug or a relay: ticked; the other switches are listed, not ticked. */
const PLUG = [
  'plug',
  'socket',
  'outlet',
  'presa',
  'prese',
  'spina',
  'relay',
  'rele',
  'interruttore',
  'smart',
  'lamp',
  'lampada',
  'light',
  'luce',
  'tv',
  'heater',
  'stufa',
  'fan',
  'ventilatore',
  'boiler',
  'scaldabagno',
  // German
  'steckdose',
  'stecker',
  'zwischenstecker',
  'relais',
  'schalter',
  'lampe',
  'licht',
  'fernseher',
  'heizung',
  'heizlufter',
  'ventilator',
];

/** A power or an energy of the whole house: these come first. */
const HOUSE = [
  'house',
  'home',
  'casa',
  'total',
  'totale',
  'grid',
  'rete',
  'main',
  'consumo',
  'consumption',
  'solar',
  'solare',
  'fotovoltaico',
  'pv',
  'channel',
  'canale',
  'em',
  'meter',
  'contatore',
  'haus',
  'gesamt',
  'netz',
  'verbrauch',
  'photovoltaik',
  'kanal',
  'zahler',
  'stromzahler',
];

/** An energy that already starts from zero every day: no "daily" for it. */
const TODAY = ['today', 'daily', 'oggi', 'giornaliera', 'giornaliero', 'heute', 'taglich'];

/**
 * The panel's own entities: their id holds its device name, or the name Home Assistant gives the
 * device, after the area it may put first ("camera_da_letto_copper_and_code_panel_backlight").
 */
function isPanel(entity: Entity, deviceName: string): boolean {
  const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const id = `_${entity.id.split('.')[1] ?? ''}_`;
  return [deviceName, DEFAULT_NAME, 'Copper and Code panel'].some((name) =>
    id.includes(`_${slug(name)}_`),
  );
}

/** Why an entity is left out, by the guide's rules, or null. */
export function leftOut(entity: Entity, deviceName = DEFAULT_NAME): string | null {
  if (isPanel(entity, deviceName)) return N_('the panel itself');
  const found = words(entity);
  if ((entity.group === 'lights' || entity.group === 'plugs') && has(found, SETTINGS))
    return N_('a setting of a device');
  if ((entity.group === 'temperature' || entity.group === 'humidity') && has(found, DEVICE))
    return N_('measured by a device of itself');
  if ((entity.group === 'energy' || entity.group === 'power') && has(found, RETURNED))
    return N_('returned to the grid');
  return null;
}

// ---- What the page proposes ----

/** An item of a list of the file: lights, plugs, weather, power, energy, scenes, automations. */
export interface Choice {
  entity: Entity;
  ticked: boolean;
  /** Why it is not ticked by the rules ('' when it is, or when nothing says why). */
  reason: string;
  /** In the ha_panel.json opened, and not in the text pasted. */
  onlyInFile: boolean;
}

/** A room: a temperature and a humidity of the same area. */
export interface Room {
  name: string;
  temperature: string;
  humidity: string;
  ticked: boolean;
  /** The name the page proposed, as Home Assistant writes it; '' for a room of the file. */
  proposed: string;
}

/**
 * A room's name as the panel can draw it in a language: the fonts of the board have no umlauts,
 * so in German "Küche" is "Kueche", as upstream's German guide writes it (docs/ha-panel-de.md).
 */
export function screenName(name: string, language: string): string {
  if (language !== 'de') return name;
  const letters: Record<string, string> = {
    ä: 'ae',
    ö: 'oe',
    ü: 'ue',
    Ä: 'Ae',
    Ö: 'Oe',
    Ü: 'Ue',
    ß: 'ss',
  };
  return name.replace(/[äöüÄÖÜß]/g, (letter) => letters[letter] ?? letter);
}

export interface Proposal {
  lists: Record<Exclude<Group, 'temperature' | 'humidity'>, Choice[]>;
  rooms: Room[];
}

export type PanelFile = Record<string, unknown>;

/** An item of ha_panel.json: an entity id, or {"entity": id, and options}. */
export function itemId(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (
    value &&
    typeof value === 'object' &&
    typeof (value as { entity?: unknown }).entity === 'string'
  )
    return (value as { entity: string }).entity;
  return null;
}

const FILE_LIST: Record<Exclude<Group, 'temperature' | 'humidity'>, string> = {
  lights: 'lights',
  plugs: 'plugs',
  weather: 'weather',
  power: 'power',
  energy: 'energy',
  scenes: 'scenes',
  automations: 'automations',
};

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

/** The entity ids of a list of the file, in its order. */
function fileIds(current: PanelFile | null, key: string): string[] {
  return asList(current?.[key])
    .map(itemId)
    .filter((id): id is string => id !== null);
}

/** The key of a room from an entity id: its words without the one that says what it measures. */
function roomKey(entity: Entity): string {
  if (entity.area) return `area:${entity.area.toLowerCase()}`;
  const measure = new Set(SENSOR_WORDS.flatMap(([, list]) => list));
  const parts = (entity.id.split('.')[1] ?? '').split('_').filter((part) => !measure.has(part));
  return `id:${parts.join('_')}`;
}

/** A room's name: its area, or the name of its sensor without the measure. */
function roomName(entity: Entity): string {
  if (entity.area) return entity.area;
  const measure = new Set(SENSOR_WORDS.flatMap(([, list]) => list));
  // a name that is only the id again says nothing more than the id
  const named = entity.name && !/^[a-z]+\.[a-z0-9_]+$/.test(entity.name);
  const source = named ? entity.name : (entity.id.split('.')[1] ?? '').replace(/_/g, ' ');
  const bare = (word: string) =>
    word
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  const kept = source.split(/\s+/).filter((word) => word && !measure.has(bare(word)));
  // a model of a device, such as "shellyhtg3" or "103b", is no part of the name of a room
  const plain = kept.filter((word) => !(/[a-z]/i.test(word) && /\d/.test(word)));
  const name = (plain.length ? plain : kept).join(' ');
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
}

function score(entity: Entity): number {
  return has(words(entity), HOUSE) ? 1 : 0;
}

/**
 * What to put in each key, ticked by the rules of the guide. An ha_panel.json already there
 * (current) decides for the entities it names: they are ticked, in its order, before the others;
 * one that the text does not list stays, ticked, marked as only in the file.
 */
export function propose(entities: Entity[], current: PanelFile | null = null): Proposal {
  const deviceName = typeof current?.name === 'string' ? current.name : DEFAULT_NAME;
  const lists = {} as Proposal['lists'];
  for (const group of Object.keys(FILE_LIST) as (keyof typeof FILE_LIST)[]) {
    const inFile = fileIds(current, FILE_LIST[group]);
    const listed = entities.filter((entity) => entity.group === group);
    const byId = new Map(listed.map((entity) => [entity.id, entity]));
    const choices: Choice[] = inFile.map((id) => ({
      entity: byId.get(id) ?? { id, group, area: '', name: '' },
      ticked: true,
      reason: '',
      onlyInFile: !byId.has(id),
    }));
    const others = listed
      .filter((entity) => !inFile.includes(entity.id))
      .sort((a, b) => (group === 'power' || group === 'energy' ? score(b) - score(a) : 0));
    const limit = AT_MOST[group];
    let ticked = choices.length;
    for (const entity of others) {
      const reason = leftOut(entity, deviceName) ?? '';
      // a list the file already has is the person's choice: what is new there waits for a tick
      let tick = !reason && inFile.length === 0;
      if (tick && group === 'plugs') tick = has(words(entity), PLUG);
      if (tick && group === 'scenes') tick = entity.id.startsWith('scene.');
      if (tick && group === 'automations') tick = false;
      if (tick && (group === 'power' || group === 'energy')) tick = score(entity) > 0;
      if (tick && limit !== undefined && ticked >= limit) tick = false;
      if (tick) ticked++;
      choices.push({ entity, ticked: tick, reason, onlyInFile: false });
    }
    lists[group] = choices;
  }
  return { lists, rooms: proposeRooms(entities, current, deviceName) };
}

function proposeRooms(entities: Entity[], current: PanelFile | null, deviceName: string): Room[] {
  const rooms: Room[] = [];
  const used = new Set<string>();
  for (const room of asList(current?.rooms)) {
    if (!room || typeof room !== 'object') continue;
    const { name, temperature, humidity } = room as Record<string, unknown>;
    const entry: Room = {
      name: typeof name === 'string' ? name : '',
      temperature: typeof temperature === 'string' ? temperature : '',
      humidity: typeof humidity === 'string' ? humidity : '',
      ticked: true,
      proposed: '',
    };
    if (!entry.temperature && !entry.humidity) continue;
    used.add(entry.temperature).add(entry.humidity);
    rooms.push(entry);
  }
  const fromFile = rooms.length > 0;
  const groups = new Map<string, { name: string; temperature: Entity[]; humidity: Entity[] }>();
  for (const entity of entities) {
    if (entity.group !== 'temperature' && entity.group !== 'humidity') continue;
    if (used.has(entity.id) || leftOut(entity, deviceName)) continue;
    const key = roomKey(entity);
    const group = groups.get(key) ?? { name: roomName(entity), temperature: [], humidity: [] };
    group[entity.group].push(entity);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const count = Math.max(group.temperature.length, group.humidity.length);
    for (let index = 0; index < count; index++) {
      const name = index === 0 ? group.name : `${group.name} ${index + 1}`;
      rooms.push({
        name,
        proposed: name,
        temperature: group.temperature[index]?.id ?? '',
        humidity: group.humidity[index]?.id ?? '',
        // the rooms of a file are the person's choice: the new ones wait for a tick
        ticked: !fromFile && index === 0,
      });
    }
  }
  return rooms;
}

// ---- The file ----

/** 32 random bytes in base64, as the README of HA Panel makes the key. */
export function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

/** A key of the file that the panel takes: 32 bytes in base64. */
export function validKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return atob(value).length === 32;
  } catch {
    return false;
  }
}

export interface Made {
  file: PanelFile;
  /** The key was made here: Home Assistant needs it too. */
  newKey: boolean;
  /** No entity ticked: the panel would show its examples. */
  empty: boolean;
}

/** The entities ticked, each as the file had it (with its options), or as its id. */
function items(current: PanelFile | null, key: string, ticked: string[]): unknown[] {
  const had = new Map<string, unknown>();
  for (const value of asList(current?.[key])) {
    const id = itemId(value);
    if (id !== null && !had.has(id)) had.set(id, value);
  }
  return ticked.map((id) => had.get(id) ?? id);
}

/**
 * The ha_panel.json to write: the keys of the file already there that are not lists of entities
 * (its key, name, friendly_name, quiet_hours...) stay as they are; the lists are those ticked.
 */
export function make(
  proposal: Proposal,
  current: PanelFile | null = null,
  key: () => string = newKey,
): Made {
  const file: PanelFile = {};
  for (const [name, value] of Object.entries(current ?? {})) {
    if (!(ENTITY_KEYS as readonly string[]).includes(name)) file[name] = value;
  }
  const made = !validKey(file.encryption_key);
  if (made) file.encryption_key = key();
  let count = 0;
  for (const group of Object.keys(FILE_LIST) as (keyof typeof FILE_LIST)[]) {
    const ticked = proposal.lists[group]
      .filter((choice) => choice.ticked)
      .map((choice) => choice.entity.id)
      .slice(0, AT_MOST[group] ?? Infinity);
    if (!ticked.length) continue;
    count += ticked.length;
    const list = items(current, FILE_LIST[group], ticked);
    if (group === 'power' && typeof list[0] === 'string')
      list[0] = { entity: list[0], history: true };
    if (group === 'energy') {
      for (const [index, value] of list.entries()) {
        if (typeof value === 'string' && !has(words({ id: value, name: '' }), TODAY))
          list[index] = { entity: value, daily: true };
      }
    }
    if (group === 'weather') file.weather = list[0];
    else file[FILE_LIST[group]] = list;
  }
  const rooms = proposal.rooms
    .filter((room) => room.ticked && (room.temperature || room.humidity))
    .map((room) => {
      const entry: Record<string, string> = { name: room.name.trim() };
      if (room.temperature) entry.temperature = room.temperature;
      if (room.humidity) entry.humidity = room.humidity;
      return entry;
    });
  if (rooms.length) {
    count += rooms.length;
    file.rooms = rooms;
  }
  return { file: ordered(file), newKey: made, empty: count === 0 };
}

/** The keys in the order of the guide's example, the others after them. */
function ordered(file: PanelFile): PanelFile {
  const order = ['name', 'friendly_name', 'encryption_key', ...ENTITY_KEYS, 'quiet_hours'];
  const result: PanelFile = {};
  for (const key of order) if (key in file) result[key] = file[key];
  for (const [key, value] of Object.entries(file)) if (!(key in result)) result[key] = value;
  return result;
}

/** A value on one line, as Python's json.dumps writes it: "a": 1, [1, 2]. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .map(([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`)
      .join(', ')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** The text of the file: one key a line, each list on one line, as the guide writes it. */
export function format(file: PanelFile): string {
  const lines = Object.entries(file).map(
    ([key, value]) => `  ${JSON.stringify(key)}: ${inline(value)}`,
  );
  return `{\n${lines.join(',\n')}\n}\n`;
}

/** An ha_panel.json opened: its object, or why it cannot be read. */
export function readFile(text: string): PanelFile {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ha_panel.json is not an object');
  return value as PanelFile;
}
