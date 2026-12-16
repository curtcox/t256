// Runs only after the user selects a page adaptation action (activeTab).
globalThis.t256AdaptAnchor = (element, destination) => {
  const value = element.getAttribute('href')?.trim();
  if (!value || !/^t256:/i.test(value)) return false;
  element.href = globalThis.t256ViewerUrl(destination, value);
  element.relList.add('noopener', 'noreferrer');
  return true;
};
globalThis.t256CollectRoots = (root, { onInaccessibleFrame } = {}) => {
  const roots = [];
  const visited = new Set();
  const queue = [root];
  while (queue.length) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    roots.push(current);
    if (typeof current.querySelectorAll !== 'function') continue;
    for (const element of current.querySelectorAll('*')) {
      if (element.shadowRoot && !visited.has(element.shadowRoot)) queue.push(element.shadowRoot);
      if (element.tagName === 'IFRAME' || element.tagName === 'FRAME') {
        let frameDoc = null;
        try { frameDoc = element.contentDocument; }
        catch { frameDoc = null; }
        if (frameDoc && frameDoc.documentElement) {
          if (!visited.has(frameDoc)) queue.push(frameDoc);
        } else {
          onInaccessibleFrame?.(element);
        }
      }
    }
  }
  return roots;
};
globalThis.t256AdaptLinks = destination => {
  // Validate the destination even if this page has no matching links.
  globalThis.t256ViewerUrl(destination, 't256:AAAAAAAA');
  const failures = new Set(); let adapted = 0; let inaccessibleFrames = 0;
  for (const root of globalThis.t256CollectRoots(document, { onInaccessibleFrame: () => { inaccessibleFrames++; } })) {
    for (const element of root.querySelectorAll('a[href]')) {
      try {
        if (globalThis.t256AdaptAnchor(element, destination)) adapted++;
      } catch (error) { failures.add(error.message); }
    }
  }
  if (inaccessibleFrames) failures.add(`Skipped ${inaccessibleFrames} inaccessible or cross-origin frame(s)`);
  const result = { adapted, ...(inaccessibleFrames ? { inaccessibleFrames } : {}) };
  return failures.size ? { ...result, error: [...failures].join('\n') } : result;
};
globalThis.t256ValidateConnection = base => {
  const connection = new URL(base);
  if (connection.protocol !== 'http:' || connection.hostname !== '127.0.0.1' || connection.username || connection.password || connection.search || connection.hash || !/^\/s\/[A-Za-z0-9_-]+$/.test(connection.pathname)) {
    throw new Error('Invalid helper connection URL');
  }
  return connection.href;
};
globalThis.t256ResourceSelector = 'img[src],img[srcset],source[src],source[srcset],audio[src],video[src],video[poster],track[src],a[href],link[rel="stylesheet"][href]';
globalThis.t256CreateResourceAdapter = (rawBase, { signal } = {}) => {
  const base = globalThis.t256ValidateConnection(rawBase);
  const requests = new Map();
  const retrieve = async value => {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(20000);
    const combined = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : (signal ?? timeout);
    let response;
    try {
      response = await fetch(`${base}/resolve?uri=${encodeURIComponent(value)}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: combined });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error?.name === 'TypeError') {
        throw new Error('Could not reach the local desktop helper; check that it is running, page CSP allows 127.0.0.1, and local-network access is permitted');
      }
      throw error;
    }
    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      const summary = typeof details?.error === 'string' ? details.error : `Provider access or retrieval failed (HTTP ${response.status})`;
      throw new Error(summary + (Array.isArray(details?.failures) ? details.failures.map(failure => `\n${failure.provider}: ${failure.reason}`).join('') : ''));
    }
    const result = await response.json();
    if (!/^t256:[A-Za-z0-9_-]+(?:\.[A-Za-z0-9]+)*$/i.test(result.uri)) throw new Error('Invalid resolved URI');
    const expected = value.replace(/^t256:/i, 't256:').replace(/\..*$/, suffix => suffix.toLowerCase());
    if (result.uri !== expected) throw new Error('Resolver returned a different identifier');
    return result;
  };
  const resolve = value => {
    if (!requests.has(value)) {
      const work = retrieve(value).catch(error => {
        // Evict failed/aborted lookups so retries or newly enabled providers can succeed later.
        if (requests.get(value) === work) requests.delete(value);
        throw error;
      });
      requests.set(value, work);
    }
    return requests.get(value);
  };
  const resource = async value => `${base}/resource/${(await resolve(value)).uri.slice(5)}`;
  const rewriteSrcset = async (value, onError) => {
    let output = '', position = 0;
    const whitespace = ' \t\n\r\f';
    // HTML candidate boundaries allow commas inside URLs; only rewrite complete
    // URL tokens, never matching a CID inside a data URL or a descriptor.
    while (position < value.length) {
      let start = position;
      while (position < value.length && (whitespace + ',').includes(value[position])) position++;
      output += value.slice(start, position); start = position;
      while (position < value.length && !whitespace.includes(value[position])) position++;
      let end = position;
      while (end > start && value[end - 1] === ',') end--;
      const candidate = value.slice(start, end);
      try { output += /^t256:/i.test(candidate) ? await resource(candidate) : candidate; }
      catch (error) { onError(error); output += candidate; }
      output += value.slice(end, position);
      if (end !== position) continue;
      start = position; let depth = 0;
      while (position < value.length) {
        const char = value[position++];
        if (char === '(') depth++;
        else if (char === ')') depth = Math.max(0, depth - 1);
        else if (char === ',' && depth === 0) break;
      }
      output += value.slice(start, position);
    }
    return output;
  };
  const adaptElement = async (element, { media = new Set(), onError = () => {} } = {}) => {
    if (!element?.isConnected || element.nodeType !== 1) return 0;
    if (element.tagName === 'LINK' && element.rel !== 'stylesheet') return 0;
    const attributes = { A: ['href'], LINK: ['href'], VIDEO: ['src', 'poster'], IMG: ['src', 'srcset'], SOURCE: ['src', 'srcset'], AUDIO: ['src'], TRACK: ['src'] }[element.tagName];
    if (!attributes) return 0;
    let adapted = 0;
    for (const attribute of attributes) {
      if (signal?.aborted || !element.isConnected) break;
      const original = element.getAttribute(attribute);
      if (original === null) continue;
      const value = original.trim();
      if (attribute !== 'srcset' && !/^t256:/i.test(value)) continue;
      if (attribute === 'srcset' && !/t256:/i.test(original)) continue;
      try {
        const replacement = attribute === 'srcset' ? await rewriteSrcset(original, onError) : element.tagName === 'A' ? `${base}/view/${(await resolve(value)).uri.slice(5)}` : await resource(value);
        // Preserve page edits made while retrieval was in flight and never mutate after teardown.
        if (signal?.aborted || !element.isConnected || replacement === original || element.getAttribute(attribute) !== original) continue;
        if (element.tagName === 'A') element.rel = 'noopener noreferrer';
        else element.crossOrigin = 'anonymous';
        if (['SOURCE', 'TRACK'].includes(element.tagName)) {
          const parent = element.closest('audio,video'); if (parent) parent.crossOrigin = 'anonymous';
        }
        element.setAttribute(attribute, replacement); adapted++;
        if (attribute === 'src' && ['AUDIO', 'VIDEO', 'SOURCE'].includes(element.tagName)) {
          const parent = element.closest('audio,video'); if (parent) media.add(parent);
        }
      } catch (error) {
        if (!signal?.aborted) onError(error);
      }
    }
    return adapted;
  };
  return { adaptElement, clear: () => requests.clear() };
};
globalThis.t256AdaptPage = async base => {
  const failures = new Set();
  const media = new Set();
  let adapted = 0;
  let inaccessibleFrames = 0;
  const onCsp = event => {
    const blocked = String(event?.blockedURI ?? '');
    if (!blocked || blocked.includes('127.0.0.1') || blocked === 'inline') {
      failures.add('Blocked by page Content Security Policy');
    }
  };
  document.addEventListener?.('securitypolicyviolation', onCsp);
  const adapter = globalThis.t256CreateResourceAdapter(base);
  try {
    for (const root of globalThis.t256CollectRoots(document, { onInaccessibleFrame: () => { inaccessibleFrames++; } })) {
      for (const element of root.querySelectorAll(globalThis.t256ResourceSelector)) {
        adapted += await adapter.adaptElement(element, { media, onError: error => failures.add(error.message) });
      }
    }
    for (const element of media) element.load();
  } finally {
    document.removeEventListener?.('securitypolicyviolation', onCsp);
    adapter.clear();
  }
  if (inaccessibleFrames) failures.add(`Skipped ${inaccessibleFrames} inaccessible or cross-origin frame(s)`);
  const result = { adapted, ...(inaccessibleFrames ? { inaccessibleFrames } : {}) };
  return failures.size ? { ...result, error: [...failures].join('\n') } : result;
};
// Opt-in ordered execution for inert application/t256 declarations (classic scripts verified as blobs,
// module dependency maps resolved before modules). Never runs automatically during t256AdaptPage.
globalThis.t256HydrateScripts = async (rawBase, { nonce } = {}) => {
  const base = globalThis.t256ValidateConnection(rawBase);
  const failures = new Set();
  let executed = 0;
  let importMaps = 0;
  const loadElement = (element, message) => new Promise((resolve, reject) => {
    let cspDirective = null;
    const onCsp = event => { if (!cspDirective && event?.effectiveDirective) cspDirective = event.effectiveDirective; };
    const cleanup = () => {
      element.removeEventListener('load', onLoad);
      element.removeEventListener('error', onError);
      document.removeEventListener?.('securitypolicyviolation', onCsp);
    };
    const onLoad = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error(cspDirective ? `${message} (blocked by CSP ${cspDirective})` : message)); };
    element.addEventListener('load', onLoad, { once: true });
    element.addEventListener('error', onError, { once: true });
    document.addEventListener?.('securitypolicyviolation', onCsp);
    document.head.append(element);
  });
  const resolveJs = async rawUri => {
    const parsed = globalThis.t256URI.parseUri(rawUri);
    const res = await fetch(`${base}/resolve?uri=${encodeURIComponent(parsed.uri)}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Provider access or retrieval failed (HTTP ${res.status})`);
    const details = await res.json();
    if (details.uri !== parsed.uri || details.length !== parsed.length) throw new Error('Resolver returned a different identifier');
    if (details.type !== 'text/javascript') throw new TypeError('A script URI needs a .js or .mjs suffix');
    return { parsed, url: `${base}/resource/${parsed.cid}${parsed.suffix}` };
  };
  for (const mapEl of document.querySelectorAll('script[type="application/t256-importmap"]')) {
    if (mapEl.dataset.t256Hydrated === 'true') continue;
    try {
      const parsedMap = JSON.parse(mapEl.textContent ?? '');
      if (!parsedMap?.imports || typeof parsedMap.imports !== 'object' || Array.isArray(parsedMap.imports)) {
        throw new TypeError('application/t256-importmap must contain an imports object');
      }
      const entries = await Promise.all(Object.entries(parsedMap.imports).map(async ([spec, uri]) => [spec, (await resolveJs(uri)).url]));
      const script = document.createElement('script');
      script.type = 'importmap';
      const effectiveNonce = nonce || mapEl.nonce || undefined;
      if (effectiveNonce) script.nonce = effectiveNonce;
      script.textContent = JSON.stringify({ imports: Object.fromEntries(entries) });
      document.head.append(script);
      mapEl.dataset.t256Hydrated = 'true';
      importMaps++;
    } catch (error) { failures.add(error.message); }
  }
  for (const placeholder of document.querySelectorAll('script[type="application/t256"][data-t256-src]')) {
    if (placeholder.dataset.t256Hydrated === 'true') continue;
    const rawUri = placeholder.dataset.t256Src;
    const isModule = placeholder.dataset.t256Module === 'true';
    let blobUrl = null;
    try {
      const { parsed, url } = await resolveJs(rawUri);
      const script = document.createElement('script');
      const effectiveNonce = nonce || placeholder.nonce || undefined;
      if (effectiveNonce) script.nonce = effectiveNonce;
      if (isModule) {
        script.type = 'module';
        script.crossOrigin = 'anonymous';
        script.src = url;
      } else {
        let bytes = parsed.inline;
        if (bytes === null) {
          const rawRes = await fetch(`${base}/raw/${parsed.cid}${parsed.suffix}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000) });
          if (!rawRes.ok) throw new Error(`Provider access or retrieval failed (HTTP ${rawRes.status})`);
          bytes = await globalThis.t256URI.readVerified(rawRes, parsed);
        }
        blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
        script.async = false;
        script.src = blobUrl;
      }
      await loadElement(script, 'Script failed to load; check page CSP and module mappings');
      placeholder.dataset.t256Hydrated = 'true';
      executed++;
    } catch (error) {
      failures.add(error.message);
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
  }
  return failures.size ? { executed, importMaps, error: [...failures].join('\n') } : { executed, importMaps };
};
