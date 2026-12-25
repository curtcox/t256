import { isTrustedPage } from '../../web/addresses.mjs';
import { parseUri } from '../../../implementations/ecmascript/uri.mjs';

/** The chosen viewer page as a URL, or an error. Nothing is retrieved. */
export function checkViewer(destination) {
  const url = new URL(destination);
  if (!isTrustedPage(url) || url.search || url.hash) {
    throw new Error('Use an HTTPS viewer URL or a local resolver page, without credentials, query or fragment');
  }
  return url;
}

/** The viewer's address for one URI, which it receives in the fragment. */
export function viewerUrl(destination, value) {
  const url = checkViewer(destination);
  url.hash = `uri=${encodeURIComponent(parseUri(value).uri)}`;
  return url.href;
}
