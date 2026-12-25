// Finding what to adapt in a page: all of it once, or its changes while the person keeps adapting on.

/** Reported when a page holds frames that cannot be read. */
export const skippedFrames = count => `Skipped ${count} inaccessible or cross-origin frame(s)`;

/** What adapting a page once did: a count, and each distinct problem. */
export function pageResult(adapted, failures, inaccessibleFrames) {
  const problems = [...new Set([...failures, ...(inaccessibleFrames ? [skippedFrames(inaccessibleFrames)] : [])])];
  return { adapted, ...(inaccessibleFrames && { inaccessibleFrames }), ...(problems.length && { error: problems.join('\n') }) };
}

/** The document inside a frame element, or null when the browser does not allow reading it. */
export function frameDocument(element) {
  try { return element.contentDocument?.documentElement ? element.contentDocument : null; }
  catch { return null; }
}
export const isFrame = element => element.tagName === 'IFRAME' || element.tagName === 'FRAME';

/** A root with every open shadow root and readable frame below it. */
export function collectRoots(root, onInaccessibleFrame) {
  const roots = new Set([root]);
  for (const current of roots) {
    if (typeof current.querySelectorAll !== 'function') continue;
    for (const element of current.querySelectorAll('*')) {
      if (element.shadowRoot) roots.add(element.shadowRoot);
      if (!isFrame(element)) continue;
      const inner = frameDocument(element);
      if (inner) roots.add(inner);
      else onInaccessibleFrame();
    }
  }
  return [...roots];
}

/**
 * Queue the changed parts of a page. `process` runs in a later task and takes parts with `take`.
 * An attribute change counts when `matters(element, attribute)` says so, which leaves out our own.
 */
export function watchChanges({ attributes, matters, process, onLeave }) {
  const roots = new Set(), observed = new WeakSet();
  let timer, stopped = false;
  const schedule = () => { if (!stopped) timer ??= setTimeout(() => { timer = undefined; process(); }, 0); };
  const enqueue = node => {
    if (stopped || !node?.isConnected || ![1, 9, 11].includes(node.nodeType) || roots.has(document)) return;
    roots.add(node);
    // Collapse a burst of additions to one scan instead of retaining many roots.
    if (roots.size > 256) { roots.clear(); roots.add(document); }
    schedule();
  };
  const observer = new MutationObserver(records => {
    if (records.length > 256) { enqueue(document); return; }
    for (const record of records) {
      if (record.type === 'attributes') {
        if (matters(record.target, record.attributeName)) enqueue(record.target);
      } else if (record.addedNodes.length > 256) enqueue(record.target);
      else for (const node of record.addedNodes) {
        enqueue(node);
        if (roots.has(document)) return;
      }
    }
  });
  /** Watch a document or shadow root. Returns false if it is watched already. */
  const observe = root => {
    if (observed.has(root)) return false;
    observed.add(root);
    try { observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: attributes }); }
    catch { /* Detached or inaccessible root. */ }
    return true;
  };
  window.addEventListener('pagehide', onLeave);
  return {
    enqueue, observe, schedule,
    get stopped() { return stopped; },
    get waiting() { return roots.size > 0; },
    take() {
      for (const root of roots) {
        roots.delete(root);
        if (root.isConnected) return root;
      }
      return undefined;
    },
    stop() {
      stopped = true; observer.disconnect(); clearTimeout(timer); roots.clear();
      window.removeEventListener('pagehide', onLeave);
    },
  };
}

// The page script can be injected again. It must find, and be able to stop, what an earlier copy started.
const active = globalThis.t256Watching ??= {};

export function startWatch(kind, watch) { active[kind] = watch; }
export function stopWatch(kind) {
  const watch = active[kind];
  if (!watch) return false;
  watch.stop(); delete active[kind];
  return true;
}
export const watchSummary = kind => active[kind]?.summary() ?? { watching: false };
