// Load a page's t256 images, media, captions and stylesheets, and open its links, through a granted helper connection.
import { hasScheme } from '../../web/protocol-handler.mjs';
import { T256Client } from '../../web/loader.mjs';
import { parseUri } from '../../../implementations/ecmascript/uri.mjs';
import { collectRoots, pageResult, skippedFrames, startWatch, stopWatch, watchChanges } from './changes.mjs';

// Which attributes of which elements hold references.
const REFERENCES = {
  A: ['href'], LINK: ['href'], IMG: ['src', 'srcset'], SOURCE: ['src', 'srcset'], VIDEO: ['src', 'poster'], AUDIO: ['src'], TRACK: ['src'],
};
const SELECTOR = Object.entries(REFERENCES).flatMap(([tag, names]) => names.map(name => `${tag}[${name}]`)).join().toLowerCase()
  .replace('link[href]', 'link[rel="stylesheet"][href]');
const ATTRIBUTES = [...new Set(Object.values(REFERENCES).flat())];
const WHITESPACE = ' \t\n\r\f';

/** Rewrite each complete candidate URL of a srcset, never a CID inside a data URL or a descriptor. */
async function rewriteSrcset(value, replace) {
  let output = '', position = 0;
  const take = (from, accepts) => {
    while (position < value.length && accepts(value[position])) position++;
    return value.slice(from, position);
  };
  // HTML candidate boundaries allow commas inside URLs.
  while (position < value.length) {
    output += take(position, char => (WHITESPACE + ',').includes(char));
    const token = take(position, char => !WHITESPACE.includes(char));
    const candidate = token.replace(/,+$/, '');
    output += hasScheme(candidate) ? await replace(candidate) : candidate;
    output += token.slice(candidate.length);
    if (candidate !== token) continue;
    let depth = 0, ended = false;
    output += take(position, char => {
      if (ended) return false;
      if (char === '(') depth++;
      else if (char === ')') depth = Math.max(0, depth - 1);
      else if (char === ',' && depth === 0) ended = true;
      return true;
    });
  }
  return output;
}

const mentionsIdentifier = (element, attribute) => {
  const value = element.getAttribute(attribute)?.trim() ?? '';
  return attribute === 'srcset' ? value.split(/[\s,]+/).some(hasScheme) : hasScheme(value);
};

const playerOf = element => (['AUDIO', 'VIDEO', 'SOURCE', 'TRACK'].includes(element.tagName) ? element.closest('audio,video') : null);

/** Set what an element needs to use a helper address: links leak nothing, and other loads are anonymous. */
function allowSource(element) {
  if (element.tagName === 'A') element.rel = 'noopener noreferrer';
  else for (const loader of [element, playerOf(element)]) if (loader) loader.crossOrigin = 'anonymous';
}

function createAdapter(base, signal) {
  // The helper applies the size limit chosen in its settings.
  const client = new T256Client(base, { maxBytes: Infinity });
  const requests = new Map();
  const lookup = async value => {
    const { uri } = parseUri(value);
    try { return await client.resolve(uri, { signal }); }
    catch (error) {
      if (!signal?.aborted && error?.name === 'TypeError') {
        throw new Error('Could not reach the local desktop helper; check that it is running, page CSP allows 127.0.0.1, and local-network access is permitted');
      }
      if (error.failures?.length) throw new Error(error.message + error.failures.map(failure => `\n${failure.provider}: ${failure.reason}`).join(''));
      throw error;
    }
  };
  const resolve = value => {
    if (!requests.has(value)) {
      const work = lookup(value).catch(error => {
        // Evict failed/aborted lookups so retries or newly enabled providers can succeed later.
        if (requests.get(value) === work) requests.delete(value);
        throw error;
      });
      requests.set(value, work);
    }
    return requests.get(value);
  };
  const replacement = async (element, attribute, original, onError) => {
    if (attribute === 'srcset') {
      return rewriteSrcset(original, async candidate => {
        try { return (await resolve(candidate)).url; }
        catch (error) { onError(error); return candidate; }
      });
    }
    const { url, parsed } = await resolve(original.trim());
    return element.tagName === 'A' ? `${client.base}/view/${parsed.cid}${parsed.suffix}` : url;
  };
  // Never mutate after teardown.
  const live = element => !signal?.aborted && element.isConnected;
  /** Adapt one attribute, unless the page changes it meanwhile. Returns whether it did. */
  const adaptAttribute = async (element, attribute, onError) => {
    const original = element.getAttribute(attribute);
    let value;
    try { value = await replacement(element, attribute, original, onError); }
    catch (error) {
      if (!signal?.aborted) onError(error);
      return false;
    }
    if (!live(element) || value === original || element.getAttribute(attribute) !== original) return false;
    allowSource(element);
    element.setAttribute(attribute, value);
    return true;
  };
  return {
    async adapt(element, { media, onError }) {
      if (element.tagName === 'LINK' && element.rel !== 'stylesheet') return 0;
      let adapted = 0;
      for (const attribute of REFERENCES[element.tagName] ?? []) {
        if (!live(element) || !mentionsIdentifier(element, attribute) || !await adaptAttribute(element, attribute, onError)) continue;
        adapted++;
        if (attribute === 'src' && element.tagName !== 'TRACK' && playerOf(element)) media.add(playerOf(element));
      }
      return adapted;
    },
    dispose() { requests.clear(); client.dispose(); },
  };
}

/** Adapt the references in the page now. */
export async function adaptPage(base) {
  const adapter = createAdapter(base);
  const failures = new Set(), media = new Set();
  let adapted = 0, inaccessibleFrames = 0;
  const onCsp = event => {
    const blocked = String(event?.blockedURI ?? '');
    if (!blocked || blocked.includes('127.0.0.1') || blocked === 'inline') failures.add('Blocked by page Content Security Policy');
  };
  document.addEventListener?.('securitypolicyviolation', onCsp);
  try {
    for (const root of collectRoots(document, () => { inaccessibleFrames++; })) {
      for (const element of root.querySelectorAll(SELECTOR)) {
        adapted += await adapter.adapt(element, { media, onError: error => failures.add(error.message) });
      }
    }
    for (const element of media) element.load();
  } finally {
    document.removeEventListener?.('securitypolicyviolation', onCsp);
    adapter.dispose();
  }
  return pageResult(adapted, failures, inaccessibleFrames);
}

export const stopResources = () => stopWatch('resources');

/** What a media element would load, to reload it only after that changed. */
const mediaSignature = element => [element, ...element.querySelectorAll('source[src]')].map(item => item.getAttribute('src') ?? '').join('\0');

/** Adapt the references in the page, and new or changed ones until stopped or the page is left. */
export function watchResources(base) {
  const controller = new AbortController();
  const adapter = createAdapter(base, controller.signal);
  stopResources();
  const inFlight = new WeakSet(), signatures = new WeakMap();
  let running = false, adapted = 0, failed = 0, inaccessibleFrames = 0, lastError;
  // Never expose the helper bearer capability URL in summary state.
  const summary = () => ({ watching: !changes.stopped, adapted, failed, ...(inaccessibleFrames && { inaccessibleFrames }), ...(lastError && { error: lastError }) });
  const candidates = root => {
    const found = new Set(root.nodeType === 1 && root.matches(SELECTOR) ? [root] : []);
    for (const part of collectRoots(root, () => { lastError = skippedFrames(++inaccessibleFrames); })) {
      if (part !== root) changes.observe(part);
      for (const element of part.querySelectorAll?.(SELECTOR) ?? []) found.add(element);
    }
    return found;
  };
  const nextBatch = () => {
    const batch = [];
    for (let root = changes.take(); root; root = batch.length < 100 ? changes.take() : undefined) {
      for (const element of candidates(root)) {
        if (inFlight.has(element)) continue;
        inFlight.add(element); batch.push(element);
      }
    }
    return batch;
  };
  const process = async () => {
    if (running || changes.stopped) return;
    running = true;
    const media = new Set();
    await Promise.all(nextBatch().map(async element => {
      try { adapted += await adapter.adapt(element, { media, onError: error => { failed++; lastError = error.message; } }); }
      finally { inFlight.delete(element); }
    }));
    running = false;
    if (changes.stopped) return;
    for (const element of media) {
      const signature = mediaSignature(element);
      if (!element.isConnected || signatures.get(element) === signature) continue;
      signatures.set(element, signature);
      element.load();
    }
    if (changes.waiting) changes.schedule();
  };
  const changes = watchChanges({ attributes: ATTRIBUTES, matters: mentionsIdentifier, process, onLeave: stopResources });
  startWatch('resources', {
    summary,
    stop() {
      changes.stop(); adapter.dispose();
      controller.abort(new DOMException('Resource watching stopped', 'AbortError'));
    },
  });
  changes.observe(document);
  changes.enqueue(document);
  return summary();
}
