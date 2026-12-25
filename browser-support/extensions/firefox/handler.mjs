// Firefox optional manifest protocol_handlers entry point.
// Decodes the handler fragment once, validates strictly, and waits for an explicit user action.
import { parseHandlerFragment } from '../../web/protocol-handler.mjs';
import { api } from '../shared/api.mjs';
import { viewerUrl } from '../shared/viewer.mjs';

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
    const parsed = parseHandlerFragment(location.hash);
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
    const url = viewerUrl(viewerField.value.trim(), currentUri);
    await api.tabs.create({ url });
    status.textContent = 'Opened in browser viewer.';
  } catch (error) {
    status.textContent = error.message;
  }
});

window.addEventListener('hashchange', refresh);
refresh();
