// The page that writes ha_panel.json for HA Panel, on its own beside the IDE: the template of
// upstream's guide to copy, what Home Assistant listed pasted or opened, an ha_panel.json already
// there opened too, the entities ticked by the guide's rules (src/ha-panel-file/entities.ts), and
// the file downloaded. Nothing leaves the browser: no request is made with what is pasted.
import { LANGUAGES, N_, addLanguage, language, setLanguage, tr } from '../i18n/tr.ts';
import german from './de.json';
import {
  AT_MOST,
  TEMPLATE,
  format,
  make,
  newKey,
  parse,
  propose,
  readFile,
  screenName,
  type Choice,
  type PanelFile,
  type Proposal,
} from './entities.ts';

type ListKey = keyof Proposal['lists'];

// German, as upstream's guide of HA Panel, on this page only (src/i18n/tr.ts addLanguage). A link
// of the guide names its language: ?lang=de, ?lang=it, ?lang=en.
addLanguage('de', 'Deutsch', german);
const asked = new URLSearchParams(location.search).get('lang');
if (asked && asked in LANGUAGES) setLanguage(asked);

/** The lists of the page, in the order of the tabs of the panel. */
const LISTS: [ListKey | 'rooms', string][] = [
  ['lights', N_('Lights')],
  ['plugs', N_('Plugs')],
  ['rooms', N_('Rooms')],
  ['weather', N_('Weather')],
  ['power', N_('Power')],
  ['energy', N_('Energy')],
  ['scenes', N_('Scenes')],
  ['automations', N_('Automations')],
];

const state = {
  text: '',
  current: null as PanelFile | null,
  currentName: '',
  currentError: '',
  proposal: propose([]),
  /** Made once, when a file is first written without a key: the same key in every preview. */
  key: '',
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function button(label: string, testId: string, action: () => void): HTMLButtonElement {
  const node = element('button', { type: 'button', 'data-testid': testId }, label);
  node.addEventListener('click', action);
  return node;
}

/** A button that opens a file of the PC and gives its text. */
function openButton(
  label: string,
  testId: string,
  accept: string,
  opened: (name: string, text: string) => void,
) {
  const input = element('input', {
    type: 'file',
    accept,
    hidden: '',
    'data-testid': `${testId}-input`,
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void file.text().then((text) => opened(file.name, text));
    input.value = '';
  });
  const node = button(label, testId, () => input.click());
  return element('span', {}, node, input);
}

function key(): string {
  state.key ||= newKey();
  return state.key;
}

/** The proposed names of the rooms in the page's language, unless the person changed them. */
function nameRooms(): void {
  for (const room of state.proposal.rooms) {
    if (!room.proposed) continue;
    const spellings = [
      room.proposed,
      ...Object.keys(LANGUAGES).map((code) => screenName(room.proposed, code)),
    ];
    if (spellings.includes(room.name)) room.name = screenName(room.proposed, language());
  }
}

function repropose(): void {
  state.proposal = propose(parse(state.text), state.current);
  nameRooms();
  renderLists();
  renderResult();
}

// ---- The page ----

const page = document.getElementById('page') as HTMLElement;
const lists = element('div', { class: 'lists', 'data-testid': 'lists' });
const result = element('div', { class: 'result' });
const currentState = element('p', { class: 'muted', 'data-testid': 'current-state' });

function render(): void {
  document.documentElement.lang = language();
  document.title = tr('HA Panel: your ha_panel.json');
  const languages = element('select', { 'aria-label': tr('Language'), 'data-testid': 'language' });
  for (const [code, name] of Object.entries(LANGUAGES)) {
    const option = element('option', { value: code }, name);
    option.selected = code === language();
    languages.append(option);
  }
  languages.addEventListener('change', () => {
    setLanguage(languages.value);
    nameRooms();
    render();
  });

  const copied = element('span', { class: 'muted', role: 'status' });
  const template = element('pre', { class: 'template', 'data-testid': 'template' }, TEMPLATE);
  const copy = button(tr('Copy the Template'), 'copy-template', () => {
    void navigator.clipboard
      .writeText(TEMPLATE)
      .then(() => (copied.textContent = tr('Copied')))
      .catch(() => (copied.textContent = tr('Select the template and copy it with Ctrl+C')));
  });

  const pasted = element('textarea', {
    rows: '10',
    spellcheck: 'false',
    placeholder: tr('Paste here (Ctrl+V) the result of the template, or any text with entity ids'),
    'data-testid': 'pasted',
  });
  pasted.value = state.text;
  pasted.addEventListener('input', () => {
    state.text = pasted.value;
    repropose();
  });
  const openText = openButton(
    tr('Open a File…'),
    'open-text',
    '.txt,.csv,.json,.yaml,text/*',
    (_name, text) => {
      state.text = pasted.value = text;
      repropose();
    },
  );

  const openCurrent = openButton(
    tr('Open ha_panel.json…'),
    'open-current',
    '.json,application/json',
    (name, text) => {
      try {
        state.current = readFile(text);
        state.currentName = name;
        state.currentError = '';
      } catch (error) {
        state.current = null;
        state.currentName = '';
        state.currentError = tr('{name} cannot be read: {error}', {
          name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      renderCurrent();
      repropose();
    },
  );
  const forget = button(tr('Forget It'), 'forget-current', () => {
    state.current = null;
    state.currentName = state.currentError = '';
    renderCurrent();
    repropose();
  });

  page.replaceChildren(
    element('header', {}, element('h1', {}, tr('HA Panel: your ha_panel.json')), languages),
    // the words of upstream's German guide (docs/ha-panel-de.md), in German only
    language() === 'de'
      ? element(
          'p',
          { class: 'muted', 'data-testid': 'machine-translation' },
          'Diese Übersetzung wurde mit einem KI-Assistenten erstellt und noch nicht von ' +
            'Muttersprachlern geprüft.',
        )
      : '',
    element(
      'p',
      {},
      tr(
        'The panel shows the entities of Home Assistant that ha_panel.json names, at the top of its SD card. This page makes the file from what Home Assistant lists. Nothing you paste or open leaves this browser.',
      ),
    ),
    element(
      'section',
      {},
      element('h2', {}, tr('1. List your entities in Home Assistant')),
      element(
        'p',
        {},
        tr(
          'In Home Assistant, open Developer tools → Template, paste this template, and copy the result shown on the right.',
        ),
      ),
      template,
      element('p', {}, copy, ' ', copied),
    ),
    element(
      'section',
      {},
      element('h2', {}, tr('2. Paste the result')),
      pasted,
      element('p', {}, openText),
    ),
    element(
      'section',
      {},
      element('h2', {}, tr('3. Your ha_panel.json, if the panel has one')),
      element(
        'p',
        {},
        tr(
          'Open it to keep its key, its name and its settings, and the entities it has, in their order. Take it from the card, or from the board with Studio.',
        ),
      ),
      element('p', {}, openCurrent, ' ', forget),
      currentState,
    ),
    element(
      'section',
      {},
      element('h2', {}, tr('4. Tick what the panel shows')),
      element(
        'p',
        { class: 'muted' },
        tr(
          'Ticked by the rules of the guide: no settings of devices, no entities of the panel itself, no temperature of a device, no energy returned. Change what you want. A tab with nothing ticked is hidden on the panel.',
        ),
      ),
      lists,
    ),
    element('section', {}, element('h2', {}, tr('5. Download the file')), result),
  );
  renderCurrent();
  renderLists();
  renderResult();
}

function renderCurrent(): void {
  currentState.classList.toggle('danger', Boolean(state.currentError));
  currentState.textContent = state.currentError
    ? state.currentError
    : state.current
      ? tr('Opened: {name}.', { name: state.currentName })
      : tr('No file opened: a new one is made, with a new key.');
}

function choiceRow(group: ListKey, choice: Choice, index: number): HTMLElement {
  const box = element('input', { type: 'checkbox', 'data-testid': `tick-${choice.entity.id}` });
  box.checked = choice.ticked;
  const limit = AT_MOST[group];
  const count = state.proposal.lists[group].filter((item) => item.ticked).length;
  box.disabled = !choice.ticked && limit !== undefined && count >= limit;
  box.addEventListener('change', () => {
    const list = state.proposal.lists[group];
    if (list[index]) list[index].ticked = box.checked;
    renderLists();
    renderResult();
  });
  const notes = [choice.entity.area, choice.entity.name].filter(Boolean).join(' · ');
  const label = element(
    'label',
    {},
    box,
    element('code', {}, choice.entity.id),
    notes ? element('span', { class: 'muted' }, ` ${notes}`) : '',
    choice.reason ? element('span', { class: 'reason' }, ` — ${tr(choice.reason)}`) : '',
    choice.onlyInFile ? element('span', { class: 'reason' }, ` — ${tr('only in your file')}`) : '',
  );
  return element('li', {}, label);
}

function renderLists(): void {
  const sections: HTMLElement[] = [];
  for (const [key, title] of LISTS) {
    const items =
      key === 'rooms'
        ? state.proposal.rooms.map((room, index) => {
            const box = element('input', { type: 'checkbox', 'data-testid': `room-${index}` });
            box.checked = room.ticked;
            box.addEventListener('change', () => {
              room.ticked = box.checked;
              renderLists();
              renderResult();
            });
            const name = element('input', {
              type: 'text',
              'aria-label': tr('Name of the room'),
              'data-testid': `room-name-${index}`,
            });
            name.value = room.name;
            name.addEventListener('input', () => {
              room.name = name.value;
              renderResult();
            });
            const ids = [room.temperature, room.humidity].filter(Boolean);
            return element(
              'li',
              {},
              element('label', {}, box, name),
              ...ids.map((id) => element('code', {}, id)),
            );
          })
        : state.proposal.lists[key].map((choice, index) => choiceRow(key, choice, index));
    if (!items.length) continue;
    const ticked =
      key === 'rooms'
        ? state.proposal.rooms.filter((room) => room.ticked).length
        : state.proposal.lists[key].filter((choice) => choice.ticked).length;
    const limit = key === 'rooms' ? undefined : AT_MOST[key];
    sections.push(
      element(
        'details',
        { open: '', 'data-testid': `list-${key}` },
        element(
          'summary',
          {},
          tr(title),
          element(
            'span',
            { class: 'muted' },
            ` ${limit ? tr('{ticked} of {count} ticked, at most {limit}', { ticked, count: items.length, limit }) : tr('{ticked} of {count} ticked', { ticked, count: items.length })}`,
          ),
        ),
        element('ul', {}, ...items),
      ),
    );
  }
  lists.replaceChildren(
    ...(sections.length
      ? sections
      : [
          element(
            'p',
            { class: 'muted' },
            tr('Paste the result of the template above: the entities show here.'),
          ),
        ]),
  );
}

function renderResult(): void {
  const made = make(state.proposal, state.current, key);
  const text = format(made.file);
  const notes: HTMLElement[] = [];
  if (made.newKey) {
    notes.push(
      element(
        'p',
        { class: 'warning', 'data-testid': 'new-key' },
        tr(
          'A new encryption key was made: {key}. Give the same key to Home Assistant when you add the panel (ESPHome integration, encryption key). A panel already in Home Assistant with another key, or none, can no longer connect until Home Assistant has this one.',
          { key: String(made.file.encryption_key) },
        ),
      ),
    );
  } else {
    notes.push(
      element(
        'p',
        { class: 'muted', 'data-testid': 'kept-key' },
        tr('The key of your file is kept.'),
      ),
    );
  }
  if (made.empty)
    notes.push(
      element(
        'p',
        { class: 'warning', 'data-testid': 'empty' },
        tr('No entity ticked: the panel would show its examples.'),
      ),
    );
  const download = button(tr('Download ha_panel.json'), 'download', () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = element('a', { href: url, download: 'ha_panel.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  result.replaceChildren(
    ...notes,
    element('pre', { class: 'file', 'data-testid': 'file' }, text),
    element('p', {}, download),
    element(
      'p',
      { class: 'muted' },
      tr(
        'Put it at the top of the SD card of the panel, or send it with Studio (Device → Upload Files…, folder /sd), then restart the panel. With its key, the file is private: keep it out of shared folders and repositories.',
      ),
    ),
  );
}

render();
