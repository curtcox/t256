import { api } from './api.mjs';

const PROTECTED = 'Protected browser page cannot be modified by extensions';
const PROTECTED_SCHEMES = new Set(['chrome:', 'edge:', 'brave:', 'opera:', 'about:', 'view-source:', 'devtools:', 'chrome-extension:', 'moz-extension:', 'safari-web-extension:']);
const PROTECTED_HOSTS = new Set(['chromewebstore.google.com', 'addons.mozilla.org']);

/** The origin of a tab whose page can be adapted, or an error that says why it cannot. */
export function tabOrigin(address) {
  let url;
  try { url = new URL(address); }
  catch { throw new Error(PROTECTED); }
  if (PROTECTED_SCHEMES.has(url.protocol)) throw new Error(PROTECTED);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Use this on an HTTP(S) page');
  if (PROTECTED_HOSTS.has(url.hostname) || (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))) throw new Error(PROTECTED);
  return url.origin;
}

/** Call one of the functions in page.mjs, if that script is in the tab. */
export async function callPage(tabId, name, ...args) {
  const results = await api.scripting.executeScript({
    target: { tabId }, func: (name, args) => globalThis.t256Page?.[name](...args), args: [name, args],
  });
  return results?.[0]?.result;
}

/** Put page.mjs in the tab, then call one of its functions. */
export async function runInPage(tabId, name, ...args) {
  await api.scripting.executeScript({ target: { tabId }, files: ['page.js'] });
  return callPage(tabId, name, ...args);
}
