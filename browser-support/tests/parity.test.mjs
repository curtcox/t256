// The helper (Python) and the pages and extensions (JavaScript) implement the same rules twice.
// Every input here goes through both, so a change made on one side only fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeCid, mediaType, parseUri } from '../../implementations/ecmascript/uri.mjs';
import { languages, negotiate } from '../web/i18n.mjs';
import { T256Client } from '../web/loader.mjs';
import { spec } from '../web/spec.mjs';
import { T256WebClient } from '../web/web-client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const python = input => JSON.parse(execFileSync(process.env.T256_PYTHON ?? 'python3', ['tests/parity_probe.py'],
  { cwd: root, env: { ...process.env, PYTHONPATH: root, PYTHONIOENCODING: 'utf-8' }, input: JSON.stringify(input), encoding: 'utf8' }));

function parsed(value) {
  try {
    const uri = parseUri(value);
    return { uri: uri.uri, cid: uri.cid, suffix: uri.suffix, length: uri.length, inline: uri.inline && [...uri.inline], type: mediaType(uri) };
  } catch { return null; }
}

test('Python and JavaScript accept, normalize and reject the same URIs', async () => {
  const inline = 'AAAAAAAFaGVsbG8';
  const long = await computeCid('parity'.repeat(100));
  const edge = await computeCid('x'.repeat(64));
  const beyond = await computeCid('x'.repeat(65));
  const accepted = [
    `t256:${inline}`, `T256:${inline}`, `t256:${inline}.TXT`, `t256:${long}`, `t256:${long}.tar.GZ`, `t256:${edge}.png`, `t256:${beyond}`,
    't256:AAAAAAAA', `t256:${inline}.unknown`, `t256:${inline}.html.7z`,
  ];
  const rejected = [
    '', 't256:', 't256', inline, `t256://${inline}`, ` t256:${inline}`, `t256:${inline} `, `t256:${inline}\n`, `t256:${inline}.`, `t256:${inline}..txt`,
    `t256:${inline}.t_t`, `t256:${inline}.t-t`, `t256:${inline}?q=1`, `t256:${inline}#part`, `t256:${inline}/x`, `t256:%41${inline.slice(1)}`, `t256:${inline}=`,
    `web+tcontent:${inline}`, `web+t256:${inline}`, 't256:AAAAAAA', 't256:AAAAAAABeB', 't256:AAAAAAAFaGVsbG', 't256:AAAAAAAFaGVsbG8h', 't256:AAAAAAAAA',
    `t256:${long.slice(0, -1)}`, `t256:${long}A`, `t256:${long}AA`, `t256:${long.slice(0, 8)}`, `t256:AAAAAAA_${beyond.slice(8)}`,
    `t256:${inline}.tſt`, `t256:${inline}.é`, `ｔ256:${inline}`, `t256:${inline}+`, 5, null, true, [`t256:${inline}`], {},
  ];
  const uris = [...accepted, ...rejected];
  const expected = uris.map(parsed);
  assert.ok(expected.slice(0, accepted.length).every(Boolean), 'every accepted example parses');
  assert.ok(expected.slice(accepted.length).every(value => value === null), 'every rejected example is refused');
  assert.deepEqual(python({ uris, preferences: [] }).uris, expected);
});

test('Python and JavaScript use the same media types', () => {
  const { mime } = python({ uris: [], preferences: [] });
  const cid = 'AAAAAAAFaGVsbG8';
  for (const [suffix, type] of Object.entries(mime)) assert.equal(mediaType(`t256:${cid}.${suffix}`), type, suffix);
  // The JavaScript table is private, so read it: a suffix known only there must also fail.
  const known = [.../\b([a-z0-9]+): '[a-z]+\/[a-z0-9.+-]+'/g[Symbol.matchAll](mediaType.toString())].map(match => match[1]);
  assert.ok(known.length > 20);
  assert.deepEqual(known.sort(), Object.keys(mime).sort());
});

test('Python and JavaScript choose the same language', () => {
  const preferences = [
    [], ['en'], ['zh'], ['zh-CN'], ['zh-SG'], ['zh-Hans'], ['zh-Hans-HK'], ['zh-TW'], ['zh-Hant'], ['zh-HK', 'pt'], ['pt'], ['pt-BR'], ['PT-pt'], ['ptx'],
    ['en-GB', 'zh-CN'], ['eng'], ['fr', 'pt-BR'], ['fr', 'de'], ['*'], ['fr', 'zh-tw', 'zh-cn', 'en'],
  ];
  const result = python({ uris: [], preferences });
  assert.deepEqual(result.languages, preferences.map(tags => negotiate(tags)));
  assert.deepEqual(result.translated, languages);
});

test('Python and JavaScript start from the same limits and provider', () => {
  const { config, port, spec: shared } = python({ uris: [], preferences: [] });
  assert.deepEqual(spec, shared);
  const page = new T256Client(`http://127.0.0.1:${port}/s/key`), web = new T256WebClient();
  assert.equal(page.maxBytes, config.max_bytes); assert.equal(web.maxBytes, config.max_bytes);
  assert.equal(page.timeout, web.timeout);
  assert.deepEqual(web.providers, config.providers.map(provider => provider.url));
  assert.equal(port, spec.port);
});
