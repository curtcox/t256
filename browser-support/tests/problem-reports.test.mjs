import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import config from '../web/problem-reports-config.mjs';
import { createProblemReports, failureCodes, parseProblemReports, safeCode, safeError, safeMessage } from '../web/problem-reports.mjs';
import { reportsRelay } from './reports-relay.mjs';

const x = 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y = 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0';
const valid = { topic: '@example/t256-reports', key: { kty: 'EC', crv: 'P-256', x, y }, days: 14 };

test('no topic is committed, so a fork reports to nobody', async () => {
  assert.equal(config, null);
  const reports = createProblemReports({ page: 'resolver' });
  assert.equal(reports.enabled, false);
  reports.start(null);
  await assert.rejects(reports.send(reports.build()), /nowhere to send/);
});

test('a setting is used only when every part of it is right', () => {
  assert.deepEqual(parseProblemReports(valid), valid);
  for (const wrong of [null, undefined, '', JSON.stringify(valid), [], {}, { ...valid, extra: 1 }, { topic: valid.topic, key: valid.key },
    { ...valid, topic: 't256-reports' }, { ...valid, topic: '@Example/x' }, { ...valid, topic: '@example/a b' }, { ...valid, days: 0 }, { ...valid, days: 91 },
    { ...valid, days: '14' }, { ...valid, days: 1.5 }, { ...valid, key: { ...valid.key, d: x } }, { ...valid, key: { ...valid.key, crv: 'P-384' } },
    { ...valid, key: { ...valid.key, x: x.slice(1) } }, { ...valid, key: { ...valid.key, y: `${y.slice(0, -1)}1` } }, { ...valid, key: null }]) {
    assert.equal(parseProblemReports(wrong), null, JSON.stringify(wrong));
  }
});

test('error text is kept only when it is a known wording', () => {
  assert.equal(safeMessage('Content does not match its CID'), 'Content does not match its CID');
  assert.equal(safeMessage('No selected provider returned matching content\nmy-files: Provider retrieval timed out\nhttps://private.example/x: HTTP 404'),
    'No selected provider returned matching content\nProvider retrieval timed out\nHTTP 404');
  assert.doesNotMatch(safeMessage('No provider returned matching content. Check availability and CORS. secret words'), /secret/);
  for (const text of ['Unexpected token s, "secret words" is not valid JSON', 'Invalid path /home/person/secret', 'Provider secret: gone', undefined]) {
    assert.match(safeMessage(text), /^\(text left out/);
  }
  const error = new Error('secret words\n    at secretFunction (https://private.example/resolver.mjs:1:2)');
  error.stack = `Error: ${error.message}\n    at submit (https://256t.org/browser-support/web/resolver.mjs?v=1:20:3)\n    at visited (https://private.example/page.js:4:5)`;
  assert.deepEqual(safeError(error), { name: 'Error', message: safeMessage(undefined), stack: 'at submit (resolver.mjs:20:3)' });
  assert.equal(safeCode('http_404'), 'http_404');
  assert.equal(safeCode('my-files'), null);
  assert.equal(failureCodes([{ provider: 'my-files', code: 'timeout' }, { provider: 'https://private.example', reason: 'HTTP 500' }, { provider: 'x', reason: 'secret' }]), 'timeout, HTTP 500, other');
});

test('a report opened by its owner holds nothing that was read, typed or visited', async () => {
  const relay = await reportsRelay();
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push(url);
    const answer = await relay.receive(init.body);
    return Response.json(answer.body, { status: answer.status });
  };
  try {
    const planted = ['private', 'private-provider', '/s/abcDEF123456abcDEF123456abcDEF12'];
    const reports = createProblemReports({ page: 'resolver', setting: relay.setting, secrets: () => planted, storage: null });
    reports.step('resolve', { through: 'web' });
    const error = Object.assign(new Error('Could not read hello from private-provider at https://private.example/dir'),
      { code: 'provider_error', failures: [{ provider: 'private-provider', code: 'http_403', reason: 'https://private.example/dir' }] });
    reports.failed(error, { offer: false });
    reports.failed(new DOMException('Retrieval cancelled', 'AbortError'));
    reports.request({ method: 'GET', path: '/api/index?id=private-provider', status: 400, code: 'private-provider' });
    const cid = `AAAAAAAF${'aGVsbG8'}`;
    const built = reports.build(`It broke on t256:${cid}.txt, web+tcontent:${cid} and ${cid} at https://private.example/dir with private-provider${planted[1]}. Please help.`);
    assert.deepEqual(sent, []);
    await reports.send(built);
    assert.deepEqual(sent, ['https://subetha.us/v1/reports']);
    assert.equal(relay.reports[0], built.text);
    for (const secret of [cid, 'aGVsbG8', 'hello', 'private', 'abcDEF', 'https://']) assert.ok(!relay.reports[0].includes(secret), secret);
    const report = JSON.parse(relay.reports[0]);
    assert.equal(report.page, '/resolver');
    assert.match(report.note, /Please help/);
    assert.equal(report.errors.length, 1);
    assert.deepEqual(report.steps.map(step => [step.what, step.detail]), [['resolve', { through: 'web' }], ['failed', { code: 'provider_error', providers: 'http_403' }]]);
    assert.equal(report.requests[0].path, '/api/index');
    assert.equal(report.requests[0].code, undefined);
  } finally { globalThis.fetch = real; }
});

test('the extension asks for no permission to report', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extensions/shared/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'contextMenus', 'nativeMessaging']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_security_policy, undefined);
});
