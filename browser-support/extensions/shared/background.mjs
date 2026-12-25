import { parseIdentifier } from '../../web/protocol-handler.mjs';
import { spec } from '../../web/spec.mjs';
import { parseUri } from '../../../implementations/ecmascript/uri.mjs';
import { api, msg } from './api.mjs';
import { readSites, saveSite, sitePattern } from './sites.mjs';
import { runInPage } from './tabs.mjs';
import { checkViewer } from './viewer.mjs';

async function native(message) {
  const result = await api.runtime.sendNativeMessage('org.t256.helper', message);
  if (result?.error) {
    const failures = Array.isArray(result.failures) ? result.failures : [];
    const error = new Error(result.error + failures.map(item => `\n${item.provider}: ${item.reason}`).join(''));
    if (typeof result.code === 'string') error.code = result.code;
    error.failures = failures;
    throw error;
  }
  return result;
}
async function openNative(message) {
  const result = await native({ destination: 'extension', ...message });
  const url = new URL(result.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Invalid helper address');
  if (result.destination !== 'browser') {
    try { await api.tabs.create({ url: result.url }); }
    catch {
      const code = 'browser_launch_blocked';
      throw Object.assign(new Error(spec.failures.client[code].message), { code });
    }
  }
}
const open = uri => openNative({ action: 'open', uri }).catch(error => console.warn(error.message));

api.runtime.onInstalled.addListener(() => {
  if (!api.runtime.getManifest().permissions.includes('nativeMessaging')) return;
  api.contextMenus.create({ id: 'open-t256', title: msg('contextMenuOpen', 'Open with t256'), contexts: ['link', 'selection'] });
});
api.contextMenus.onClicked.addListener(info => {
  let uri;
  try { ({ uri } = parseUri((info.linkUrl ?? info.selectionText ?? '').trim())); }
  catch { return; }
  open(uri);
});

if (api.omnibox) {
  const hint = description => api.omnibox.setDefaultSuggestion({ description });
  const identify = text => {
    try { return parseIdentifier(text.trim()).uri; }
    catch { hint(msg('omniboxInvalid', 'Enter a valid CID or t256 URI, optionally followed by a file suffix')); return null; }
  };
  api.omnibox.onInputStarted.addListener(() => hint(msg('omniboxStart', 'Enter a CID or a full t256 URI to open verified content')));
  api.omnibox.onInputChanged.addListener((text, suggest) => {
    if (identify(text)) hint(msg('omniboxValid', 'Open verified content with your desktop helper'));
    suggest([]);
  });
  api.omnibox.onInputEntered.addListener(text => {
    const uri = identify(text);
    if (uri) open(uri);
  });
}

const ACTIONS = {
  open: ({ uri }) => openNative({ action: 'open', uri }),
  settings: () => openNative({ action: 'settings' }),
  connection: ({ origin }) => native({ action: 'connection', origin }),
};
api.runtime.onMessage.addListener((message, sender, reply) => {
  // Only extension-owned pages (popup or extension viewer tabs) can launch the helper or ask for website connections.
  const extensionOrigin = typeof api.runtime.getURL === 'function' ? api.runtime.getURL('') : null;
  const fromExtensionPage = !sender.tab || (extensionOrigin && typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin));
  if (sender.id !== api.runtime.id || !fromExtensionPage) return false;
  if (!Object.hasOwn(ACTIONS, message?.action)) return false;
  ACTIONS[message.action](message).then(value => reply(value ?? { ok: true }), error => reply({ error: error.message }));
  return true;
});

async function adaptPersistedSite(tabId, address) {
  const { origin, protocol } = new URL(address);
  if (protocol !== 'http:' && protocol !== 'https:') return;
  const entry = (await readSites())[origin];
  if (entry?.mode !== 'links') return;
  let viewer;
  try { viewer = checkViewer(entry.viewer).href; }
  catch { /* No longer a usable viewer. */ }
  if (!viewer || !await api.permissions.contains({ origins: [sitePattern(origin)] })) {
    // Permission was revoked or the viewer is invalid: forget the site and do nothing.
    await saveSite(origin);
    return;
  }
  await runInPage(tabId, 'watchLinks', viewer);
}
api.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
  if (changeInfo?.status !== 'complete' || !tab?.url || !api.storage?.local || !api.permissions?.contains || !api.scripting?.executeScript) return;
  adaptPersistedSite(tabId, tab.url).catch(() => {});
});
