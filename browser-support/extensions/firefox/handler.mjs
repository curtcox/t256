// Firefox optional manifest protocol_handlers entry point.
// Decodes the handler fragment once, validates strictly, and waits for an explicit user action.
import { parseHandlerFragment } from '../../web/protocol-handler.mjs';
import { api, helperTranslator, msg, translatePage } from '../shared/api.mjs';
import { viewerUrl } from '../shared/viewer.mjs';

const uriField = document.querySelector('#uri');
const viewerField = document.querySelector('#viewer');
const openHelper = document.querySelector('#open-helper');
const openViewer = document.querySelector('#open-viewer');
const status = document.querySelector('#status');
let currentUri = null;
translatePage(document);
const helperMessages = helperTranslator(document);
// A translated error arrives a moment later, so it gives way to anything said since.
let said = 0;
const say = text => { said += 1; status.textContent = text; };
const failed = async error => {
  const turn = said += 1;
  const text = (await helperMessages).message(error.message);
  if (turn === said) status.textContent = text;
};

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
      say(msg('handlerNoLink', 'No link provided.'));
      return;
    }
    currentUri = parsed.uri;
    uriField.value = currentUri;
    setDisabled(false);
    say(msg('handlerReady', 'Ready. Choose how to open this verified URI.'));
  } catch (error) {
    void failed(error);
  }
};

openHelper.addEventListener('click', async () => {
  if (!currentUri) return;
  say(msg('handlerOpeningHelper', 'Opening with desktop helper…'));
  try {
    const result = await api.runtime.sendMessage({ action: 'open', uri: currentUri });
    if (result?.error) throw new Error(result.error);
    say(msg('handlerOpenedHelper', 'Opened in desktop helper gateway.'));
  } catch (error) {
    await failed(error);
  }
});

openViewer.addEventListener('click', async () => {
  if (!currentUri) return;
  try {
    const url = viewerUrl(viewerField.value.trim(), currentUri);
    await api.tabs.create({ url });
    say(msg('handlerOpenedViewer', 'Opened in browser viewer.'));
  } catch (error) {
    await failed(error);
  }
});

window.addEventListener('hashchange', refresh);
refresh();
