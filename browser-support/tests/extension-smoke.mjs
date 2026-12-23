import assert from 'node:assert/strict';
import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readAndSend } from './problem-reports-smoke.mjs';
import { reportsRelay } from './reports-relay.mjs';

export async function extensionSmoke(chromium, root, state, runtime, fixture) {
  const site = createServer((request, response) => { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<!doctype html><body></body>'); });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const headers = { Authorization: `Bearer ${runtime.admin}`, 'Content-Type': 'application/json' };
  let previousConfig, context;
  try {
    previousConfig = await (await fetch(runtime.origin + '/api/config', { headers })).json();
    const configured = await fetch(runtime.origin + '/api/config', { method: 'POST', headers, body: JSON.stringify({ ...previousConfig, allowed_origins: [...previousConfig.allowed_origins, origin] }) });
    assert.equal(configured.status, 200);
    const grant = await (await fetch(runtime.origin + '/api/grant', { method: 'POST', headers, body: JSON.stringify({ origin }) })).json();
    const extension = path.join(state, 'extension');
    execFileSync(process.env.T256_PYTHON ?? 'python3', [path.join(root, 'build_extensions.py'), '--output', path.join(state, 'packages')]);
    await cp(path.join(state, 'packages/chromium'), extension, { recursive: true });
    const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
    // Test-only permission replaces the toolbar click that grants activeTab in a real browser.
    manifest.host_permissions = [runtime.origin + '/*', origin + '/*'];
    await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
    context = await chromium.launchPersistentContext(path.join(state, 'extension-profile'), {
      channel: 'chromium', args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    await page.goto(origin + '/resolve.html');
    await page.evaluate(({ image, root, audio, captions, stylesheet }) => {
      document.body.innerHTML = `<picture><source srcset="${image} 1x"><img id="adapted" src="${image}" srcset="${image} 2x"></picture><a id="link" href="${root}">Content</a><audio id="audio" src="${audio}" preload="metadata"></audio><audio id="source-audio" preload="metadata"><source src="${audio}" type="audio/wav"></audio><video id="poster" poster="${image}"></video><video id="caption-video" src="${audio}" preload="metadata"><track id="captions" src="${captions}" kind="captions" default></video><link rel="stylesheet" href="${stylesheet}"><p id="css">CSS</p>`;
    }, fixture);
    const result = await worker.evaluate(async ({ origin, base }) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(item => item.url === origin + '/resolve.html');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: value => globalThis.t256AdaptPage(value), args: [base] });
      return results[0].result;
    }, { origin, base: grant.base });
    assert.equal(result.error, undefined);
    assert.equal(result.adapted, 10);
    await page.waitForFunction(() => document.querySelector('#adapted').naturalWidth === 48);
    await page.waitForFunction(() => document.querySelector('#audio').readyState >= 1 && document.querySelector('#source-audio').readyState >= 1);
    await page.waitForFunction(() => document.querySelector('#captions').readyState === 2);
    assert.match(await page.locator('#adapted').evaluate(image => image.currentSrc), /\/s\/[^/]+\/resource\//);
    assert.equal(await page.locator('#source-audio').evaluate(media => media.crossOrigin), 'anonymous');
    assert.equal(await page.locator('#css').evaluate(element => getComputedStyle(element).color), 'rgb(20, 80, 160)');
    await page.evaluate(({ image, first }) => {
      const literal = document.createElement('img'); literal.id = 'literal'; literal.srcset = `data:image/svg+xml,${image} 1x`;
      const invalid = document.createElement('img'); invalid.id = 'invalid'; invalid.srcset = image + '-invalid 1x';
      const script = document.createElement('script'); script.id = 'unmodified-script'; script.type = 'application/t256'; script.src = first;
      document.body.append(literal, invalid, script);
    }, fixture);
    const untouched = await worker.evaluate(async ({ origin, base }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/resolve.html');
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: value => globalThis.t256AdaptPage(value), args: [base] }))[0].result;
    }, { origin, base: grant.base });
    assert.equal(untouched.adapted, 0);
    assert.equal(await page.locator('#literal').getAttribute('srcset'), `data:image/svg+xml,${fixture.image} 1x`);
    assert.equal(await page.locator('#invalid').getAttribute('srcset'), fixture.image + '-invalid 1x');
    assert.equal(await page.locator('#unmodified-script').getAttribute('src'), fixture.first);
    await page.evaluate(() => { for (const id of ['literal', 'invalid', 'unmodified-script']) document.getElementById(id).remove(); });
    await page.evaluate(({ missing }) => {
      const image = document.createElement('img'); image.id = 'missing'; image.src = missing; document.body.append(image);
    }, fixture);
    const failed = await worker.evaluate(async ({ origin, base }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/resolve.html');
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: value => globalThis.t256AdaptPage(value), args: [base] }))[0].result;
    }, { origin, base: grant.base });
    assert.match(failed.error, /fixtures: Content or provider location was not found/);
    assert.equal(failed.adapted, 0);
    await page.evaluate(({ image }) => {
      document.querySelector('#missing').remove();
      const element = document.createElement('img'); element.id = 'changing'; element.src = image; document.body.append(element);
    }, fixture);
    await page.route('**/resolve?*', async route => {
      const response = await route.fetch();
      await page.locator('#changing').evaluate(element => { element.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="3" height="3"/>'; });
      await route.fulfill({ response });
    });
    const changed = await worker.evaluate(async ({ origin, base }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/resolve.html');
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: value => globalThis.t256AdaptPage(value), args: [base] }))[0].result;
    }, { origin, base: grant.base });
    await page.unroute('**/resolve?*');
    assert.equal(changed.adapted, 0);
    assert.match(await page.locator('#changing').getAttribute('src'), /^data:/);
    await page.locator('#link').click();
    await page.waitForFunction(() => document.querySelector('#module')?.textContent === '42');
    await page.goto(origin + '/links');
    await page.evaluate(({ image }) => {
      document.body.innerHTML = `<a id="standalone" href="t256:AAAAAAAFaGVsbG8.TXT" rel="external">Hello</a><a id="invalid-link" href="t256:AAAAAAABeB">Invalid</a><img id="untouched-image" src="${image}">`;
    }, fixture);
    let providerRequests = 0;
    const requests = request => { if (request.url().includes('/resolve?') || request.url().includes('/resource/')) providerRequests++; };
    page.on('request', requests);
    const links = await worker.evaluate(async ({ origin, viewer }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/links');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['uri.js', 'navigation.js', 'content.js'] });
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: value => globalThis.t256AdaptLinks(value), args: [viewer] }))[0].result;
    }, { origin, viewer: runtime.origin + '/resolve.html' });
    assert.equal(links.adapted, 1);
    assert.match(links.error, /Noncanonical/);
    assert.equal(providerRequests, 0);
    assert.equal(await page.locator('#untouched-image').getAttribute('src'), fixture.image);
    assert.equal(await page.locator('#invalid-link').getAttribute('href'), 't256:AAAAAAABeB');
    assert.equal(await page.locator('#standalone').getAttribute('rel'), 'external noopener noreferrer');
    const watch = async mode => worker.evaluate(async ({ origin, viewer, mode }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/links');
      if (mode === 'start') await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['uri.js', 'navigation.js', 'content.js', 'watch-links.js'] });
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: ({ mode, viewer }) => {
        if (mode === 'start') return globalThis.t256WatchLinks(viewer);
        if (mode === 'stop') return globalThis.t256StopLinks();
        return globalThis.t256LinkWatch?.summary() ?? { watching: false };
      }, args: [{ mode, viewer }] }))[0].result;
    }, { origin, viewer: runtime.origin + '/resolve.html', mode });
    assert.equal((await watch('start')).watching, true);
    assert.equal((await watch('state')).viewer, runtime.origin + '/resolve.html');
    await page.evaluate(() => {
      const container = document.createElement('section'); container.id = 'dynamic-links';
      container.innerHTML = '<a id="dynamic" href="t256:AAAAAAAFaGVsbG8.txt">Dynamic</a><a id="page-edit" href="t256:AAAAAAAFaGVsbG8.txt">Changed by page</a>';
      document.body.append(container);
      document.querySelector('#page-edit').href = 'https://example.org/keep';
      const removed = document.createElement('a'); removed.href = 't256:AAAAAAAFaGVsbG8.txt';
      document.body.append(removed); removed.remove();
    });
    await page.waitForFunction(() => document.querySelector('#dynamic').getAttribute('href').includes('/resolve.html#uri='));
    assert.equal(await page.locator('#page-edit').getAttribute('href'), 'https://example.org/keep');
    await page.locator('#dynamic').evaluate(link => { link.href = 'T256:AAAAAAABeA.TXT'; });
    await page.waitForFunction(expected => document.querySelector('#dynamic').getAttribute('href').endsWith(expected), encodeURIComponent('t256:AAAAAAABeA.txt'));
    await page.evaluate(() => {
      const container = document.querySelector('#dynamic-links');
      for (let index = 0; index < 700; index++) {
        const link = document.createElement('a'); link.className = 'bulk'; link.href = 't256:AAAAAAAFaGVsbG8.txt'; container.append(link);
      }
    });
    await page.waitForFunction(() => [...document.querySelectorAll('a.bulk')].every(link => link.getAttribute('href').includes('/resolve.html#uri=')));
    assert.equal((await watch('state')).adapted, 702);
    assert.equal(providerRequests, 0);
    // Reinjection/restart replaces the previous observer, including pending work.
    await watch('start');
    assert.equal((await watch('state')).adapted, 0);
    assert.equal(await watch('stop'), true);
    assert.equal((await watch('state')).watching, false);
    await page.locator('#dynamic').evaluate(link => { link.href = 't256:AAAAAAAFaGVsbG8.txt'; });
    // Queue a real DOM task, rather than assume an observer fires synchronously.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 20)));
    assert.equal(await page.locator('#dynamic').getAttribute('href'), 't256:AAAAAAAFaGVsbG8.txt');
    await watch('start');
    await page.waitForFunction(() => document.querySelector('#dynamic').getAttribute('href').includes('/resolve.html#uri='));
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    assert.equal((await watch('state')).watching, false);
    await page.locator('#standalone').click();
    await page.waitForFunction(() => document.querySelector('#uri')?.value === 't256:AAAAAAAFaGVsbG8.txt');
    assert.equal(providerRequests, 0);
    await page.getByRole('button', { name: 'Resolve and verify' }).click();
    await page.locator('#status').filter({ hasText: 'Verified 5 bytes' }).waitFor();
    assert.equal(await page.locator('#preview').textContent(), 'hello');
    page.off('request', requests);
    const popup = await context.newPage();
    await popup.goto(new URL('popup.html', worker.url()).href);
    await popup.locator('#viewer').fill(runtime.origin + '/resolve.html');
    await popup.locator('#uri').fill('t256:AAAAAAABeB');
    await popup.getByRole('button', { name: 'Open in browser viewer' }).click();
    await popup.locator('#status').filter({ hasText: 'Noncanonical' }).waitFor();
    await popup.locator('#uri').fill('t256:AAAAAAAFaGVsbG8.TXT');
    const opened = context.waitForEvent('page');
    await popup.getByRole('button', { name: 'Open in browser viewer' }).click();
    const viewer = await opened;
    await viewer.waitForFunction(() => document.querySelector('#uri')?.value === 't256:AAAAAAAFaGVsbG8.txt');
    assert.equal(await viewer.locator('#download').isHidden(), true);
    await page.goto(origin + '/links');
    const tab = await worker.evaluate(async origin => (await chrome.tabs.query({})).find(item => item.url === origin + '/links'), origin);
    // No topic: no button. With one, a report needs no permission beyond the ones the extension has.
    assert.equal(await popup.locator('#report-problem').isHidden(), true);
    const relay = await reportsRelay();
    await relay.attach(context);
    await writeFile(path.join(extension, 'problem-reports-config.mjs'), `export default ${JSON.stringify(relay.setting)};`);
    const reporting = await context.newPage();
    await reporting.goto(new URL('popup.html', worker.url()).href);
    await reporting.locator('#report-problem').waitFor();
    await reporting.locator('#base').fill('http://127.0.0.1:1/s/private-capability?x');
    await reporting.locator('#uri').fill('t256:AAAAAAAFaGVsbG8.txt');
    await reporting.locator('#open').click();
    await reporting.locator('#status').filter({ hasText: 'Invalid helper connection URL' }).waitFor();
    await reporting.locator('#report-problem').click();
    const report = await readAndSend(reporting, relay, 'Opening t256:AAAAAAAFaGVsbG8.txt with http://127.0.0.1:1/s/private-capability?x failed');
    for (const secret of ['AAAAAAAF', 'aGVsbG8', 'private', '127.0.0.1', origin, 'chrome-extension']) assert.ok(!report.includes(secret), `The report holds ${secret}`);
    assert.equal(JSON.parse(report).page, '/extension');
    assert.match(report, /"button": "open"/);
    assert.match(report, /Invalid helper connection URL/);
    await reporting.close();
    // An extension page used as a popup is itself the active tab in automation.
    // Route the active-tab query to the website, as a real toolbar popup would.
    await popup.evaluate(tab => { chrome.tabs.query = async () => [tab]; }, tab);
    await popup.getByRole('button', { name: 'Keep adapting links on this page' }).click();
    await popup.locator('#status').filter({ hasText: 'Adapting new and changed links' }).waitFor();
    assert.equal(await popup.locator('#stop-links').isEnabled(), true);
    await page.evaluate(() => {
      document.body.innerHTML = '<a id="popup-watched" href="t256:AAAAAAAFaGVsbG8.txt">Watched</a>';
    });
    await page.waitForFunction(() => document.querySelector('#popup-watched').getAttribute('href').includes('/resolve.html#uri='));
    await popup.getByRole('button', { name: 'Stop adapting new links' }).click();
    await popup.locator('#status').filter({ hasText: 'Stopped adapting' }).waitFor();
    assert.equal(await popup.locator('#stop-links').isDisabled(), true);
    await page.locator('#popup-watched').evaluate(link => { link.href = 't256:AAAAAAABeA.txt'; });
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 20)));
    assert.equal(await page.locator('#popup-watched').getAttribute('href'), 't256:AAAAAAABeA.txt');

    // Dynamic continued resource adaptation: adapts new images/media/CSS, preserves page edits, avoids repeated media loads, and stops cleanly on teardown.
    await page.goto(origin + '/resources');
    const watchResources = async mode => worker.evaluate(async ({ origin, base, mode }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/resources');
      if (mode === 'start') await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js', 'watch-resources.js'] });
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: ({ mode, base }) => {
        if (mode === 'start') return globalThis.t256WatchResources(base);
        if (mode === 'stop') return globalThis.t256StopResources();
        return globalThis.t256ResourceWatch?.summary() ?? { watching: false };
      }, args: [{ mode, base }] }))[0].result;
    }, { origin, base: grant.base, mode });
    const startedRes = await watchResources('start');
    assert.equal(startedRes.watching, true);
    assert.equal(JSON.stringify(startedRes).includes(grant.base), false);
    await page.evaluate(({ image, audio, stylesheet }) => {
      window.__mediaLoadStarts = 0;
      const container = document.createElement('div');
      container.innerHTML = `<img id="dyn-img" src="${image}"><audio id="dyn-audio" preload="metadata"><source src="${audio}" type="audio/wav"></audio><link rel="stylesheet" href="${stylesheet}"><p id="css">CSS</p>`;
      container.querySelector('#dyn-audio').addEventListener('loadstart', () => { window.__mediaLoadStarts++; });
      document.body.append(container);
    }, fixture);
    await page.waitForFunction(() => document.querySelector('#dyn-img')?.naturalWidth === 48);
    await page.waitForFunction(() => document.querySelector('#dyn-audio')?.readyState >= 1);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#css')).color === 'rgb(20, 80, 160)');
    const loadsAfterAdapt = await page.evaluate(() => window.__mediaLoadStarts);
    assert.ok(loadsAfterAdapt >= 1, 'Expected audio loadstart after adaptation');
    // Preserve page edits made while /resolve is in flight (use an uncached URI so /resolve fires).
    await page.route('**/resolve?*', async route => {
      const response = await route.fetch();
      await page.locator('#dyn-edit').evaluate(el => { el.href = 'https://example.org/kept-page-edit'; });
      await route.fulfill({ response });
    });
    await page.evaluate(({ root }) => {
      const link = document.createElement('a'); link.id = 'dyn-edit'; link.href = root; link.textContent = 'Edit';
      document.body.append(link);
    }, fixture);
    await page.waitForFunction(() => document.querySelector('#dyn-edit')?.getAttribute('href') === 'https://example.org/kept-page-edit');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 25)));
    assert.equal(await page.locator('#dyn-edit').getAttribute('href'), 'https://example.org/kept-page-edit');
    await page.unroute('**/resolve?*');
    // Unrelated DOM mutations must not reload already-adapted media.
    await page.evaluate(() => { const p = document.createElement('p'); p.textContent = 'noop'; document.body.append(p); });
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 25)));
    assert.equal(await page.evaluate(() => window.__mediaLoadStarts), loadsAfterAdapt);
    // Stopping prevents further adaptation and clears watcher state.
    assert.equal(await watchResources('stop'), true);
    assert.equal((await watchResources('state')).watching, false);
    await page.evaluate(({ image }) => {
      const img = document.createElement('img'); img.id = 'after-stop-img'; img.src = image; document.body.append(img);
    }, fixture);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 25)));
    assert.equal(await page.locator('#after-stop-img').getAttribute('src'), fixture.image);
    // Popup controls start and stop dynamic resource watching.
    const resTab = await worker.evaluate(async origin => (await chrome.tabs.query({})).find(item => item.url === origin + '/resources'), origin);
    await popup.evaluate(tab => { chrome.tabs.query = async () => [tab]; }, resTab);
    await popup.locator('#base').fill(grant.base);
    await popup.getByRole('button', { name: 'Keep adapting resources on this page' }).click();
    await popup.locator('#status').filter({ hasText: 'Adapting new and changed resources' }).waitFor();
    assert.equal(await popup.locator('#stop-resources').isEnabled(), true);
    await page.waitForFunction(() => document.querySelector('#after-stop-img')?.naturalWidth === 48);
    await popup.getByRole('button', { name: 'Stop adapting new resources' }).click();
    await popup.locator('#status').filter({ hasText: 'Stopped adapting new resources' }).waitFor();
    assert.equal(await popup.locator('#stop-resources').isDisabled(), true);

    // Open shadow root & accessible same-origin frame adaptation plus inaccessible sandboxed frame reporting.
    await page.goto(origin + '/shadow-and-frames');
    await page.evaluate(() => {
      const host = document.createElement('div'); host.id = 'shadow-host';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<a id="shadow-link" href="t256:AAAAAAAFaGVsbG8.txt">Shadow</a>';
      const sameFrame = document.createElement('iframe'); sameFrame.id = 'same-frame';
      sameFrame.srcdoc = '<a id="frame-link" href="t256:AAAAAAABeA.txt">Frame</a>';
      const sandboxFrame = document.createElement('iframe'); sandboxFrame.id = 'sandbox-frame';
      sandboxFrame.setAttribute('sandbox', '');
      sandboxFrame.srcdoc = '<a href="t256:AAAAAAAFaGVsbG8.txt">Opaque</a>';
      document.body.append(host, sameFrame, sandboxFrame);
    });
    await page.waitForFunction(() => document.querySelector('#same-frame')?.contentDocument?.querySelector('#frame-link'));
    const deepLinks = await worker.evaluate(async ({ origin, viewer }) => {
      const tab = (await chrome.tabs.query({})).find(item => item.url === origin + '/shadow-and-frames');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['uri.js', 'navigation.js', 'content.js'] });
      return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: value => globalThis.t256AdaptLinks(value), args: [viewer] }))[0].result;
    }, { origin, viewer: runtime.origin + '/resolve.html' });
    assert.equal(deepLinks.adapted, 2);
    assert.equal(deepLinks.inaccessibleFrames, 1);
    assert.match(deepLinks.error, /Skipped 1 inaccessible or cross-origin frame/);
    assert.equal(await page.evaluate(() => document.querySelector('#shadow-host').shadowRoot.querySelector('#shadow-link').getAttribute('href').includes('/resolve.html#uri=')), true);
    assert.equal(await page.evaluate(() => document.querySelector('#same-frame').contentDocument.querySelector('#frame-link').getAttribute('href').includes('/resolve.html#uri=')), true);
    return { images: true, media: true, captions: true, navigation: true, standaloneLinks: true, dynamicResources: true, shadowAndFrames: true };
  } finally {
    try {
      await context?.close();
      if (previousConfig) await fetch(runtime.origin + '/api/config', { method: 'POST', headers, body: JSON.stringify(previousConfig) });
    } finally { await new Promise(resolve => site.close(resolve)); }
  }
}
