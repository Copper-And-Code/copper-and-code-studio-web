// Which lines of src/ the tests run, from the three suites together (pnpm coverage):
//
//   coverage/unit/coverage-final.json   vitest, the unit tests
//   coverage/py/coverage-final.json     vitest, the tests with Pyodide under Node
//   coverage/e2e/*.json                 Chromium's own record of each browser test
//                                       (tests/e2e/fixtures.ts, with LMS_COVERAGE=1)
//
// The browser's record is of the built scripts: the build of a coverage run is not minified and
// has source maps (vite.config.ts), and v8-to-istanbul takes each range back to its source line.
// A line counts as run when any suite ran it. What runs in a worker of the browser (Python's,
// mpy-cross's, the fonts') is not recorded there: those files show what the Node tests run.
//
//   node scripts/coverage.mjs           the report, from what the runs left in coverage/
//   node scripts/coverage.mjs --clean   empties coverage/, before the suites run
//   node scripts/coverage.mjs --below 60   also fails if the lines run are fewer than 60%
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import libCoverage from 'istanbul-lib-coverage';
import v8toIstanbul from 'v8-to-istanbul';
import { BASE } from './site.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'coverage');
const DIST = join(ROOT, 'dist');
const SRC = join(ROOT, 'src') + sep;

/**
 * The scripts the IDE puts into a page as text: recorded by their text, not by an address. The
 * frame of a web version is written without its last line, there for the type checker
 * (src/web/host-page.ts).
 */
const INLINE = ['src/sim/frame.js', 'src/board/demo-frame.js', 'src/web/frame.js'];
const asWritten = (text) => text.replace(/^export \{\};\s*$/m, '');
/**
 * Run where the browser's record does not reach, a worker or the page of a web version whose
 * script is written with its data inside: no line of these is counted, run or not. The tests of
 * the browser do run them (pwa.spec.ts, web.spec.ts, and every test for Python's worker).
 */
const NOT_RECORDED = [
  'src/py/worker.ts',
  'src/board/worker-board.ts',
  'src/mpy/worker.ts',
  'src/fonts/worker.ts',
  'src/web/host.js',
];

/** file → line → how many times it ran (0: never). */
const lines = new Map();
/** file → function name → { line, count }. */
const functions = new Map();

/**
 * only: for a built script, the lines of each source that the script holds. A source the build
 * left parts out of (a class used only in a worker) would otherwise count those lines as run:
 * the conversion takes a line as run unless a range that did not run covers it.
 */
function add(report, only = null) {
  const map = libCoverage.createCoverageMap(report);
  for (const file of map.files()) {
    if (!file.startsWith(SRC)) continue;
    const held = only?.get(file);
    if (only && !held) continue;
    const coverage = map.fileCoverageFor(file);
    const known = lines.get(file) ?? new Map();
    for (const [line, count] of Object.entries(coverage.getLineCoverage())) {
      if (held && !held.has(Number(line))) continue;
      known.set(Number(line), (known.get(Number(line)) ?? 0) + count);
    }
    lines.set(file, known);
    const named = functions.get(file) ?? new Map();
    for (const [id, entry] of Object.entries(coverage.fnMap)) {
      const key = `${entry.name}@${entry.loc?.start.line ?? entry.decl?.start.line ?? 0}`;
      const before = named.get(key) ?? {
        name: entry.name,
        line: entry.loc?.start.line ?? 0,
        count: 0,
      };
      before.count += coverage.f[id] ?? 0;
      named.set(key, before);
    }
    functions.set(file, named);
  }
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The lines of each source that a built script holds, from its source map: file → lines. */
function heldLines(file, map) {
  const held = map.sources.map(() => new Set());
  let source = 0;
  let line = 0;
  for (const group of map.mappings.split(';')) {
    for (const segment of group.split(',')) {
      if (!segment) continue;
      const fields = [];
      let shift = 0;
      let value = 0;
      for (const character of segment) {
        const digit = BASE64.indexOf(character);
        value |= (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
        } else {
          fields.push(value & 1 ? -(value >> 1) : value >> 1);
          shift = 0;
          value = 0;
        }
      }
      if (fields.length < 4) continue;
      source += fields[1];
      line += fields[2];
      held[source]?.add(line + 1);
    }
  }
  return new Map(map.sources.map((path, index) => [resolve(dirname(file), path), held[index]]));
}

/** One script of a browser test, as V8 recorded it, taken back to the sources. */
async function addScript(file, source, sourceMap, recorded, only = null) {
  const converter = v8toIstanbul(
    file,
    0,
    sourceMap ? { source, sourceMap: { sourcemap: sourceMap } } : { source },
  );
  await converter.load();
  converter.applyCoverage(recorded);
  add(converter.toIstanbul(), only);
  converter.destroy();
}

/** The script a record is of: a built one by its file, one written into a page by its text. */
function scriptOf(entry, inline) {
  let path = '';
  try {
    path = new URL(entry.url).pathname;
  } catch {
    // no address: not a script of the site
  }
  if (path.startsWith(`${BASE}assets/`) && path.endsWith('.js')) {
    const file = join(DIST, path.slice(BASE.length));
    return existsSync(`${file}.map`) ? { file, built: true } : null;
  }
  const page = inline.find((one) => one.texts.includes(entry.source));
  return page ? { file: page.path, built: false, text: entry.source } : null;
}

async function addBrowser(folder) {
  if (!existsSync(folder)) return 0;
  const inline = INLINE.map((path) => {
    const text = readFileSync(join(ROOT, path), 'utf8');
    // as it is, or without the line for the type checker: the lines before it are the same
    return { path: join(ROOT, path), texts: [text, asWritten(text)] };
  });
  const names = readdirSync(folder).filter((entry) => entry.endsWith('.json'));
  const read = (name) => JSON.parse(readFileSync(join(folder, name), 'utf8'));
  // A page loaded again in the same test gives, at times, a record of its script with the whole
  // of it as one function that ran, and nothing inside: every line would count as run. A whole
  // record names every function of the script, called or not: the ones with far fewer are left out.
  const most = new Map();
  for (const name of names) {
    for (const entry of read(name)) {
      const script = scriptOf(entry, inline);
      if (script) {
        most.set(script.file, Math.max(most.get(script.file) ?? 0, entry.functions.length));
      }
    }
  }
  const maps = new Map();
  let scripts = 0;
  for (const name of names) {
    for (const entry of read(name)) {
      const script = scriptOf(entry, inline);
      if (!script || entry.functions.length < (most.get(script.file) ?? 0) / 2) continue;
      if (!script.built) {
        await addScript(script.file, script.text, null, entry.functions);
        scripts++;
        continue;
      }
      if (!maps.has(script.file)) {
        const map = JSON.parse(readFileSync(`${script.file}.map`, 'utf8'));
        maps.set(script.file, {
          source: readFileSync(script.file, 'utf8'),
          map,
          held: heldLines(script.file, map),
        });
      }
      const built = maps.get(script.file);
      // the record is of this build only: another build has other offsets
      if (entry.source !== undefined && entry.source !== built.source) continue;
      await addScript(script.file, built.source, built.map, entry.functions, built.held);
      scripts++;
    }
  }
  return scripts;
}

function walk(folder, found = []) {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) walk(path, found);
    else if (/\.(ts|js)$/.test(name) && !name.endsWith('.d.ts')) found.push(path);
  }
  return found;
}

/** 3, 4, 5, 9 → "3-5, 9": lines one or two apart are one range, the gap is brackets or comments. */
function ranges(numbers) {
  const found = [];
  for (const line of [...numbers].sort((a, b) => a - b)) {
    const last = found.at(-1);
    if (last && line - last[1] <= 3) last[1] = line;
    else found.push([line, line]);
  }
  return found.map(([from, to]) => (from === to ? String(from) : `${from}-${to}`)).join(', ');
}

/** A line with something to run: not empty, not a comment, not only brackets. */
function codeLines(file) {
  const found = new Set();
  let comment = false;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((text, index) => {
      const line = text.trim();
      if (comment) {
        if (line.includes('*/')) comment = false;
        return;
      }
      if (line.startsWith('/*')) {
        comment = !line.includes('*/');
        return;
      }
      if (!line || line.startsWith('//') || /^[\])}{(;,]*$/.test(line)) return;
      found.add(index + 1);
    });
  return found;
}

if (process.argv.includes('--clean')) {
  // before the suites run: what an earlier run left would be counted again
  rmSync(OUT, { recursive: true, force: true });
  process.exit(0);
}

for (const suite of ['unit', 'py']) {
  const file = join(OUT, suite, 'coverage-final.json');
  if (existsSync(file)) add(JSON.parse(readFileSync(file, 'utf8')));
  else console.log(`coverage: no ${suite} report (${relative(ROOT, file)})`);
}
const scripts = await addBrowser(join(OUT, 'e2e'));
console.log(`coverage: ${scripts} scripts of browser tests`);

const rows = [];
const unrecorded = [];
for (const file of walk(join(ROOT, 'src')).sort()) {
  const name = relative(ROOT, file).split(sep).join('/');
  if (NOT_RECORDED.includes(name)) {
    unrecorded.push(name);
    continue;
  }
  const code = codeLines(file);
  const known = lines.get(file);
  const measured = known ? [...known.keys()].filter((line) => code.has(line)) : [];
  const run = measured.filter((line) => (known.get(line) ?? 0) > 0);
  const never = [...(functions.get(file)?.values() ?? [])]
    .filter((entry) => entry.count === 0 && entry.name && !entry.name.startsWith('(anonymous'))
    .sort((a, b) => a.line - b.line)
    .map((entry) => entry.name);
  const ran = new Set(run);
  rows.push({
    file: name,
    // the lines never run, as ranges: where a test is missing
    missing: ranges(known ? measured.filter((line) => !ran.has(line)) : [...code]),
    // a file no test loaded: all its lines count, none run
    lines: known ? measured.length : code.size,
    run: run.length,
    loaded: Boolean(known),
    never: [...new Set(never)],
  });
}
const total = rows.reduce(
  (sum, row) => ({ lines: sum.lines + row.lines, run: sum.run + row.run }),
  {
    lines: 0,
    run: 0,
  },
);
const percent = (row) => (row.lines ? (100 * row.run) / row.lines : 100);

mkdirSync(OUT, { recursive: true });
writeFileSync(
  join(OUT, 'summary.json'),
  JSON.stringify(
    { total: { ...total, percent: percent(total) }, notRecorded: unrecorded, files: rows },
    null,
    1,
  ),
);
console.log('\n  lines    run  file');
for (const row of [...rows].sort((a, b) => percent(a) - percent(b))) {
  const mark = row.loaded ? '' : '  (loaded by no test)';
  console.log(
    `${String(row.lines).padStart(7)} ${percent(row).toFixed(0).padStart(5)}%  ${row.file}${mark}`,
  );
}
console.log(
  `\ncoverage: ${total.run} of ${total.lines} lines of src/ run by the tests, ${percent(total).toFixed(1)}%`,
);
console.log(`coverage: not counted, run where the record does not reach: ${unrecorded.join(', ')}`);
console.log(`coverage: per file, with the functions never called, in coverage/summary.json`);

const below = process.argv.indexOf('--below');
if (below >= 0 && percent(total) < Number(process.argv[below + 1])) {
  console.error(`coverage: below ${process.argv[below + 1]}%`);
  process.exit(1);
}
