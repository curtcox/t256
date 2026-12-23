const api = globalThis.browser ?? chrome;
const status = document.querySelector('#status');
// Extension text comes from _locales; messages relayed from the helper and
// page scripts are English and use the shared catalog in locales/.
const msg = (key, english, ...values) => api.i18n?.getMessage?.(key, values.map(String)) || english;
document.documentElement.lang = msg('languageTag', 'en');
for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = msg(element.dataset.i18n, element.textContent);
for (const element of document.querySelectorAll('[data-i18n-placeholder]')) element.placeholder = msg(element.dataset.i18nPlaceholder, element.placeholder);
const english = { message: value => value };
const helperMessages = import('./i18n.mjs').then(module => module.translator(document.documentElement.lang)).catch(() => english);
// "Report a problem" needs no permission: SubEtha accepts requests from any origin. Off without a topic.
const problems = import('./problem-reports.mjs').then(module => {
  const reports = module.createProblemReports({
    page: 'extension', version: api.runtime.getManifest().version,
    secrets: () => ['#uri', '#base', '#viewer'].map(field => document.querySelector(field).value.trim()),
  });
  reports.start();
  return reports;
}).catch(() => null);
const message = async value => {
  const result = await api.runtime.sendMessage(value);
  if (result?.error) throw new Error(result.error);
  return result;
};
async function action(work, needsHelper = true) {
  status.textContent = msg('working', 'Working…');
  try { const result = await work(); status.textContent = typeof result === 'string' ? result : msg('ready', 'Ready.'); }
  catch (error) {
    void problems.then(reports => reports?.failed(error));
    const t = await helperMessages;
    status.textContent = t.message(error.message) + (needsHelper ? '\n' + msg('installHint', 'Install the native host or copy a website connection URL from the running helper.') : '');
  }
}
document.querySelector('#open').addEventListener('click', () => action(async () => {
  const uri = globalThis.t256URI.parseUri(document.querySelector('#uri').value.trim()).uri;
  const base = document.querySelector('#base').value.trim();
  if (base) {
    const url = new URL(base);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || !/^\/s\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search || url.hash) throw new Error('Invalid helper connection URL');
    await api.tabs.create({ url: `${base}/view/${uri.slice(5)}` });
  } else await message({ action: 'open', uri });
}));
document.querySelector('#settings').addEventListener('click', () => action(() => message({ action: 'settings' })));
document.querySelector('#browser-open').addEventListener('click', () => action(async () => {
  const uri = document.querySelector('#uri').value.trim();
  const viewer = document.querySelector('#viewer').value.trim();
  await api.tabs.create({ url: globalThis.t256ViewerUrl(viewer, uri) });
}, false));
async function executeInTab(tab, spec) {
  try { return await api.scripting.executeScript({ target: { tabId: tab.id }, ...spec }); }
  catch { throw new Error('Extension cannot access this page; check site permissions or page restrictions'); }
}
document.querySelector('#adapt-links').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  const viewer = document.querySelector('#viewer').value.trim();
  globalThis.t256ViewerUrl(viewer, 't256:AAAAAAAA');
  await executeInTab(tab, { files: ['uri.js', 'navigation.js', 'content.js'] });
  const results = await executeInTab(tab, { func: value => globalThis.t256AdaptLinks(value), args: [viewer] });
  const result = results[0]?.result;
  if (result?.error) throw new Error(`${msg('adaptedLinks', `Adapted ${result.adapted} links.`, result.adapted)}\n${result.error}`);
  return msg('adaptedLinksNoAccess', `Adapted ${result?.adapted ?? 0} links. No provider access needed.`, result?.adapted ?? 0);
}, false));
async function watchTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  globalThis.t256ValidateTabUrl(tab?.url);
  return tab;
}
const PERSISTED_SITES_KEY = 't256.persistedSites.v1';
async function readPersistedSites() {
  if (!api.storage?.local) return {};
  const data = await api.storage.local.get(PERSISTED_SITES_KEY);
  return data?.[PERSISTED_SITES_KEY] && typeof data[PERSISTED_SITES_KEY] === 'object' ? data[PERSISTED_SITES_KEY] : {};
}
async function refreshWatch() {
  try {
    const tab = await watchTab();
    const origin = new URL(tab.url).origin;
    const sites = await readPersistedSites();
    const persisted = Boolean(sites[origin] && await api.permissions?.contains?.({ origins: [`${origin}/*`] }));
    document.querySelector('#disable-site').disabled = !persisted;
    const results = await api.scripting.executeScript({ target: { tabId: tab.id }, func: () => ({
      links: globalThis.t256LinkWatch?.summary() ?? { watching: false },
      resources: globalThis.t256ResourceWatch?.summary() ?? { watching: false },
    }) });
    const state = results[0]?.result;
    const links = state?.links;
    const resources = state?.resources;
    document.querySelector('#stop-links').disabled = !links?.watching;
    document.querySelector('#stop-resources').disabled = !resources?.watching;
    if (links?.watching) {
      document.querySelector('#viewer').value = links.viewer;
      const t = await helperMessages;
      status.textContent = msg('watchingSummary', `Adapting new links on this page. Adapted ${links.adapted} links.`, links.adapted) + (links.error ? `\n${t.message(links.error)}` : '');
    } else if (resources?.watching) {
      const t = await helperMessages;
      status.textContent = msg('watchingResourcesSummary', `Adapting new resources on this page. Adapted ${resources.adapted} resource references.`, resources.adapted) + (resources.error ? `\n${t.message(resources.error)}` : '');
    }
  } catch {
    document.querySelector('#stop-links').disabled = true;
    document.querySelector('#stop-resources').disabled = true;
    document.querySelector('#disable-site').disabled = true;
  }
}
document.querySelector('#watch-links').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  const viewer = document.querySelector('#viewer').value.trim();
  globalThis.t256ViewerUrl(viewer, 't256:AAAAAAAA');
  await executeInTab(tab, { files: ['uri.js', 'navigation.js', 'content.js', 'watch-links.js'] });
  await executeInTab(tab, { func: value => globalThis.t256WatchLinks(value), args: [viewer] });
  document.querySelector('#stop-links').disabled = false;
  return msg('watchStarted', 'Adapting new and changed links on this page. No provider access needed.');
}, false));
document.querySelector('#stop-links').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  await executeInTab(tab, { func: () => globalThis.t256StopLinks?.() ?? false });
  document.querySelector('#stop-links').disabled = true;
  return msg('watchStopped', 'Stopped adapting new links. Existing adapted links stay in place.');
}, false));
document.querySelector('#persist-site').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  const origin = new URL(tab.url).origin;
  const viewer = document.querySelector('#viewer').value.trim();
  globalThis.t256ViewerUrl(viewer, 't256:AAAAAAAA');
  if (!api.permissions?.request || !api.storage?.local) throw new Error('Per-site permissions are unavailable in this browser');
  const granted = await api.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) throw new Error('Site permission was not granted');
  const sites = await readPersistedSites();
  sites[origin] = { mode: 'links', viewer };
  await api.storage.local.set({ [PERSISTED_SITES_KEY]: sites });
  await executeInTab(tab, { files: ['uri.js', 'navigation.js', 'content.js', 'watch-links.js'] });
  await executeInTab(tab, { func: value => globalThis.t256WatchLinks(value), args: [viewer] });
  document.querySelector('#stop-links').disabled = false;
  document.querySelector('#disable-site').disabled = false;
  return msg('sitePersisted', 'Automatic link adaptation enabled for this site.');
}, false));
document.querySelector('#disable-site').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  const origin = new URL(tab.url).origin;
  const sites = await readPersistedSites();
  delete sites[origin];
  if (api.storage?.local) await api.storage.local.set({ [PERSISTED_SITES_KEY]: sites });
  try { await api.permissions?.remove?.({ origins: [`${origin}/*`] }); } catch { /* Browser may retain or reject removal. */ }
  try { await executeInTab(tab, { func: () => globalThis.t256StopLinks?.() ?? false }); } catch { /* Tab may no longer be scriptable. */ }
  document.querySelector('#stop-links').disabled = true;
  document.querySelector('#disable-site').disabled = true;
  return msg('siteDisabled', 'Disabled automatic link adaptation for this site.');
}, false));
document.querySelector('#adapt').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  const base = await connectionBase(tab);
  await executeInTab(tab, { files: ['content.js'] });
  const results = await executeInTab(tab, { func: value => globalThis.t256AdaptPage(value), args: [base] });
  const result = results[0]?.result;
  if (result?.error) throw new Error(`${msg('adaptedResources', `Adapted ${result.adapted} resource references.`, result.adapted)}\n${result.error}`);
  return msg('adaptedResources', `Adapted ${result?.adapted ?? 0} resource references.`, result?.adapted ?? 0);
}));
async function connectionBase(tab) {
  const origin = new URL(tab.url).origin;
  let base = document.querySelector('#base').value.trim();
  if (!base) base = (await message({ action: 'connection', origin })).base;
  const url = new URL(base);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !/^\/s\/[A-Za-z0-9_-]+$/.test(url.pathname)) throw new Error('Invalid helper connection URL');
  return base;
}
document.querySelector('#watch-resources').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  const base = await connectionBase(tab);
  await executeInTab(tab, { files: ['content.js', 'watch-resources.js'] });
  await executeInTab(tab, { func: value => globalThis.t256WatchResources(value), args: [base] });
  document.querySelector('#stop-resources').disabled = false;
  return msg('watchResourcesStarted', 'Adapting new and changed resources on this page.');
}));
document.querySelector('#stop-resources').addEventListener('click', () => action(async () => {
  const tab = await watchTab();
  await executeInTab(tab, { func: () => globalThis.t256StopResources?.() ?? false });
  document.querySelector('#stop-resources').disabled = true;
  return msg('watchResourcesStopped', 'Stopped adapting new resources. Existing adapted resources stay in place.');
}, false));
if (!api.runtime.getManifest().permissions.includes('nativeMessaging')) {
  document.querySelector('#settings').disabled = true;
  status.textContent = msg('safariHint', 'Use the browser viewer for public/inline content, or copy a website connection URL for local/private content. Native launch requires containing app integration in Safari.');
}
refreshWatch();
