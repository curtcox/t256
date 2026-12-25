import { connectionBase } from '../../web/addresses.mjs';
import { parseUri } from '../../../implementations/ecmascript/uri.mjs';
import { api, msg } from './api.mjs';
import { readSites, saveSite, sitePattern } from './sites.mjs';
import { callPage, runInPage, tabOrigin } from './tabs.mjs';
import { checkViewer, viewerUrl } from './viewer.mjs';

const status = document.querySelector('#status');
// Extension text comes from _locales; messages relayed from the helper and
// page scripts are English and use the shared catalog in locales/.
document.documentElement.lang = msg('languageTag', 'en');
for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = msg(element.dataset.i18n, element.textContent);
for (const element of document.querySelectorAll('[data-i18n-placeholder]')) element.placeholder = msg(element.dataset.i18nPlaceholder, element.placeholder);
const english = { message: value => value };
const helperMessages = import('./i18n.mjs').then(module => module.translator(document.documentElement.lang)).catch(() => english);
// "Report a problem" needs no permission: SubEtha accepts requests from any origin. Off without a topic.
const problems = import('./problem-reports.mjs').then(module => {
  const reports = module.createProblemReports({
    page: 'extension', version: api.runtime.getManifest().version,
    secrets: () => ['#uri', '#base', '#viewer'].map(name => field(name)),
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
const field = name => document.querySelector(name).value.trim();
const enable = (name, enabled) => { document.querySelector(name).disabled = !enabled; };
const onClick = (name, work, needsHelper) => document.querySelector(name).addEventListener('click', () => action(work, needsHelper));

/** The current tab, if its page can be adapted. */
async function currentPage() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return { id: tab?.id, origin: tabOrigin(tab?.url) };
}
async function callCurrentPage(page, name, ...args) {
  try { return await runInPage(page.id, name, ...args); }
  catch { throw new Error('Extension cannot access this page; check site permissions or page restrictions'); }
}
function chosenViewer() {
  const viewer = field('#viewer');
  checkViewer(viewer);
  return viewer;
}
async function chosenConnection(page) {
  return connectionBase(field('#base') || (await message({ action: 'connection', origin: page.origin })).base);
}
const adaptedLinks = count => msg('adaptedLinks', `Adapted ${count} links.`, count);
const adaptedResources = count => msg('adaptedResources', `Adapted ${count} resource references.`, count);

onClick('#open', async () => {
  const { uri, cid, suffix } = parseUri(field('#uri'));
  if (field('#base')) await api.tabs.create({ url: `${connectionBase(field('#base'))}/view/${cid}${suffix}` });
  else await message({ action: 'open', uri });
});
onClick('#settings', () => message({ action: 'settings' }));
onClick('#browser-open', () => api.tabs.create({ url: viewerUrl(field('#viewer'), field('#uri')) }).then(() => {}), false);

onClick('#adapt-links', async () => {
  const page = await currentPage();
  const { adapted, error } = await callCurrentPage(page, 'adaptLinks', chosenViewer());
  if (error) throw new Error(`${adaptedLinks(adapted)}\n${error}`);
  return msg('adaptedLinksNoAccess', `Adapted ${adapted} links. No provider access needed.`, adapted);
}, false);
onClick('#watch-links', async () => {
  await callCurrentPage(await currentPage(), 'watchLinks', chosenViewer());
  enable('#stop-links', true);
  return msg('watchStarted', 'Adapting new and changed links on this page. No provider access needed.');
}, false);
onClick('#stop-links', async () => {
  await callCurrentPage(await currentPage(), 'stopLinks');
  enable('#stop-links', false);
  return msg('watchStopped', 'Stopped adapting new links. Existing adapted links stay in place.');
}, false);

onClick('#persist-site', async () => {
  const page = await currentPage(), viewer = chosenViewer();
  if (!api.permissions?.request || !api.storage?.local) throw new Error('Per-site permissions are unavailable in this browser');
  const granted = await api.permissions.request({ origins: [sitePattern(page.origin)] });
  if (!granted) throw new Error('Site permission was not granted');
  await saveSite(page.origin, { mode: 'links', viewer });
  await callCurrentPage(page, 'watchLinks', viewer);
  enable('#stop-links', true);
  enable('#disable-site', true);
  return msg('sitePersisted', 'Automatic link adaptation enabled for this site.');
}, false);
onClick('#disable-site', async () => {
  const page = await currentPage();
  await saveSite(page.origin);
  try { await api.permissions?.remove?.({ origins: [sitePattern(page.origin)] }); } catch { /* Browser may retain or reject removal. */ }
  try { await callCurrentPage(page, 'stopLinks'); } catch { /* Tab may no longer be scriptable. */ }
  enable('#stop-links', false);
  enable('#disable-site', false);
  return msg('siteDisabled', 'Disabled automatic link adaptation for this site.');
}, false);

onClick('#adapt', async () => {
  const page = await currentPage();
  const { adapted, error } = await callCurrentPage(page, 'adaptPage', await chosenConnection(page));
  if (error) throw new Error(`${adaptedResources(adapted)}\n${error}`);
  return adaptedResources(adapted);
});
onClick('#watch-resources', async () => {
  const page = await currentPage();
  await callCurrentPage(page, 'watchResources', await chosenConnection(page));
  enable('#stop-resources', true);
  return msg('watchResourcesStarted', 'Adapting new and changed resources on this page.');
});
onClick('#stop-resources', async () => {
  await callCurrentPage(await currentPage(), 'stopResources');
  enable('#stop-resources', false);
  return msg('watchResourcesStopped', 'Stopped adapting new resources. Existing adapted resources stay in place.');
}, false);

/** Show what is already happening in the current page. Looking adds nothing to it. */
async function refreshWatch() {
  try {
    const page = await currentPage();
    const persisted = Boolean((await readSites())[page.origin] && await api.permissions?.contains?.({ origins: [sitePattern(page.origin)] }));
    enable('#disable-site', persisted);
    const { links, resources } = await callPage(page.id, 'watching') ?? {};
    enable('#stop-links', links?.watching);
    enable('#stop-resources', resources?.watching);
    const t = await helperMessages;
    const show = (text, error) => { status.textContent = text + (error ? `\n${t.message(error)}` : ''); };
    if (links?.watching) {
      document.querySelector('#viewer').value = links.viewer;
      show(msg('watchingSummary', `Adapting new links on this page. Adapted ${links.adapted} links.`, links.adapted), links.error);
    } else if (resources?.watching) {
      show(msg('watchingResourcesSummary', `Adapting new resources on this page. Adapted ${resources.adapted} resource references.`, resources.adapted), resources.error);
    }
  } catch { for (const name of ['#stop-links', '#stop-resources', '#disable-site']) enable(name, false); }
}
if (!api.runtime.getManifest().permissions.includes('nativeMessaging')) {
  enable('#settings', false);
  status.textContent = msg('safariHint', 'Use the browser viewer for public/inline content, or copy a website connection URL for local/private content. Native launch requires containing app integration in Safari.');
}
refreshWatch();
