import { parseUri } from '../../implementations/ecmascript/uri.mjs';
import { spec } from './spec.mjs';

// Browser compatibility alias only; the RFC parser remains t256-only.
export const browserScheme = spec.uri.browser_scheme;
const alias = `${browserScheme}:`;

export function parseBrowserUri(value) {
  if (typeof value !== 'string') throw new TypeError('Expected a t256 URI or browser-compatible link');
  return parseUri(value.slice(0, alias.length).toLowerCase() === alias ? `${spec.uri.scheme}:${value.slice(alias.length)}` : value);
}

export function parseHandlerFragment(hash) {
  if (!hash || hash === '#') return null;
  const values = new URLSearchParams(hash.replace(/^#/, '')).getAll('uri');
  if (values.length !== 1) throw new TypeError('Expected one URI in the resolver link');
  // URLSearchParams decodes the handler transport once. URI escapes are invalid.
  return parseBrowserUri(values[0]);
}

export function handlerTemplate(pageUrl) {
  const url = new URL(pageUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === 'https:' || url.protocol === 'http:' && loopback)) {
    throw new TypeError('Browser links need HTTPS or a local desktop helper page');
  }
  url.search = ''; url.hash = 'uri=%s';
  return url.href;
}
