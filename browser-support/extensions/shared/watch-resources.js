// Opt-in, current-document dynamic resource adaptation using a granted helper connection.
// Aborts in-flight retrievals and releases state on stop or pagehide.
globalThis.t256StopResources = () => {
  const state = globalThis.t256ResourceWatch;
  if (!state) return false;
  state.stop(); globalThis.t256ResourceWatch = undefined;
  return true;
};
globalThis.t256WatchResources = rawBase => {
  const base = globalThis.t256ValidateConnection(rawBase);
  globalThis.t256StopResources();
  const controller = new AbortController();
  const adapter = globalThis.t256CreateResourceAdapter(base, { signal: controller.signal });
  const roots = new Set();
  const observedRoots = new WeakSet();
  const inFlight = new WeakSet();
  const loadedMediaSignatures = new WeakMap();
  let timer, running = false, stopped = false, adapted = 0, failed = 0, inaccessibleFrames = 0, lastError;

  // Never expose the helper bearer capability URL in summary state.
  const summary = () => ({ watching: !stopped, adapted, failed, ...(inaccessibleFrames ? { inaccessibleFrames } : {}), ...(lastError ? { error: lastError } : {}) });
  const mediaSignature = element => {
    const sources = [...element.querySelectorAll('source[src]')].map(s => s.getAttribute('src') ?? '').join('\0');
    return `${element.getAttribute('src') ?? ''}\0${sources}`;
  };
  const observeRoot = root => {
    if (!root || observedRoots.has(root)) return;
    observedRoots.add(root);
    try { observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'href', 'poster'] }); }
    catch { /* Detached or inaccessible root. */ }
  };
  const schedule = () => { if (!stopped && !running && timer === undefined) timer = setTimeout(process, 0); };
  const enqueue = node => {
    if (stopped || !node?.isConnected || ![1, 9, 11].includes(node.nodeType) || roots.has(document)) return;
    roots.add(node);
    if (roots.size > 256) { roots.clear(); roots.add(document); }
    schedule();
  };
  const candidatesFrom = root => {
    const list = [];
    const seen = new Set();
    const add = el => { if (!seen.has(el)) { seen.add(el); list.push(el); } };
    if (root.nodeType === 1 && root.matches?.(globalThis.t256ResourceSelector)) add(root);
    const subRoots = typeof globalThis.t256CollectRoots === 'function'
      ? globalThis.t256CollectRoots(root, {
        onInaccessibleFrame: () => {
          inaccessibleFrames++;
          lastError = `Skipped ${inaccessibleFrames} inaccessible or cross-origin frame(s)`;
        },
      })
      : [root];
    for (const sub of subRoots) {
      if (sub !== root) observeRoot(sub);
      if (typeof sub.querySelectorAll === 'function') {
        for (const element of sub.querySelectorAll(globalThis.t256ResourceSelector)) add(element);
      }
    }
    return list;
  };
  async function process() {
    timer = undefined;
    if (stopped || running) return;
    running = true;
    try {
      const batch = [];
      while (roots.size && batch.length < 100 && !stopped) {
        const root = roots.values().next().value;
        roots.delete(root);
        if (!root.isConnected) continue;
        for (const element of candidatesFrom(root)) {
          if (!inFlight.has(element)) {
            inFlight.add(element);
            batch.push(element);
          }
          if (batch.length >= 100) break;
        }
      }
      const media = new Set();
      await Promise.all(batch.map(async element => {
        try {
          const count = await adapter.adaptElement(element, {
            media,
            onError: error => { failed++; lastError = error.message; },
          });
          adapted += count;
        } finally {
          inFlight.delete(element);
        }
      }));
      if (!stopped) {
        for (const element of media) {
          if (!element.isConnected) continue;
          const signature = mediaSignature(element);
          if (loadedMediaSignatures.get(element) !== signature) {
            loadedMediaSignatures.set(element, signature);
            element.load();
          }
        }
      }
    } finally {
      running = false;
      if (!stopped && roots.size) schedule();
    }
  }
  const hasT256Value = (element, attr) => {
    const value = element?.getAttribute?.(attr);
    if (!value) return false;
    return attr === 'srcset' ? /t256:/i.test(value) : /^t256:/i.test(value.trim());
  };
  const observer = new MutationObserver(records => {
    if (stopped) return;
    if (records.length > 256) { enqueue(document); return; }
    for (const record of records) {
      if (record.type === 'attributes') {
        if (hasT256Value(record.target, record.attributeName)) enqueue(record.target);
      } else if (record.addedNodes.length > 256) {
        enqueue(record.target);
      } else {
        for (const node of record.addedNodes) {
          enqueue(node);
          if (roots.has(document)) return;
        }
      }
    }
  });
  const stop = () => {
    stopped = true;
    controller.abort(new DOMException('Resource watching stopped', 'AbortError'));
    observer.disconnect();
    clearTimeout(timer);
    timer = undefined;
    roots.clear();
    adapter.clear();
    window.removeEventListener('pagehide', leave);
  };
  const leave = () => globalThis.t256StopResources();
  const state = globalThis.t256ResourceWatch = { summary, stop };
  observeRoot(document);
  window.addEventListener('pagehide', leave);
  enqueue(document);
  return state.summary();
};
