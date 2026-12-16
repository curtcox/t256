import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { computeCid } from '../../implementations/ecmascript/uri.mjs';
import { browserScheme, handlerTemplate, parseBrowserUri, parseHandlerFragment } from '../web/protocol-handler.mjs';
import { loadConnection, saveConnection, forgetConnection } from '../web/connection-preference.mjs';
import { validatePwaManifest } from '../web/pwa.mjs';

test('remembering helper access is explicit, validated and independent of URI transport', () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
  assert.equal(loadConnection(storage), null);
  const base = 'http://127.0.0.1:25600/s/private-capability';
  assert.equal(saveConnection(storage, base), base);
  assert.equal(loadConnection(storage), base);
  for (const invalid of ['http://user:secret@127.0.0.1:25600/s/key', 'https://remote.example/s/key', base + '?credential=secret', base + '#secret', base + '/view/URI']) {
    assert.throws(() => saveConnection(storage, invalid));
    assert.equal(loadConnection(storage), base);
  }
  forgetConnection(storage); assert.equal(loadConnection(storage), null);
  assert.throws(() => saveConnection({ setItem() { throw new Error('Blocked storage'); } }, base), /Blocked storage/);
});

test('browser alias preserves canonical identity and handler transport decodes exactly once', async () => {
  const cid = await computeCid('mixed case payload'.repeat(10));
  const canonical = `t256:${cid}.tar.gz`;
  const alias = `WEB+TCONTENT:${cid}.TAR.GZ`;
  assert.equal(browserScheme, 'web+tcontent');
  assert.equal(parseBrowserUri(alias).uri, canonical);
  assert.equal(parseBrowserUri(canonical).uri, canonical);
  assert.equal(parseHandlerFragment('#uri=' + encodeURIComponent(alias)).uri, canonical);
  assert.equal(parseHandlerFragment(''), null);
  for (const uri of ['web+t256:AAAAAAAFaGVsbG8', 'web+other:AAAAAAAFaGVsbG8', 'web+tcontent://AAAAAAAFaGVsbG8', 'web+tcontent:AAAAAAABeB', alias + '?q=1', alias + '#private', alias.replace(cid, '%41' + cid.slice(1))]) {
    assert.throws(() => parseBrowserUri(uri));
  }
  for (const fragment of ['#uri=' + encodeURIComponent(encodeURIComponent(alias)), '#uri=' + encodeURIComponent(alias) + '&uri=' + encodeURIComponent(canonical), '#other=value']) {
    assert.throws(() => parseHandlerFragment(fragment));
  }
});

test('registration templates retain the hosting path without credentials, queries or capabilities', () => {
  assert.equal(handlerTemplate('https://example.org/project/resolve.html?secret=credential#connection=capability'), 'https://example.org/project/resolve.html#uri=%s');
  assert.equal(handlerTemplate('http://127.0.0.1:25600/resolve.html#uri=old'), 'http://127.0.0.1:25600/resolve.html#uri=%s');
  assert.equal(handlerTemplate('http://[::1]/resolve.html'), 'http://[::1]/resolve.html#uri=%s');
  for (const url of ['http://example.org/resolve.html', 'http://localhost.evil/resolve.html', 'https://user:credential@example.org/resolve.html', 'file:///resolve.html']) {
    assert.throws(() => handlerTemplate(url));
  }
});

test('built extension keyword accepts CIDs/full URIs and rejects invalid input before native launch', async () => {
  const destination = await mkdtemp(path.join(tmpdir(), 't256-extension-unit-'));
  try {
    execFileSync(process.env.T256_PYTHON ?? 'python3', [fileURLToPath(new URL('../build_extensions.py', import.meta.url)), '--output', destination]);
    const background = await readFile(new URL('../extensions/shared/background.js', import.meta.url), 'utf8');
    const uriScript = await readFile(path.join(destination, 'chromium/uri.js'), 'utf8');
    const navigation = await readFile(path.join(destination, 'chromium/navigation.js'), 'utf8');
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
      const context = vm.createContext({ console, URL, atob, btoa, Uint8Array, [browser === 'firefox' ? 'browser' : 'chrome']: api });
      if (browser === 'chromium') context.importScripts = name => {
        assert.equal(name, 'uri.js'); vm.runInContext(uriScript, context);
      };
      else {
        const manifest = JSON.parse(await readFile(path.join(destination, 'firefox/manifest.json'), 'utf8'));
        assert.deepEqual(manifest.background.scripts, ['uri.js', 'background.js']);
        vm.runInContext(uriScript, context);
      }
      vm.runInContext(background, context);
      vm.runInContext(navigation, context);
      assert.equal(context.t256ViewerUrl('https://viewer.example/project/resolve.html', `T256:${cid}.TXT`), `https://viewer.example/project/resolve.html#uri=${encodeURIComponent(`t256:${cid}.txt`)}`);
      for (const viewer of ['javascript:alert(1)', 'http://remote.example/resolve.html', 'https://user:secret@viewer.example/', 'https://viewer.example/?capability=secret', 'https://viewer.example/#secret']) {
        assert.throws(() => context.t256ViewerUrl(viewer, 't256:AAAAAAAFaGVsbG8'));
      }
      assert.throws(() => context.t256ViewerUrl('https://viewer.example/', 't256:AAAAAAABeB'));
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
  } finally { await rm(destination, { recursive: true, force: true }); }
});

test('optional Firefox manifest protocol_handlers stays separate from Chromium/Safari and off by default', async () => {
  const defaultOut = await mkdtemp(path.join(tmpdir(), 't256-ext-default-'));
  const handlerOut = await mkdtemp(path.join(tmpdir(), 't256-ext-ff-handler-'));
  const script = fileURLToPath(new URL('../build_extensions.py', import.meta.url));
  try {
    execFileSync(process.env.T256_PYTHON ?? 'python3', [script, '--output', defaultOut]);
    for (const browser of ['chromium', 'firefox', 'safari']) {
      const manifest = JSON.parse(await readFile(path.join(defaultOut, browser, 'manifest.json'), 'utf8'));
      assert.equal(manifest.protocol_handlers, undefined, `${browser} should not register protocol_handlers by default`);
      await assert.rejects(access(path.join(defaultOut, browser, 'handler.html')));
    }
    execFileSync(process.env.T256_PYTHON ?? 'python3', [script, '--output', handlerOut, '--firefox-protocol-handler']);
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
    const uriScript = await readFile(path.join(handlerOut, 'firefox/uri.js'), 'utf8');
    const handlerScript = await readFile(path.join(handlerOut, 'firefox/handler.js'), 'utf8');
    const context = vm.createContext({ URL, URLSearchParams, atob, btoa, Uint8Array });
    vm.runInContext(uriScript, context);
    vm.runInContext(handlerScript, context);
    const cid = await computeCid('firefox handler payload'.repeat(10));
    const canonical = `t256:${cid}.tar.gz`;
    const alias = `WEB+TCONTENT:${cid}.TAR.GZ`;
    assert.equal(context.t256ParseExtensionHandlerFragment('#uri=' + encodeURIComponent(alias)).uri, canonical);
    assert.equal(context.t256ParseExtensionHandlerFragment(''), null);
    for (const bad of [
      '#uri=' + encodeURIComponent(`web+t256:${cid}`),
      '#uri=' + encodeURIComponent(encodeURIComponent(alias)),
      '#uri=' + encodeURIComponent(alias) + '&uri=' + encodeURIComponent(canonical),
      '#other=value',
    ]) {
      assert.throws(() => context.t256ParseExtensionHandlerFragment(bad));
    }
    // Verify background.js accepts extension-owned handler.html tabs but rejects web page tabs.
    const background = await readFile(path.join(handlerOut, 'firefox/background.js'), 'utf8');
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
    const bgCtx = vm.createContext({ console, URL, atob, btoa, Uint8Array, browser: api });
    vm.runInContext(uriScript, bgCtx);
    vm.runInContext(background, bgCtx);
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

test('optional Chromium PWA manifest scopes web+tcontent handler and rejects invalid templates', async () => {
  const manifest = JSON.parse(await readFile(new URL('../../resolve.webmanifest', import.meta.url), 'utf8'));
  const html = await readFile(new URL('../../resolve.html', import.meta.url), 'utf8');
  assert.match(html, /<link\s+rel="manifest"\s+href="\.\/resolve\.webmanifest">/);
  // Works on both origin roots and project subpaths without hard-coded domains.
  const rootResult = validatePwaManifest(manifest, 'https://example.org/resolve.html');
  assert.equal(rootResult.scope, 'https://example.org/');
  assert.deepEqual(rootResult.handlers, [{ protocol: 'web+tcontent', url: 'https://example.org/resolve.html#uri=%s' }]);
  const subpathResult = validatePwaManifest(manifest, 'https://example.org/project/resolve.html');
  assert.equal(subpathResult.scope, 'https://example.org/project/');
  assert.deepEqual(subpathResult.handlers, [{ protocol: 'web+tcontent', url: 'https://example.org/project/resolve.html#uri=%s' }]);
  // Verify referenced PNG icons exist and have valid PNG signatures and expected dimensions.
  for (const icon of manifest.icons) {
    const bytes = await readFile(new URL('../../' + icon.src.replace(/^\.\//, ''), import.meta.url));
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    assert.equal(`${width}x${height}`, icon.sizes);
  }
  // Reject non-alias schemes, query-param handlers, cross-origin/out-of-scope URLs and missing icons.
  for (const bad of [
    { ...manifest, protocol_handlers: [{ protocol: 'web+t256', url: './resolve.html#uri=%s' }] },
    { ...manifest, protocol_handlers: [{ protocol: 'web+tcontent', url: './resolve.html?uri=%s' }] },
    { ...manifest, protocol_handlers: [{ protocol: 'web+tcontent', url: 'https://other.example/resolve.html#uri=%s' }] },
    { ...manifest, scope: './app/', protocol_handlers: [{ protocol: 'web+tcontent', url: './resolve.html#uri=%s' }] },
    { ...manifest, icons: [] },
  ]) {
    assert.throws(() => validatePwaManifest(bad, 'https://example.org/project/resolve.html'));
  }
});

test('dynamic resource watcher rejects bad connections, hides bearer capability and aborts on stop', async () => {
  const contentScript = await readFile(new URL('../extensions/shared/content.js', import.meta.url), 'utf8');
  const watchScript = await readFile(new URL('../extensions/shared/watch-resources.js', import.meta.url), 'utf8');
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
  const context = vm.createContext({
    URL, AbortController, AbortSignal, DOMException, setTimeout, clearTimeout,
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
  vm.runInContext(contentScript, context);
  vm.runInContext(watchScript, context);
  for (const invalid of ['https://remote.example/s/key', 'http://127.0.0.1:25600/s/key?x=1', 'http://user:pass@127.0.0.1:25600/s/key']) {
    assert.throws(() => context.t256WatchResources(invalid));
  }
  const secretBase = 'http://127.0.0.1:25600/s/secret-capability-token';
  const summary = context.t256WatchResources(secretBase);
  assert.equal(summary.watching, true);
  assert.equal(observed, true);
  assert.equal(JSON.stringify(summary).includes('secret-capability-token'), false);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(context.t256StopResources(), true);
  assert.equal(disconnected, true);
  assert.equal(aborted, true);
  assert.equal(img.getAttribute('src'), 't256:AAAAAAAFaGVsbG8.png');
  assert.equal(context.t256StopResources(), false);
});

test('open shadow roots, accessible frames and failure reporting work without provider grants for links', async () => {
  const destination = await mkdtemp(path.join(tmpdir(), 't256-ext-frames-'));
  try {
    execFileSync(process.env.T256_PYTHON ?? 'python3', [fileURLToPath(new URL('../build_extensions.py', import.meta.url)), '--output', destination]);
    const uriScript = await readFile(path.join(destination, 'chromium/uri.js'), 'utf8');
    const navScript = await readFile(path.join(destination, 'chromium/navigation.js'), 'utf8');
    const contentScript = await readFile(path.join(destination, 'chromium/content.js'), 'utf8');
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
    const context = vm.createContext({
      URL, AbortSignal, atob, btoa, Uint8Array,
      document: doc,
      fetch: async () => { fetches++; throw new TypeError('Failed to fetch'); },
    });
    vm.runInContext(uriScript, context);
    vm.runInContext(navScript, context);
    vm.runInContext(contentScript, context);
    const linkResult = context.t256AdaptLinks('https://viewer.example/resolve.html');
    assert.equal(linkResult.adapted, 2);
    assert.equal(linkResult.inaccessibleFrames, 2);
    assert.match(linkResult.error, /Skipped 2 inaccessible or cross-origin frame/);
    assert.equal(fetches, 0);
    assert.match(shadowLink.href, /^https:\/\/viewer\.example\/resolve\.html#uri=/);
    assert.match(frameLink.href, /^https:\/\/viewer\.example\/resolve\.html#uri=/);
    // Protected browser pages vs ordinary HTTP(S) pages.
    for (const protectedUrl of ['chrome://settings', 'edge://extensions', 'about:blank', 'moz-extension://uuid/popup.html', 'https://chromewebstore.google.com/detail/x', 'https://addons.mozilla.org/en-US/firefox/']) {
      assert.throws(() => context.t256ValidateTabUrl(protectedUrl), /Protected browser page/);
    }
    assert.throws(() => context.t256ValidateTabUrl('file:///tmp/test.html'), /HTTP\(S\) page/);
    assert.equal(context.t256ValidateTabUrl('https://example.org/page'), 'https://example.org');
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
    const netResult = await context.t256AdaptPage('http://127.0.0.1:25600/s/test-token');
    assert.equal(netResult.adapted, 0);
    assert.match(netResult.error, /local-network access is permitted/);
  } finally { await rm(destination, { recursive: true, force: true }); }
});

test('per-site persistence uses optional_host_permissions only and cleans up revoked origins', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extensions/shared/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*']);
  const background = await readFile(new URL('../extensions/shared/background.js', import.meta.url), 'utf8');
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
  const ctx = vm.createContext({ console, URL, chrome: api });
  vm.runInContext(background, ctx);
  // Granted origin triggers watch-links injection automatically.
  updatedListener(1, { status: 'complete' }, { url: 'https://granted.example/doc' });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls.length, 2);
  assert.deepEqual([...calls[0].files], ['uri.js', 'navigation.js', 'content.js', 'watch-links.js']);
  assert.deepEqual([...calls[1].args], ['https://256t.org/resolve.html']);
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

test('t256HydrateScripts verifies bytes before use, resolves importmaps before modules and runs scripts in order', async () => {
  const destination = await mkdtemp(path.join(tmpdir(), 't256-ext-scripts-'));
  try {
    execFileSync(process.env.T256_PYTHON ?? 'python3', [fileURLToPath(new URL('../build_extensions.py', import.meta.url)), '--output', destination]);
    const uriScript = await readFile(path.join(destination, 'chromium/uri.js'), 'utf8');
    const contentScript = await readFile(path.join(destination, 'chromium/content.js'), 'utf8');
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
    const context = vm.createContext({
      URL: Object.assign(function (...a) { return new URL(...a); }, {
        createObjectURL: b => { const u = `blob:test/${blobs.length}`; blobs.push(b); return u; },
        revokeObjectURL: u => revoked.push(u),
      }),
      Blob, Response, AbortSignal, atob, btoa, Uint8Array, TextEncoder, crypto: globalThis.crypto,
      document: doc,
      fetch: async url => {
        if (url.includes('/resolve?')) {
          const u = new URL(url).searchParams.get('uri');
          const p = context.t256URI.parseUri(u);
          return Response.json({ uri: p.uri, length: p.length, type: 'text/javascript' });
        }
        if (url.includes(firstCid)) return new Response(firstCode);
        return new Response('WRONG BYTES'.padEnd(160, 'x'));
      },
    });
    vm.runInContext(uriScript, context);
    vm.runInContext(contentScript, context);
    const res = await context.t256HydrateScripts('http://127.0.0.1:25600/s/test-token');
    assert.equal(res.importMaps, 1);
    assert.equal(res.executed, 2);
    assert.match(res.error, /does not match its CID/);
    assert.deepEqual(order.map(item => item.type), ['importmap', 'classic', 'module']);
    assert.deepEqual(order.map(item => item.nonce), ['n1', 'n2', 'n3']);
    assert.equal(blobs.length, 1);
    assert.deepEqual(revoked, ['blob:test/0']);
  } finally { await rm(destination, { recursive: true, force: true }); }
});

test('Safari extension omits omnibox always and keeps nativeMessaging opt-in for containing-app builds', async () => {
  const defaultOut = await mkdtemp(path.join(tmpdir(), 't256-safari-default-'));
  const nativeOut = await mkdtemp(path.join(tmpdir(), 't256-safari-native-'));
  const script = fileURLToPath(new URL('../build_extensions.py', import.meta.url));
  try {
    execFileSync(process.env.T256_PYTHON ?? 'python3', [script, '--output', defaultOut]);
    const defaultManifest = JSON.parse(await readFile(path.join(defaultOut, 'safari/manifest.json'), 'utf8'));
    assert.equal(defaultManifest.omnibox, undefined);
    assert.equal(defaultManifest.permissions.includes('nativeMessaging'), false);
    execFileSync(process.env.T256_PYTHON ?? 'python3', [script, '--output', nativeOut, '--safari-native-app']);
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
