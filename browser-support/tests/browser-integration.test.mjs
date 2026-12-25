import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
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

