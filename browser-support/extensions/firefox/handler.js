// Firefox optional manifest protocol_handlers entry point.
// Decodes the handler fragment once, validates strictly, and waits for an explicit user action.
globalThis.t256ParseExtensionHandlerFragment = hash => {
  if (!hash || hash === '#') return null;
  const values = new URLSearchParams(hash.replace(/^#/, '')).getAll('uri');
  if (values.length !== 1) throw new TypeError('Expected one URI in the handler link');
  const raw = values[0];
  if (typeof raw !== 'string') throw new TypeError('Expected a t256 URI or browser-compatible link');
  const canonical = raw.replace(/^web\+tcontent:/i, 't256:');
  return globalThis.t256URI.parseUri(canonical);
};

if (typeof document !== 'undefined' && document.querySelector('#uri')) {
  const api = globalThis.browser ?? globalThis.chrome;
  const uriField = document.querySelector('#uri');
  const viewerField = document.querySelector('#viewer');
  const openHelper = document.querySelector('#open-helper');
  const openViewer = document.querySelector('#open-viewer');
  const status = document.querySelector('#status');
  let currentUri = null;

  const setDisabled = disabled => {
    openHelper.disabled = disabled;
    openViewer.disabled = disabled;
  };

  const refresh = () => {
    currentUri = null;
    uriField.value = '';
    setDisabled(true);
    try {
      const parsed = globalThis.t256ParseExtensionHandlerFragment(location.hash);
      if (!parsed) {
        status.textContent = 'No link provided.';
        return;
      }
      currentUri = parsed.uri;
      uriField.value = currentUri;
      setDisabled(false);
      status.textContent = 'Ready. Choose how to open this verified URI.';
    } catch (error) {
      status.textContent = error.message;
    }
  };

  openHelper.addEventListener('click', async () => {
    if (!currentUri) return;
    status.textContent = 'Opening with desktop helper…';
    try {
      const result = await api.runtime.sendMessage({ action: 'open', uri: currentUri });
      if (result?.error) throw new Error(result.error);
      status.textContent = 'Opened in desktop helper gateway.';
    } catch (error) {
      status.textContent = error.message;
    }
  });

  openViewer.addEventListener('click', async () => {
    if (!currentUri) return;
    try {
      const url = globalThis.t256ViewerUrl(viewerField.value.trim(), currentUri);
      await api.tabs.create({ url });
      status.textContent = 'Opened in browser viewer.';
    } catch (error) {
      status.textContent = error.message;
    }
  });

  window.addEventListener('hashchange', refresh);
  refresh();
}
