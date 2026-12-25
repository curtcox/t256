import { parseUri } from '../../implementations/ecmascript/uri.mjs';
import { isTrustedPage } from './addresses.mjs';
import { spec } from './spec.mjs';

// Browser compatibility alias only; the RFC parser remains t256-only.
export const browserScheme = spec.uri.browser_scheme;
const alias = `${browserScheme}:`, prefix = `${spec.uri.scheme}:`;
const startsWith = (value, start) => value.slice(0, start.length).toLowerCase() === start;

/** Whether text claims to be a t256 URI. parseUri then says whether it is a valid one. */
export function hasScheme(value) {
  return startsWith(value, prefix);
}

/** Parse a CID with an optional suffix, or a full t256 URI. */
export function parseIdentifier(value) {
  return parseUri(hasScheme(value) ? value : prefix + value);
}

export function parseBrowserUri(value) {
  if (typeof value !== 'string') throw new TypeError('Expected a t256 URI or browser-compatible link');
  return parseUri(startsWith(value, alias) ? prefix + value.slice(alias.length) : value);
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
  if (!isTrustedPage(url)) throw new TypeError('Browser links need HTTPS or a local desktop helper page');
  url.search = ''; url.hash = 'uri=%s';
  return url.href;
}
