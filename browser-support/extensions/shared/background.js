if (typeof importScripts === 'function') importScripts('uri.js');
const api = globalThis.browser ?? chrome;
const msg = (key, english) => api.i18n?.getMessage?.(key) || english;
const native = async message => {
  const result = await api.runtime.sendNativeMessage('org.t256.helper', message);
  if (result?.error) {
    const details = Array.isArray(result.failures) ? result.failures.map(item => `\n${item.provider}: ${item.reason}`).join('') : '';
    const error = new Error(result.error + details);
    if (typeof result.code === 'string') error.code = result.code;
    error.failures = Array.isArray(result.failures) ? result.failures : [];
    throw error;
  }
  return result;
};
async function openNative(message) {
  const payload = message.action === 'open' || message.action === 'settings' ? { destination: 'extension', ...message } : message;
  const result = await native(payload);
  const url = new URL(result.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Invalid helper address');
  if (result.destination !== 'browser') {
    try { await api.tabs.create({ url: result.url }); }
    catch {
      const error = new Error('Browser launch was blocked or no default browser is available');
      error.code = 'browser_launch_blocked';
      throw error;
    }
  }
}
api.runtime.onInstalled.addListener(() => {
  if (!api.runtime.getManifest().permissions.includes('nativeMessaging')) return;
  api.contextMenus.create({ id: 'open-t256', title: msg('contextMenuOpen', 'Open with t256'), contexts: ['link', 'selection'] });
});
api.contextMenus.onClicked.addListener(info => {
  const uri = (info.linkUrl ?? info.selectionText ?? '').trim();
  if (!/^t256:[A-Za-z0-9_-]+(?:\.[A-Za-z0-9]+)*$/i.test(uri)) return;
  openNative({ action: 'open', uri }).catch(error => console.warn(error.message));
});
if (api.omnibox) {
  const inputUri = text => {
    const value = text.trim();
    return globalThis.t256URI.parseUri(/^t256:/i.test(value) ? value : `t256:${value}`).uri;
  };
  const hint = description => api.omnibox.setDefaultSuggestion({ description });
  api.omnibox.onInputStarted.addListener(() => hint(msg('omniboxStart', 'Enter a CID or a full t256 URI to open verified content')));
  api.omnibox.onInputChanged.addListener((text, suggest) => {
    try { inputUri(text); hint(msg('omniboxValid', 'Open verified content with your desktop helper')); }
    catch { hint(msg('omniboxInvalid', 'Enter a valid CID or t256 URI, optionally followed by a file suffix')); }
    suggest([]);
  });
  api.omnibox.onInputEntered.addListener(text => {
    let uri;
    try { uri = inputUri(text); }
    catch { hint(msg('omniboxInvalid', 'Enter a valid CID or t256 URI, optionally followed by a file suffix')); return; }
    openNative({ action: 'open', uri }).catch(error => console.warn(error.message));
  });
}
api.runtime.onMessage.addListener((message, sender, reply) => {
  // Only extension-owned pages (popup or extension viewer tabs) can launch the helper or ask for website connections.
  const extensionOrigin = typeof api.runtime.getURL === 'function' ? api.runtime.getURL('') : null;
  const fromExtensionPage = !sender.tab || (extensionOrigin && typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin));
  if (sender.id !== api.runtime.id || !fromExtensionPage) return false;
  const action = message?.action;
  if (!['open', 'settings', 'connection'].includes(action)) return false;
  const work = action === 'connection' ? native({ action, origin: message.origin }) : openNative({ action, uri: message.uri });
  work.then(value => reply(value ?? { ok: true }), error => reply({ error: error.message }));
  return true;
});
const PERSISTED_SITES_KEY = 't256.persistedSites.v1';
const validPersistedViewer = value => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) return null;
    return url.href;
  } catch { return null; }
};
api.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
  if (changeInfo?.status !== 'complete' || !tab?.url || !api.storage?.local || !api.permissions?.contains || !api.scripting?.executeScript) return;
  let origin;
  try {
    const url = new URL(tab.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    origin = url.origin;
  } catch { return; }
  (async () => {
    const data = await api.storage.local.get(PERSISTED_SITES_KEY);
    const sites = data?.[PERSISTED_SITES_KEY];
    const entry = sites && typeof sites === 'object' ? sites[origin] : null;
    if (!entry || entry.mode !== 'links') return;
    const viewer = validPersistedViewer(entry.viewer);
    const pattern = `${origin}/*`;
    const allowed = viewer ? await api.permissions.contains({ origins: [pattern] }) : false;
    if (!allowed) {
      // Permission was revoked or viewer is invalid: clean up stale persistence and do nothing.
      const next = { ...sites };
      delete next[origin];
      await api.storage.local.set({ [PERSISTED_SITES_KEY]: next });
      return;
    }
    await api.scripting.executeScript({ target: { tabId }, files: ['uri.js', 'navigation.js', 'content.js', 'watch-links.js'] });
    await api.scripting.executeScript({ target: { tabId }, func: value => globalThis.t256WatchLinks(value), args: [viewer] });
  })().catch(() => {});
});
