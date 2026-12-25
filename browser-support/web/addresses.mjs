// Which addresses are accepted for what, in the pages, the loader and the extension.

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** Whether links may be sent to this page: HTTPS, or HTTP on this computer, and no credentials. */
export function isTrustedPage(url) {
  return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.includes(url.hostname)));
}

/** The connection URL copied from the helper, http://127.0.0.1:PORT/s/CAPABILITY, or an error. */
export function connectionBase(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || !/^\/s\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search || url.hash) {
    throw new TypeError('Use the loopback connection URL supplied by the desktop helper');
  }
  return url.href;
}
