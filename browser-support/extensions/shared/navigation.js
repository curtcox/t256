// Shared by the popup and its isolated content script; no retrieval happens here.
globalThis.t256ViewerUrl = (destination, value) => {
  const url = new URL(destination);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || url.protocol === 'http:' && loopback)) {
    throw new Error('Use an HTTPS viewer URL or a local resolver page, without credentials, query or fragment');
  }
  const uri = globalThis.t256URI.parseUri(value).uri;
  url.hash = `uri=${encodeURIComponent(uri)}`;
  return url.href;
};
globalThis.t256ValidateTabUrl = rawUrl => {
  if (!rawUrl || typeof rawUrl !== 'string') throw new Error('Protected browser page cannot be modified by extensions');
  let parsed;
  try { parsed = new URL(rawUrl); }
  catch { throw new Error('Protected browser page cannot be modified by extensions'); }
  const protectedSchemes = new Set(['chrome:', 'edge:', 'brave:', 'opera:', 'about:', 'view-source:', 'devtools:', 'chrome-extension:', 'moz-extension:', 'safari-web-extension:']);
  if (protectedSchemes.has(parsed.protocol)) throw new Error('Protected browser page cannot be modified by extensions');
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Use this on an HTTP(S) page');
  const host = parsed.hostname.toLowerCase();
  if (host === 'chromewebstore.google.com' || host === 'addons.mozilla.org' || (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))) {
    throw new Error('Protected browser page cannot be modified by extensions');
  }
  return parsed.origin;
};
