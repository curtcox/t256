import assert from 'node:assert/strict';
import { reportsRelay } from './reports-relay.mjs';

const button = page => page.locator('#report-problem');
const dialog = page => page.locator('[data-subetha-report="dialog"]');
const offer = page => page.locator('[data-subetha-report="offer"]');
const configScript = setting => ({ contentType: 'text/javascript', body: `export default ${JSON.stringify(setting)};` });

/** Read the report, send it, and check that the owner gets exactly what was shown. */
export async function readAndSend(page, relay, note) {
  await dialog(page).locator('textarea').fill(note);
  const shown = await dialog(page).locator('pre').textContent();
  assert.deepEqual(relay.requests, []);
  await dialog(page).getByRole('button', { name: 'Send report' }).click();
  await dialog(page).getByRole('heading', { name: 'Report sent' }).waitFor();
  assert.equal(relay.reports.length, 1);
  assert.equal(relay.reports[0], shown);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  return shown;
}

const without = (report, secrets) => { for (const secret of secrets) assert.ok(!report.includes(secret), `The report holds ${secret}: ${report}`); };

export async function problemReportsSmoke(context, runtime, fixture) {
  const none = await reportsRelay();
  await none.attach(context);
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    // No topic: no button and no offer, whatever fails.
    for (const address of [runtime.settings_url, `${runtime.origin}/resolve.html`]) {
      await page.goto('about:blank'); await page.goto(address);
      if (address.endsWith('resolve.html')) {
        await page.getByText('Content providers', { exact: true }).click();
        await page.locator('#uri').fill(fixture.missing); await page.locator('#providers').fill(`${runtime.origin}/nothing-here`);
        await page.locator('#submit').click();
        await page.getByRole('status').filter({ hasText: 'No provider returned' }).waitFor();
      } else await page.getByRole('status').filter({ hasText: 'Ready' }).waitFor();
      assert.equal(await button(page).isHidden(), true);
      assert.equal(await page.locator('[data-subetha-report]').count(), 0);
    }
    assert.deepEqual(none.requests, []);
    await context.unroute('https://subetha.us/**');

    // The resolver page, signed in to nothing: a failed retrieval offers a report.
    let relay = await reportsRelay();
    await relay.attach(context);
    const pattern = '**/problem-reports-config.mjs';
    await context.route(pattern, route => route.fulfill(configScript(relay.setting)));
    await page.goto('about:blank'); await page.goto(`${runtime.origin}/resolve.html`);
    await button(page).waitFor();
    await page.locator('#uri').fill('t256:AAAAAAABeB'); await page.locator('#submit').click();
    await page.getByRole('status').filter({ hasText: 'Noncanonical' }).waitFor();
    assert.equal(await offer(page).count(), 0);
    await page.locator('#uri').fill('t256:AAAAAAAFaGVsbG8.txt'); await page.locator('#submit').click();
    await page.getByRole('status').filter({ hasText: 'Verified 5 bytes' }).waitFor();
    await page.getByText('Content providers', { exact: true }).click();
    await page.locator('#uri').fill(fixture.missing); await page.locator('#connection').fill(`${runtime.origin}/s/${runtime.view}`);
    await page.locator('#submit').click();
    await offer(page).getByRole('button', { name: 'Report it…' }).click();
    const cid = fixture.missing.slice(5, -4);
    const resolver = await readAndSend(page, relay, `Failed on ${fixture.missing} with ${runtime.origin}/s/${runtime.view} here`);
    without(resolver, [cid, 'AAAAAAAFaGVsbG8', 'AAAAAAABeB', 'hello', 'fixtures', runtime.view, runtime.admin, runtime.origin, '/s/']);
    const report = JSON.parse(resolver);
    assert.equal(report.page, '/resolver');
    assert.ok(report.steps.some(step => step.detail?.providers === 'not_found'), resolver);
    assert.ok(report.steps.some(step => step.detail?.button === 'submit'), resolver);
    await context.unroute('https://subetha.us/**'); await context.unroute(pattern);

    // The helper's settings page, under its own Content Security Policy.
    relay = await reportsRelay();
    await relay.attach(context);
    await context.route(pattern, route => route.fulfill(configScript(relay.setting)));
    await page.goto('about:blank'); await page.goto(runtime.settings_url);
    await page.getByRole('status').filter({ hasText: 'Ready' }).waitFor();
    const location = await page.locator('#providers tr td').nth(1).textContent();
    // JSON.parse quotes what it could not read, which here is the person's file.
    await page.getByLabel('Import index for fixtures').setInputFiles({ name: 'private-name.json', mimeType: 'application/json', buffer: Buffer.from('private words') });
    await offer(page).getByRole('button', { name: 'Not now' }).click();
    await page.locator('#open-content [name="uri"]').fill(fixture.missing);
    await page.locator('#check-providers').click();
    await page.locator('#provider-diagnostics').filter({ hasText: 'fixtures' }).waitFor();
    assert.equal(await offer(page).count(), 0);
    await page.locator('#grant [name="origin"]').fill('https://visited.example');
    await button(page).click();
    const settings = await readAndSend(page, relay, `At https://visited.example with ${location}`);
    without(settings, [cid, 'fixtures', 'private', 'visited', location, runtime.view, runtime.admin, runtime.origin]);
    const own = JSON.parse(settings);
    assert.ok(own.steps.some(step => step.what === 'helper' && step.detail.python), settings);
    assert.ok(own.steps.some(step => step.what === 'helper refused' && step.detail.operation === '/api/check' && step.detail.providers === 'not_found'), settings);
    assert.ok(own.requests.some(request => request.path === '/api/check' && request.status === 404), settings);
    await context.unroute(pattern);
    assert.deepEqual(errors, []);
  } finally {
    await context.unroute('https://subetha.us/**');
    await page.close();
  }
}
