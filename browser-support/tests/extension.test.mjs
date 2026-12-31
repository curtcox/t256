import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { computeCid, parseUri } from '../../implementations/ecmascript/uri.mjs';
import { page as pageFunctions } from '../extensions/shared/page.mjs';
import { tabOrigin } from '../extensions/shared/tabs.mjs';
import { viewerUrl } from '../extensions/shared/viewer.mjs';

const script = fileURLToPath(new URL('../build_extensions.py', import.meta.url));
const build = (output, ...options) => execFileSync(process.env.T256_PYTHON ?? 'python3', [script, '--output', output, ...options]);
let destination;
before(async () => {
  destination = await mkdtemp(path.join(tmpdir(), 't256-extension-unit-'));
  build(destination);
});
after(() => rm(destination, { recursive: true, force: true }));

/** Run a built script as a browser would, with what the test provides in place of its page or extension API. */
async function run(file, globals, directory = destination) {
  const context = vm.createContext({
    console, URL, URLSearchParams, Blob, Response, AbortController, AbortSignal, DOMException, TextEncoder, TextDecoder,
    Uint8Array, atob, btoa, crypto: globalThis.crypto, setTimeout, clearTimeout, ...globals,
  });
  vm.runInContext(await readFile(path.join(directory, file), 'utf8'), context, { filename: file });
  return context;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('viewer addresses are trusted pages, and receive a canonical URI in the fragment', async () => {
  const cid = await computeCid('hash content'.repeat(20));
  assert.equal(viewerUrl('https://viewer.example/project/resolve.html', `T256:${cid}.TXT`), `https://viewer.example/project/resolve.html#uri=${encodeURIComponent(`t256:${cid}.txt`)}`);
  for (const viewer of ['javascript:alert(1)', 'http://remote.example/resolve.html', 'https://user:secret@viewer.example/', 'https://viewer.example/?capability=secret', 'https://viewer.example/#secret']) {
    assert.throws(() => viewerUrl(viewer, 't256:AAAAAAAFaGVsbG8'));
  }
  assert.throws(() => viewerUrl('https://viewer.example/', 't256:AAAAAAABeB'));
});

test('the popup and background call only functions the page script has, and pages load only built scripts', async () => {
  const called = new Set();
  for (const file of ['popup', 'background']) {
    const source = await readFile(new URL(`../extensions/shared/${file}.mjs`, import.meta.url), 'utf8');
    for (const [, name] of source.matchAll(/\b(?:callPage|runInPage|callCurrentPage)\([^']*?'(\w+)'/g)) called.add(name);
  }
  assert.ok(called.size >= 7);
  for (const name of called) assert.equal(typeof pageFunctions[name], 'function', name);
  const { t256Page } = await run('chromium/page.js', {});
  assert.deepEqual(Object.keys(t256Page), Object.keys(pageFunctions));
  assert.deepEqual(plain(t256Page.watching()), { links: { watching: false }, resources: { watching: false } });
  for (const browser of ['chromium', 'firefox', 'safari']) {
    const manifest = JSON.parse(await readFile(path.join(destination, browser, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.background, browser === 'firefox' ? { scripts: ['background.js'] } : { service_worker: 'background.js' });
    const popup = await readFile(path.join(destination, browser, 'popup.html'), 'utf8');
    assert.deepEqual([...popup.matchAll(/<script[^>]*src="([^"]+)"/g)].map(match => match[1]), ['popup.js']);
  }
});

test('built extension keyword accepts CIDs/full URIs and rejects invalid input before native launch', async () => {
  const cid = await computeCid('hash content'.repeat(20));
  for (const browser of ['chromium', 'firefox']) {
    const events = {}, messages = [], opened = [], hints = [];
    const event = name => ({ addListener: listener => { events[name] = listener; } });
    const api = {
      runtime: { onInstalled: event('installed'), onMessage: event('message'), sendNativeMessage: async (host, message) => {
        assert.equal(host, 'org.t256.helper'); messages.push(message);
        return { url: `http://127.0.0.1:25600/view/${message.uri.slice(5)}` };
      } },
      contextMenus: { onClicked: event('menu') },
      tabs: { create: async value => { opened.push(value); } },
      omnibox: {
        onInputStarted: event('started'), onInputChanged: event('changed'), onInputEntered: event('entered'),
        setDefaultSuggestion: value => { hints.push(value.description); },
      },
    };
    await run(`${browser}/background.js`, { [browser === 'firefox' ? 'browser' : 'chrome']: api });
    events.started(); assert.match(hints.at(-1), /CID or a full t256 URI/);
    for (const value of [' AAA AAA ', 't256://AAAAAAAFaGVsbG8', 'AAAAAAABeB', 'web+t256:AAAAAAAFaGVsbG8', 'AAAAAAAFaGVsbG8#fragment', '']) {
      events.changed(value, suggestions => assert.equal(suggestions.length, 0));
      assert.match(hints.at(-1), /valid CID/);
      events.entered(value);
    }
    assert.equal(messages.length, 0);
    for (const [input, expected] of [
      [' AAAAAAAFaGVsbG8.TXT ', 't256:AAAAAAAFaGVsbG8.txt'],
      [`T256:${cid}.TAR.GZ`, `t256:${cid}.tar.gz`],
    ]) {
      events.changed(input, () => {}); assert.match(hints.at(-1), /Open verified/);
      events.entered(input);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(messages.at(-1).uri, expected);
      assert.equal(messages.at(-1).destination, 'extension');
      assert.equal(opened.at(-1).url, `http://127.0.0.1:25600/view/${expected.slice(5)}`);
    }
    // Verify blocked tab launch reports browser_launch_blocked via runtime.onMessage.
    api.tabs.create = async () => { throw new Error('Tab creation blocked'); };
    const blockedReply = await new Promise(resolve => {
      events.message({ action: 'open', uri: 't256:AAAAAAAFaGVsbG8.txt' }, { id: api.runtime.id }, resolve);
    });
    assert.match(blockedReply.error, /Browser launch was blocked/);
  }
});

test('optional Firefox manifest protocol_handlers stays separate from Chromium/Safari and off by default', async () => {
  const defaultOut = await mkdtemp(path.join(tmpdir(), 't256-ext-default-'));
  const handlerOut = await mkdtemp(path.join(tmpdir(), 't256-ext-ff-handler-'));
  try {
    build(defaultOut);
    for (const browser of ['chromium', 'firefox', 'safari']) {
      const manifest = JSON.parse(await readFile(path.join(defaultOut, browser, 'manifest.json'), 'utf8'));
      assert.equal(manifest.protocol_handlers, undefined, `${browser} should not register protocol_handlers by default`);
      await assert.rejects(access(path.join(defaultOut, browser, 'handler.html')));
    }
    build(handlerOut, '--firefox-protocol-handler');
    const ffManifest = JSON.parse(await readFile(path.join(handlerOut, 'firefox/manifest.json'), 'utf8'));
    assert.deepEqual(ffManifest.protocol_handlers, [{
      protocol: 'web+tcontent',
      name: 't256 extension viewer',
      uriTemplate: 'handler.html#uri=%s',
    }]);
    await access(path.join(handlerOut, 'firefox/handler.html'));
    for (const other of ['chromium', 'safari']) {
      const manifest = JSON.parse(await readFile(path.join(handlerOut, other, 'manifest.json'), 'utf8'));
      assert.equal(manifest.protocol_handlers, undefined, `${other} must never receive Firefox protocol_handlers`);
      await assert.rejects(access(path.join(handlerOut, other, 'handler.html')));
    }
    // What handler.html shows for a fragment.
    const show = async (hash, locale = 'en') => {
      const elements = {};
      const messages = JSON.parse(await readFile(path.join(handlerOut, `firefox/_locales/${locale}/messages.json`), 'utf8'));
      const page = [{ dataset: { i18n: 'handlerIntro' }, textContent: 'English' }];
      const document = { documentElement: {}, querySelector: name => elements[name] ??= { value: '', addEventListener() {} },
        querySelectorAll: name => name === '[data-i18n]' ? page : [] };
      await run('firefox/handler.js', { document, location: { hash }, window: { addEventListener() {} },
        browser: { i18n: { getMessage: key => messages[key]?.message ?? '' } } }, handlerOut);
      assert.equal(document.documentElement.lang, messages.languageTag.message);
      assert.equal(page[0].textContent, messages.handlerIntro.message);
      return { uri: elements['#uri'].value, status: elements['#status'].textContent, disabled: elements['#open-helper'].disabled };
    };
    const cid = await computeCid('firefox handler payload'.repeat(10));
    const canonical = `t256:${cid}.tar.gz`;
    const alias = `WEB+TCONTENT:${cid}.TAR.GZ`;
    assert.deepEqual(await show('#uri=' + encodeURIComponent(alias)), { uri: canonical, status: 'Ready. Choose how to open this verified URI.', disabled: false });
    assert.deepEqual(await show(''), { uri: '', status: 'No link provided.', disabled: true });
    assert.equal((await show('', 'pt_BR')).status, 'Nenhum link fornecido.');
    assert.equal((await show('', 'zh_CN')).status, '未提供链接。');
    for (const bad of [
      '#uri=' + encodeURIComponent(`web+t256:${cid}`),
      '#uri=' + encodeURIComponent(encodeURIComponent(alias)),
      '#uri=' + encodeURIComponent(alias) + '&uri=' + encodeURIComponent(canonical),
      '#other=value',
    ]) {
      const { uri, disabled } = await show(bad);
      assert.deepEqual({ uri, disabled }, { uri: '', disabled: true });
    }
    // Verify background.js accepts extension-owned handler.html tabs but rejects web page tabs.
    const events = {};
    const opened = [];
    const api = {
      runtime: {
        id: 't256@256t.org',
        getURL: p => `moz-extension://ext-uuid/${p}`,
        onInstalled: { addListener: () => {} },
        onMessage: { addListener: fn => { events.message = fn; } },
        sendNativeMessage: async (_, msg) => ({ url: `http://127.0.0.1:25600/view/${msg.uri.slice(5)}`, destination: 'extension' }),
      },
      contextMenus: { onClicked: { addListener: () => {} } },
      tabs: { create: async value => { opened.push(value); } },
    };
    await run('firefox/background.js', { browser: api }, handlerOut);
    assert.equal(events.message({ action: 'open', uri: canonical }, { id: 't256@256t.org', tab: { id: 9 }, url: 'https://untrusted.example/' }, () => {}), false);
    const extReply = await new Promise(resolve => {
      assert.equal(events.message({ action: 'open', uri: canonical }, { id: 't256@256t.org', tab: { id: 10 }, url: 'moz-extension://ext-uuid/handler.html#uri=...' }, resolve), true);
    });
    assert.equal(extReply.ok, true);
    assert.equal(extReply.error, undefined);
    assert.equal(opened.at(-1).url, `http://127.0.0.1:25600/view/${canonical.slice(5)}`);
  } finally {
    await rm(defaultOut, { recursive: true, force: true });
    await rm(handlerOut, { recursive: true, force: true });
  }
});

test('dynamic resource watcher rejects bad connections, hides bearer capability and aborts on stop', async () => {
  let aborted = false;
  let observed = false;
  let disconnected = false;
  const listeners = new Map();
  const img = {
    nodeType: 1, tagName: 'IMG', isConnected: true,
    attrs: new Map([['src', 't256:AAAAAAAFaGVsbG8.png']]),
    matches: () => true,
    querySelectorAll: () => [],
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    setAttribute(k, v) { this.attrs.set(k, v); },
    closest: () => null,
  };
  const doc = { nodeType: 9, isConnected: true, querySelectorAll: () => [img] };
  const { t256Page: page } = await run('chromium/page.js', {
    document: doc,
    window: {
      addEventListener: (k, fn) => listeners.set(k, fn),
      removeEventListener: (k, fn) => { if (listeners.get(k) === fn) listeners.delete(k); },
    },
    MutationObserver: class {
      observe() { observed = true; }
      disconnect() { disconnected = true; }
    },
    fetch: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true });
    }),
  });
  for (const invalid of ['https://remote.example/s/key', 'http://127.0.0.1:25600/s/key?x=1', 'http://user:pass@127.0.0.1:25600/s/key']) {
    assert.throws(() => page.watchResources(invalid));
  }
  const secretBase = 'http://127.0.0.1:25600/s/secret-capability-token';
  const summary = page.watchResources(secretBase);
  assert.equal(summary.watching, true);
  assert.equal(observed, true);
  assert.equal(JSON.stringify(summary).includes('secret-capability-token'), false);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(page.stopResources(), true);
  assert.equal(disconnected, true);
  assert.equal(aborted, true);
  assert.equal(img.getAttribute('src'), 't256:AAAAAAAFaGVsbG8.png');
  assert.equal(page.stopResources(), false);
});

test('open shadow roots, accessible frames and failure reporting work without provider grants for links', async () => {
  const makeAnchor = href => {
    const rel = new Set();
    return {
      nodeType: 1, tagName: 'A', isConnected: true, href,
      relList: { add: (...items) => items.forEach(i => rel.add(i)) },
      getAttribute: k => (k === 'href' ? href : null),
    };
  };
  const shadowLink = makeAnchor('t256:AAAAAAAFaGVsbG8.txt');
  const frameLink = makeAnchor('t256:AAAAAAABeA.txt');
  const shadowRoot = { querySelectorAll: sel => (sel === 'a[href]' ? [shadowLink] : []) };
  const sameOriginDoc = { documentElement: {}, querySelectorAll: sel => (sel === 'a[href]' ? [frameLink] : []) };
  const shadowHost = { tagName: 'DIV', shadowRoot };
  const accessibleFrame = { tagName: 'IFRAME', contentDocument: sameOriginDoc };
  const crossOriginFrame = { tagName: 'IFRAME', get contentDocument() { throw new Error('SecurityError'); } };
  const sandboxedFrame = { tagName: 'IFRAME', contentDocument: null };
  const doc = {
    querySelectorAll: sel => {
      if (sel === '*') return [shadowHost, accessibleFrame, crossOriginFrame, sandboxedFrame];
      if (sel === 'a[href]') return [];
      return [];
    },
  };
  let fetches = 0;
  const context = await run('chromium/page.js', {
    document: doc,
    fetch: async () => { fetches++; throw new TypeError('Failed to fetch'); },
  });
  const page = context.t256Page;
  const linkResult = page.adaptLinks('https://viewer.example/resolve.html');
  assert.equal(linkResult.adapted, 2);
  assert.equal(linkResult.inaccessibleFrames, 2);
  assert.match(linkResult.error, /Skipped 2 inaccessible or cross-origin frame/);
  assert.equal(fetches, 0);
  assert.match(shadowLink.href, /^https:\/\/viewer\.example\/resolve\.html#uri=/);
  assert.match(frameLink.href, /^https:\/\/viewer\.example\/resolve\.html#uri=/);
  // Protected browser pages vs ordinary HTTP(S) pages.
  for (const protectedUrl of ['chrome://settings', 'edge://extensions', 'about:blank', 'moz-extension://uuid/popup.html', 'https://chromewebstore.google.com/detail/x', 'https://addons.mozilla.org/en-US/firefox/']) {
    assert.throws(() => tabOrigin(protectedUrl), /Protected browser page/);
  }
  assert.throws(() => tabOrigin('file:///tmp/test.html'), /HTTP\(S\) page/);
  assert.equal(tabOrigin('https://example.org/page'), 'https://example.org');
  // Local-network / CSP TypeError produces an actionable message.
  const imgEl = {
    nodeType: 1, tagName: 'IMG', isConnected: true,
    getAttribute: k => (k === 'src' ? 't256:AAAAAAAFaGVsbG8.png' : null),
    setAttribute: () => {},
    closest: () => null,
  };
  const errDoc = {
    addEventListener: () => {}, removeEventListener: () => {},
    querySelectorAll: sel => (sel === '*' ? [] : [imgEl]),
  };
  context.document = errDoc;
  const netResult = await page.adaptPage('http://127.0.0.1:25600/s/test-token');
  assert.equal(netResult.adapted, 0);
  assert.match(netResult.error, /local-network access is permitted/);
});

test('per-site persistence uses optional_host_permissions only and cleans up revoked origins', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extensions/shared/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*']);
  const store = {
    't256.persistedSites.v1': {
      'https://granted.example': { mode: 'links', viewer: 'https://256t.org/resolve.html' },
      'https://revoked.example': { mode: 'links', viewer: 'https://256t.org/resolve.html' },
    },
  };
  const grantedOrigins = new Set(['https://granted.example/*']);
  const calls = [];
  let updatedListener;
  const api = {
    runtime: { id: 'ext', onInstalled: { addListener: () => {} }, onMessage: { addListener: () => {} } },
    contextMenus: { onClicked: { addListener: () => {} } },
    tabs: { onUpdated: { addListener: fn => { updatedListener = fn; } }, create: async () => {} },
    storage: {
      local: {
        get: async key => ({ [key]: store[key] }),
        set: async obj => Object.assign(store, obj),
      },
    },
    permissions: {
      contains: async ({ origins }) => origins.every(o => grantedOrigins.has(o)),
    },
    scripting: {
      executeScript: async spec => { calls.push(spec); return []; },
    },
  };
  await run('chromium/background.js', { chrome: api });
  // Granted origin triggers link watching automatically.
  updatedListener(1, { status: 'complete' }, { url: 'https://granted.example/doc' });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls.length, 2);
  assert.deepEqual([...calls[0].files], ['page.js']);
  assert.deepEqual(plain(calls[1].args), ['watchLinks', ['https://256t.org/resolve.html']]);
  // Unpersisted origin does nothing.
  updatedListener(2, { status: 'complete' }, { url: 'https://other.example/doc' });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls.length, 2);
  // Revoked origin does not inject and cleans up its stale entry.
  updatedListener(3, { status: 'complete' }, { url: 'https://revoked.example/doc' });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls.length, 2);
  assert.equal(store['t256.persistedSites.v1']['https://revoked.example'], undefined);
  assert.ok(store['t256.persistedSites.v1']['https://granted.example']);
});

test('hydrateScripts verifies bytes before use, resolves importmaps before modules and runs scripts in order', async () => {
  const firstCode = 'window.order.push(1);' + ' '.repeat(80);
  const firstCid = await computeCid(firstCode);
  const depCid = await computeCid('export const n = 7;');
  const modCid = await computeCid('import { n } from "dep";');
  const order = [];
  const blobs = [];
  const revoked = [];
  const mapEl = { dataset: {}, nonce: 'n1', textContent: JSON.stringify({ imports: { dep: `t256:${depCid}.mjs` } }) };
  const classicEl = { dataset: { t256Src: `t256:${firstCid}.js` }, nonce: 'n2' };
  const badEl = { dataset: { t256Src: `t256:${await computeCid('tampered'.repeat(20))}.js` } };
  const modEl = { dataset: { t256Src: `t256:${modCid}.mjs`, t256Module: 'true' }, nonce: 'n3' };
  const doc = {
    addEventListener: () => {}, removeEventListener: () => {},
    querySelectorAll: sel => {
      if (sel === 'script[type="application/t256-importmap"]') return [mapEl];
      if (sel === 'script[type="application/t256"][data-t256-src]') return [classicEl, badEl, modEl];
      return [];
    },
    createElement: () => {
      const ls = new Map();
      return {
        addEventListener: (k, fn) => ls.set(k, fn),
        removeEventListener: (k, fn) => { if (ls.get(k) === fn) ls.delete(k); },
        _fireLoad: () => ls.get('load')?.(),
      };
    },
    head: {
      append: el => {
        order.push({ type: el.type || 'classic', nonce: el.nonce, src: el.src, text: el.textContent });
        if (el.type !== 'importmap') el._fireLoad();
      },
    },
  };
  const { t256Page: page } = await run('chromium/page.js', {
    URL: Object.assign(function (...a) { return new URL(...a); }, {
      createObjectURL: b => { const u = `blob:test/${blobs.length}`; blobs.push(b); return u; },
      revokeObjectURL: u => revoked.push(u),
    }),
    document: doc,
    fetch: async url => {
      if (url.includes('/resolve?')) {
        const u = new URL(url).searchParams.get('uri');
        const p = parseUri(u);
        return Response.json({ uri: p.uri, length: p.length, type: 'text/javascript' });
      }
      if (url.includes(firstCid)) return new Response(firstCode);
      return new Response('WRONG BYTES'.padEnd(160, 'x'));
    },
  });
  const res = await page.hydrateScripts('http://127.0.0.1:25600/s/test-token');
  assert.equal(res.importMaps, 1);
  assert.equal(res.executed, 2);
  assert.match(res.error, /does not match its CID/);
  assert.deepEqual(order.map(item => item.type), ['importmap', 'classic', 'module']);
  assert.deepEqual(order.map(item => item.nonce), ['n1', 'n2', 'n3']);
  assert.equal(blobs.length, 1);
  assert.deepEqual(revoked, ['blob:test/0']);
});

test('Safari extension omits omnibox always and keeps nativeMessaging opt-in for containing-app builds', async () => {
  const defaultOut = await mkdtemp(path.join(tmpdir(), 't256-safari-default-'));
  const nativeOut = await mkdtemp(path.join(tmpdir(), 't256-safari-native-'));
  try {
    build(defaultOut);
    const defaultManifest = JSON.parse(await readFile(path.join(defaultOut, 'safari/manifest.json'), 'utf8'));
    assert.equal(defaultManifest.omnibox, undefined);
    assert.equal(defaultManifest.permissions.includes('nativeMessaging'), false);
    build(nativeOut, '--safari-native-app');
    const nativeManifest = JSON.parse(await readFile(path.join(nativeOut, 'safari/manifest.json'), 'utf8'));
    assert.equal(nativeManifest.omnibox, undefined);
    assert.equal(nativeManifest.permissions.includes('nativeMessaging'), true);
    const swift = await readFile(new URL('../extensions/safari/SafariWebExtensionHandler.swift', import.meta.url), 'utf8');
    assert.match(swift, /class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling/);
    assert.match(swift, /components\.host == "127\.0\.0\.1"/);
    assert.match(swift, /expired_connection/);
  } finally {
    await rm(defaultOut, { recursive: true, force: true });
    await rm(nativeOut, { recursive: true, force: true });
  }
});
