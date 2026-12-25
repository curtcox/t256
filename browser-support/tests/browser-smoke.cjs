const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { computeCid } = require('../../implementations/ecmascript/cid.js');
const spec = require('../t256_helper/spec.json');

module.exports = async function browserSmoke(page, runtime, fixture) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(runtime.settings_url);
  await page.getByRole('status').filter({ hasText: 'Ready' }).waitFor();
  assert.equal(await page.locator('#providers tr').count(), 1);
  await page.getByLabel('Import index for fixtures').setInputFiles({
    name: 'index.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ [fixture.image.slice(5, -4)]: fixture.image.slice(5, -4) })),
  });
  await page.getByRole('status').filter({ hasText: 'Imported 1' }).waitFor();
  // Each engine shares the helper, so reset copies left by the preceding engine.
  await page.getByRole('button', { name: 'Clear cached content' }).click();
  await page.getByRole('status').filter({ hasText: 'Removed' }).waitFor();
  await page.evaluate(async ({ runtime, fixture }) => {
    const response = await fetch(`${runtime.origin}/s/${runtime.view}/raw/${fixture.image.slice(5)}`, { headers: { Range: 'bytes=2-5' } });
    if (response.status !== 206 || (await response.arrayBuffer()).byteLength !== 4) throw new Error('Browser range request failed');
  }, { runtime, fixture });
  await page.getByRole('button', { name: 'Refresh cache usage' }).click();
  await page.locator('#cache-status').filter({ hasText: '1 cached objects' }).waitFor();
  await page.getByRole('button', { name: 'Clear cached content' }).click();
  await page.locator('#cache-status').filter({ hasText: '0 cached objects' }).waitFor();
  await page.locator('#add-provider [name="id"]').fill('fixtures');
  await page.locator('#add-provider [name="location"]').fill('unused');
  await page.getByRole('button', { name: 'Add provider' }).click();
  await page.getByRole('status').filter({ hasText: 'Provider IDs must be unique' }).waitFor();
  await page.getByRole('button', { name: 'Disable', exact: true }).click();
  await page.getByRole('button', { name: 'Enable', exact: true }).waitFor();
  assert.equal(await page.locator('#providers tr').count(), 1);
  const originalLocation = await page.locator('#providers tr td').nth(1).textContent();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.locator('#add-provider [name="id"]').evaluate(element => element.readOnly), true);
  assert.equal(await page.locator('#add-provider [name="type"]').isDisabled(), true);
  await page.locator('#add-provider [name="location"]').fill('discard-this-draft');
  await page.getByRole('button', { name: 'Cancel edit' }).click();
  assert.equal(await page.locator('#providers tr td').nth(1).textContent(), originalLocation);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#add-provider [name="timeout"]').fill('2.5');
  await page.getByRole('button', { name: 'Save provider' }).click();
  await page.getByRole('status').filter({ hasText: 'Ready' }).waitFor();
  assert.equal(await page.locator('#providers tr').count(), 1);
  assert.match(await page.locator('#providers').textContent(), /disabled/);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.locator('#add-provider [name="timeout"]').inputValue(), '2.5');
  await page.getByRole('button', { name: 'Cancel edit' }).click();
  // The form is built from spec.json: every type, and its default options.
  const types = page.locator('#add-provider [name="type"]');
  assert.deepEqual(await types.locator('option').evaluateAll(options => options.map(option => option.value)), Object.keys(spec.provider_types));
  await page.locator('#add-provider [name="id"]').fill('repository');
  await types.selectOption('github');
  await page.locator('#add-provider [name="location"]').fill('owner/repo');
  await page.getByRole('button', { name: 'Add provider' }).click();
  const row = page.locator('#providers tr').filter({ hasText: 'repository · github' }); await row.waitFor();
  assert.match(await row.textContent(), /owner\/repo/);
  assert.equal(await row.getByRole('button', { name: 'Index files' }).count(), 0);
  const saved = (await (await fetch(runtime.origin + '/api/config', { headers: { Authorization: `Bearer ${runtime.admin}` } })).json()).providers.at(-1);
  const { timeout, ref, directory, api_url } = spec.provider_defaults;
  assert.deepEqual(saved, { id: 'repository', type: 'github', enabled: true, repo: 'owner/repo', timeout, ref, directory, use_gh: false, api_url });
  await row.getByRole('button', { name: 'Remove' }).click(); await row.waitFor({ state: 'detached' });
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export index' }).click();
  const download = await downloadReady;
  assert.equal(download.suggestedFilename(), 'fixtures-cids.json');
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), { [fixture.image.slice(5, -4)]: fixture.image.slice(5, -4) });
  await page.getByRole('button', { name: 'Enable', exact: true }).click();
  await page.getByRole('button', { name: 'Disable', exact: true }).waitFor();
  await page.locator('#open-content [name="uri"]').fill(fixture.image);
  await page.getByRole('button', { name: 'Check providers' }).click();
  await page.locator('#check-result').filter({ hasText: 'Verified' }).waitFor();
  assert.equal(await page.locator('#provider-diagnostics li').count(), 0);
  await page.locator('#open-content [name="uri"]').fill(fixture.missing);
  await page.getByRole('button', { name: 'Check providers' }).click();
  await page.locator('#provider-diagnostics').filter({ hasText: 'fixtures: Content or provider location was not found' }).waitFor();
  assert.match(await page.locator('#check-result').textContent(), /No selected provider/);
  const content = `${runtime.origin}/s/${runtime.view}/view/${fixture.root.slice(5)}`;
  await page.goto(content);
  await page.waitForFunction(() => document.querySelector('#order').textContent === 'first,second');
  await page.waitForFunction(() => document.querySelector('#module').textContent === '42');
  const gateway = await page.evaluate(() => ({
    image: document.querySelector('#image').naturalWidth,
    css: getComputedStyle(document.querySelector('#css')).color,
    background: getComputedStyle(document.querySelector('#css')).backgroundImage,
    responsive: document.querySelector('#image').currentSrc,
    opaque: window.origin,
  }));
  assert.equal(gateway.image, 48);
  assert.equal(gateway.css, 'rgb(20, 80, 160)');
  assert.match(gateway.background, /\/s\/[^/]+\/resource\//);
  assert.match(gateway.responsive, /\/s\/[^/]+\/resource\//);
  assert.equal(gateway.opaque, 'null');
  await page.goto(`${runtime.origin}/s/${runtime.view}/view/${fixture.active_svg.slice(5)}`);
  await page.waitForFunction(() => document.documentElement.getAttribute('data-ready') === 'yes');
  assert.equal(await page.evaluate(() => window.__svgOrigin), 'null');

  // The publisher loader also runs as an ordinary same-origin cooperating page.
  await page.goto(runtime.origin + '/demo.html');
  const loader = await page.evaluate(async ({ runtime, fixture }) => {
    const client = new T256Client(`${runtime.origin}/s/${runtime.view}`);
    document.body.innerHTML = '<img id="loaded"><p id="order"></p><p id="module"></p>';
    await client.image(document.querySelector('#loaded'), fixture.image);
    await client.script(fixture.first);
    await client.script(fixture.second);
    await client.imports({ [fixture.dependency]: fixture.dependency });
    await client.script(fixture.module, { module: true });
    const result = { image: document.querySelector('#loaded').naturalWidth, order: document.querySelector('#order').textContent, module: document.querySelector('#module').textContent };
    client.dispose();
    return result;
  }, { runtime, fixture });
  assert.deepEqual(loader, { image: 48, order: 'first,second', module: '42' });
  const extras = await page.evaluate(async ({ runtime, fixture }) => {
    const { computeCid } = t256URI;
    const client = new T256Client(`${runtime.origin}/s/${runtime.view}`);
    const declaration = document.createElement('script');
    declaration.type = 'application/t256';
    declaration.dataset.t256Src = `t256:${await computeCid('window.hydratedCount=(window.hydratedCount||0)+1')}.js`;
    document.body.append(declaration);
    await Promise.all([client.hydrate(document), client.hydrate(document), client.hydrate(document)]);
    await client.hydrate(document);
    const observer = client.observe(document);
    const ready = new Promise(resolve => document.addEventListener('t256-dynamic-ready', resolve, { once: true }));
    const dynamic = document.createElement('script'); dynamic.type = 'application/t256';
    dynamic.dataset.t256Src = `t256:${await computeCid('document.dispatchEvent(new Event("t256-dynamic-ready"))')}.js`;
    document.body.append(dynamic); await ready; observer.disconnect();
    const worker = await client.worker(`t256:${await computeCid('postMessage("worker-ready")')}.js`);
    const workerResult = await new Promise((resolve, reject) => { worker.onmessage = event => resolve(event.data); worker.onerror = reject; });
    worker.terminate(); client.dispose();
    return { hydrated: window.hydratedCount, dynamic: true, worker: workerResult };
  }, { runtime, fixture });
  assert.deepEqual(extras, { hydrated: 1, dynamic: true, worker: 'worker-ready' });
  const lifecycle = await page.evaluate(async ({ runtime }) => {
    const client = new T256Client(`${runtime.origin}/s/${runtime.view}`);
    const css = document.createElement('link'); css.rel = 'stylesheet';
    css.dataset.t256Href = `t256:${await t256URI.computeCid('#cssMarker { color: rgb(12, 34, 56) }')}.css`;
    const marker = document.createElement('p'); marker.id = 'cssMarker';
    const script = document.createElement('script'); script.type = 'application/t256';
    script.dataset.t256Src = `t256:${await t256URI.computeCid('window.cssBeforeScript=getComputedStyle(cssMarker).color')}.js`;
    document.body.append(css, marker, script);
    await Promise.all([client.hydrate(document), client.hydrate(document)]);
    const ready = window.cssBeforeScript;
    const retry = document.createElement('script'); retry.type = 'application/t256';
    const retryCid = await t256URI.computeCid('window.retryCount=(window.retryCount||0)+1');
    retry.dataset.t256Src = `t256:${retryCid}.txt`; document.body.append(retry);
    let failed = false;
    try { await client.hydrate(document); } catch { failed = true; }
    retry.dataset.t256Src = `t256:${retryCid}.js`;
    await Promise.all([client.hydrate(document), client.hydrate(document)]);
    // Replacing an image releases its prior object URL instead of accumulating blobs.
    const image = document.createElement('img'); document.body.append(image);
    const picture = `t256:${await t256URI.computeCid('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>')}.svg`;
    await client.image(image, picture); await client.image(image, picture);
    const retained = client.objectUrls.size;
    client.observe(document); client.dispose();
    const observers = client.observers.size;
    return { ready, failed, retried: window.retryCount, retained, observers, released: client.objectUrls.size };
  }, { runtime });
  assert.deepEqual(lifecycle, { ready: 'rgb(12, 34, 56)', failed: true, retried: 1, retained: 1, observers: 0, released: 0 });
  await page.goto(runtime.origin + '/resolve.html');
  await page.getByText('Content providers', { exact: true }).click();
  await page.locator('#connection').fill(`${runtime.origin}/s/${runtime.view}`);
  await page.locator('#uri').fill(fixture.missing);
  await page.getByRole('button', { name: 'Resolve and verify' }).click();
  await page.getByRole('status').filter({ hasText: 'fixtures: Content or provider location was not found' }).waitFor();
  await page.locator('#connection').fill('');
  await page.locator('#uri').fill('t256:AAAAAAAFaGVsbG8.txt');
  await page.getByRole('button', { name: 'Resolve and verify' }).click();
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Verified 5 bytes'));
  assert.equal(await page.locator('#preview').textContent(), 'hello');
  for (const helper of [false, true]) {
    const pattern = helper ? '**/s/*/resolve?*' : '**/cancel-test/*';
    let release, received, completed;
    const blocked = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { received = resolve; });
    const finished = new Promise(resolve => { completed = resolve; });
    await page.route(pattern, async route => {
      received(); await blocked;
      try { await route.fulfill({ status: 200, contentType: 'text/plain', body: 'unused fixture' }); }
      catch { /* The cancelled request may already have left the browser. */ }
      finally { completed(); }
    });
    try {
      await page.locator('#uri').fill(fixture.image);
      await page.locator('#providers').fill(runtime.origin + '/cancel-test');
      await page.locator('#connection').fill(helper ? `${runtime.origin}/s/${runtime.view}` : '');
      await page.getByRole('button', { name: 'Resolve and verify' }).click();
      await started;
      await page.getByRole('button', { name: 'Cancel retrieval' }).click();
      await page.getByRole('status').filter({ hasText: 'Retrieval cancelled.' }).waitFor();
      assert.equal(await page.locator('#download').isHidden(), true);
      assert.equal(await page.locator('#gateway').isHidden(), true);
      assert.equal(await page.locator('#submit').isEnabled(), true);
    } finally { release(); await finished; await page.unroute(pattern); }
  }
  await page.locator('#connection').fill('');
  await page.locator('#uri').fill('t256:AAAAAAAFaGVsbG8.txt');
  await page.getByRole('button', { name: 'Resolve and verify' }).click();
  await page.getByRole('status').filter({ hasText: 'Verified 5 bytes' }).waitFor();
  assert.equal(await page.locator('#preview').textContent(), 'hello');
  for (const uri of [fixture.active_svg, fixture.root]) {
    await page.locator('#connection').fill(`${runtime.origin}/s/${runtime.view}`);
    await page.locator('#uri').fill(uri);
    await page.getByRole('button', { name: 'Resolve and verify' }).click();
    await page.getByRole('status').filter({ hasText: 'Verified' }).waitFor();
    assert.equal(await page.locator('#image').isHidden(), true);
    assert.ok((await page.locator('#preview').textContent()).startsWith(uri.endsWith('.svg') ? '<svg' : '<!doctype html>'));
    assert.equal(await page.evaluate(() => typeof window.__svgOrigin), 'undefined');
    const href = await page.locator('#download').getAttribute('href');
    assert.equal(await page.evaluate(async value => (await fetch(value)).headers.get('Content-Type'), href), 'application/octet-stream');
    const saved = page.waitForEvent('download', { timeout: 15000 });
    await page.locator('#download').click();
    const actualDownload = await saved;
    assert.equal(await computeCid(await readFile(await actualDownload.path())), uri.slice(5, uri.lastIndexOf('.')));
    const probe = await page.context().newPage();
    try {
      await probe.goto(href).catch(() => {});
      const state = await probe.evaluate(() => ({ url: location.href, type: document.contentType, svg: typeof window.__svgOrigin, html: !!document.querySelector('#module') }));
      assert.equal(state.svg, 'undefined');
      assert.equal(state.html, false);
      assert.ok(state.url === 'about:blank' || ['text/plain', 'application/octet-stream'].includes(state.type), JSON.stringify(state));
    } finally { await probe.close(); }
  }
  assert.deepEqual(errors, []);
  return { gateway, loader, extras, errors };
};
