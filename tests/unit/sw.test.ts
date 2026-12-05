// The site's service worker (src/pwa/sw.js) with a made-up host and a made-up Cache Storage: what
// it downloads, checks and keeps when a deploy installs, what it removes when it takes over, and
// what it answers. The browser tests (tests/e2e/pwa.spec.ts) try it in a real browser, where the
// cases here cannot be made to happen: a file that changes under an install, a host that fails.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const SCOPE = 'https://site.test/app/';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Cache Storage, as much of it as the worker uses. */
class FakeCaches {
  readonly stores = new Map<string, Map<string, Response>>();
  keys = async () => [...this.stores.keys()];
  delete = async (name: string) => this.stores.delete(name);
  open = async (name: string) => {
    const store = this.stores.get(name) ?? new Map<string, Response>();
    this.stores.set(name, store);
    return {
      match: async (url: string) => store.get(url)?.clone(),
      put: async (url: string, response: Response) => void store.set(url, response),
      keys: async () => [...store.keys()],
    };
  };
  async text(name: string, path: string) {
    return this.stores
      .get(name)
      ?.get(SCOPE + path)
      ?.clone()
      .text();
  }
}

interface Listeners {
  install(event: { waitUntil(done: Promise<unknown>): void }): void;
  activate(event: { waitUntil(done: Promise<unknown>): void }): void;
  message(event: {
    data: unknown;
    ports?: { postMessage(answer: unknown): void }[];
    waitUntil?(done: Promise<unknown>): void;
  }): void;
  fetch(event: {
    request: { method: string; url: string; mode: string };
    respondWith(reply: Promise<Response>): void;
  }): void;
}

let loads = 0;

/** The worker of a deploy with these files, on a host that serves `served` (path → text). */
async function worker(
  files: Record<string, string>,
  served: Record<string, string | number>,
  tabs = 1,
) {
  const caches = new FakeCaches();
  const fetched: string[] = [];
  const listeners = {} as Listeners;
  const self = {
    registration: { scope: SCOPE },
    addEventListener: (type: keyof Listeners, listener: never) => (listeners[type] = listener),
    skipWaiting: vi.fn(async () => {}),
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => Array.from({ length: tabs }, () => ({}))),
    },
  };
  vi.stubGlobal('self', self);
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('__LMS_FILES__', files);
  vi.stubGlobal('__LMS_VERSION__', 'v2');
  vi.stubGlobal('__LMS_RELEASE__', 'v9.9.9');
  vi.stubGlobal('fetch', async (url: string | { url: string }, init?: { cache?: string }) => {
    const address = typeof url === 'string' ? url : url.url;
    fetched.push(`${init?.cache ?? 'request'}:${address.slice(SCOPE.length)}`);
    const answer = served[`${init?.cache ?? ''}:${address.slice(SCOPE.length)}`];
    const body = answer ?? served[address.slice(SCOPE.length)];
    if (typeof body === 'number') return new Response('', { status: body });
    if (body === undefined) return new Response('', { status: 404 });
    return new Response(body, { headers: { 'Content-Type': 'text/plain' } });
  });
  // each test its own worker: the file is a script, read again with another address
  await import(/* @vite-ignore */ `../../src/pwa/sw.js?load=${++loads}`);
  const waited = (type: 'install' | 'activate') => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]({
      waitUntil: (promise) => {
        done = promise;
      },
    });
    return done;
  };
  /** The answer to a request, or null when the worker leaves it to the network. */
  const answer = async (path: string, request: { method?: string; mode?: string } = {}) => {
    let reply: Promise<Response> | null = null;
    listeners.fetch({
      request: {
        method: request.method ?? 'GET',
        url: path.startsWith('http') ? path : SCOPE + path,
        mode: request.mode ?? 'cors',
      },
      respondWith: (promise) => {
        reply = promise;
      },
    });
    return reply === null ? null : (await (reply as Promise<Response>)).text();
  };
  return { caches, fetched, self, listeners, waited, answer };
}

afterEach(() => vi.unstubAllGlobals());

describe('the service worker: installing a deploy', () => {
  const FILES = { 'index.html': sha256('<page>'), 'assets/app.js': sha256('code') };

  it('downloads every file of the deploy, checked, into the cache of this deploy', async () => {
    const sw = await worker(FILES, { 'index.html': '<page>', 'assets/app.js': 'code' });
    await sw.waited('install');
    expect(sw.fetched.sort()).toEqual(['default:assets/app.js', 'default:index.html']);
    expect(await sw.caches.keys()).toEqual(['lms-app-v2']);
    expect(await sw.caches.text('lms-app-v2', 'index.html')).toBe('<page>');
    const kept = sw.caches.stores.get('lms-app-v2')?.get(`${SCOPE}assets/app.js`);
    expect(kept?.headers.get('x-lms-sha256')).toBe(FILES['assets/app.js']);
    expect(kept?.headers.get('Content-Type')).toBe('text/plain');
  });

  it('asks the server again when the copy at hand is of another deploy', async () => {
    // the HTTP cache still has the file of the deploy before
    const sw = await worker(FILES, {
      'index.html': '<page>',
      'default:assets/app.js': 'old code',
      'no-cache:assets/app.js': 'code',
    });
    await sw.waited('install');
    expect(sw.fetched).toContain('no-cache:assets/app.js');
    expect(await sw.caches.text('lms-app-v2', 'assets/app.js')).toBe('code');
  });

  it('fails when the host has another version of a file, or cannot give it', async () => {
    const other = await worker(FILES, { 'index.html': '<page>', 'assets/app.js': 'other code' });
    await expect(other.waited('install')).rejects.toThrow(
      'the server has another version of this file',
    );
    const missing = await worker(FILES, { 'index.html': '<page>', 'assets/app.js': 503 });
    await expect(missing.waited('install')).rejects.toThrow('HTTP 503');
  });

  it('takes a file that did not change from the cache of the deploy before', async () => {
    const sw = await worker(FILES, { 'index.html': '<page>' });
    const before = await sw.caches.open('lms-app-v1');
    await before.put(
      `${SCOPE}assets/app.js`,
      new Response('code', { headers: { 'x-lms-sha256': FILES['assets/app.js'] } }),
    );
    // the page of the deploy before is another file: not taken
    await before.put(
      `${SCOPE}index.html`,
      new Response('<old page>', { headers: { 'x-lms-sha256': sha256('<old page>') } }),
    );
    await sw.waited('install');
    expect(sw.fetched).toEqual(['default:index.html']);
    expect(await sw.caches.text('lms-app-v2', 'assets/app.js')).toBe('code');
    expect(await sw.caches.text('lms-app-v2', 'index.html')).toBe('<page>');
  });

  it('goes on from where an install stopped', async () => {
    const sw = await worker(FILES, { 'assets/app.js': 'code' });
    const half = await sw.caches.open('lms-app-v2');
    await half.put(`${SCOPE}index.html`, new Response('<page>'));
    await sw.waited('install');
    expect(sw.fetched).toEqual(['default:assets/app.js']);
  });
});

describe('the service worker: taking over and answering', () => {
  const FILES = { 'index.html': sha256('<page>'), 'assets/app.js': sha256('code') };
  const SERVED = { 'index.html': '<page>', 'assets/app.js': 'code' };

  it('removes the caches of the deploys before, and no other, then takes the pages', async () => {
    const sw = await worker(FILES, SERVED);
    await sw.caches.open('lms-app-v1');
    await sw.caches.open('lms-web-preview');
    await sw.waited('install');
    await sw.waited('activate');
    expect((await sw.caches.keys()).sort()).toEqual(['lms-app-v2', 'lms-web-preview']);
    expect(sw.self.clients.claim).toHaveBeenCalledOnce();
  });

  it('takes over at once only when the page asks', async () => {
    const sw = await worker(FILES, SERVED);
    sw.listeners.message({ data: 'something else' });
    expect(sw.self.skipWaiting).not.toHaveBeenCalled();
    sw.listeners.message({ data: 'skip-waiting' });
    expect(sw.self.skipWaiting).toHaveBeenCalledOnce();
  });

  /** The worker's answer to a message sent with a port, once what it waits for is done. */
  async function ask(sw: Awaited<ReturnType<typeof worker>>, data: string) {
    const answers: unknown[] = [];
    let done: Promise<unknown> = Promise.resolve();
    sw.listeners.message({
      data,
      ports: [{ postMessage: (answer) => answers.push(answer) }],
      waitUntil: (promise) => {
        done = promise;
      },
    });
    await done;
    return answers;
  }

  it('names the upstream tag of its deploy', async () => {
    const sw = await worker(FILES, SERVED);
    expect(await ask(sw, 'release')).toEqual(['v9.9.9']);
    expect(sw.self.skipWaiting).not.toHaveBeenCalled();
  });

  it('takes over for a page that opens only when no other tab of the IDE is open', async () => {
    const alone = await worker(FILES, SERVED, 1);
    expect(await ask(alone, 'take-over-if-alone')).toEqual([true]);
    expect(alone.self.skipWaiting).toHaveBeenCalledOnce();
    const two = await worker(FILES, SERVED, 2);
    expect(await ask(two, 'take-over-if-alone')).toEqual([false]);
    expect(two.self.skipWaiting).not.toHaveBeenCalled();
  });

  it('answers the files of the deploy from its cache, the page for the site itself', async () => {
    const sw = await worker(FILES, SERVED);
    await sw.waited('install');
    sw.fetched.length = 0;
    expect(await sw.answer('assets/app.js')).toBe('code');
    expect(await sw.answer('')).toBe('<page>');
    expect(await sw.answer('index.html?capture=1', { mode: 'navigate' })).toBe('<page>');
    expect(sw.fetched).toEqual([]); // nothing asked of the network
  });

  it('asks the network for a file of the deploy that its cache lost', async () => {
    const sw = await worker(FILES, SERVED);
    expect(await sw.answer('assets/app.js')).toBe('code');
    expect(sw.fetched).toEqual(['request:assets/app.js']);
  });

  it('leaves to the network what is not a file of the deploy', async () => {
    // a file of the site under preview/ is listed with the others, and still not answered here:
    // that address belongs to the worker of the web versions opened from the IDE
    const listed = { ...FILES, 'preview/of-the-site.js': sha256('its own') };
    const sw = await worker(listed, { ...SERVED, 'preview/of-the-site.js': 'its own' });
    await sw.waited('install');
    expect(await sw.answer('preview/of-the-site.js')).toBeNull();
    expect(await sw.answer('preview/Game-web-1/index.html', { mode: 'navigate' })).toBeNull();
    expect(await sw.answer('assets/not-listed.js')).toBeNull();
    expect(await sw.answer('assets/app.js', { method: 'POST' })).toBeNull();
    expect(await sw.answer('https://elsewhere.test/app/assets/app.js')).toBeNull();
    expect(await sw.answer('https://site.test/other/assets/app.js')).toBeNull();
    expect(await sw.answer('assets/%E0%A4%A.js')).toBeNull(); // not a path at all
  });
});
