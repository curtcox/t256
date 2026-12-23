import { translator } from './i18n.mjs';
import { createProblemReports, failureCodes, safeCode } from './problem-reports.mjs';

const key = location.hash.slice(1);
history.replaceState(null, '', '/');
const t = await translator(document.documentElement.lang);
const status = document.querySelector('#status');
let config;
let busy = false;
let editing;
// The helper keeps its own recent failures by code only; the page adds them when a report is opened.
let lastProblem = 0;
const problems = createProblemReports({
  page: 'settings',
  secrets: () => [key, document.querySelector('#connection').textContent, ...[...document.querySelectorAll('input:not([type="number"]):not([type="checkbox"])')].map(input => input.value),
    ...(config?.providers ?? []).flatMap(provider => [provider.id, provider.path, provider.url, provider.repo, provider.token_env]), ...(config?.allowed_origins ?? [])],
  before: async () => {
    const response = await fetch('/api/problems', { headers: { Authorization: `Bearer ${key}` } });
    if (!response.ok) return;
    const helper = await response.json();
    if (!lastProblem) problems.step('helper', { version: helper.version, python: helper.python, system: helper.system });
    for (const item of helper.problems.filter(item => item.number > lastProblem)) {
      problems.step('helper refused', { operation: item.operation, status: item.status, code: safeCode(item.code), kind: item.kind, providers: failureCodes(item.failures) || undefined, seconds_ago: item.seconds_ago });
      lastProblem = item.number;
    }
    lastProblem ||= 0.5;
  },
});
problems.start();
const providerForm = document.querySelector('#add-provider');
async function request(path, body) {
  const method = body ? 'POST' : 'GET', operation = path.split('?')[0];
  let response;
  try { response = await fetch(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); }
  catch (error) { problems.request({ method, path: operation, code: 'no_answer' }); throw error; }
  const result = await response.json();
  problems.request({ method, path: operation, status: response.status, code: result?.code });
  if (!response.ok) { const error = new Error(result.error); error.failures = result.failures ?? []; error.code = result.code; error.status = response.status; throw error; }
  return result;
}
async function action(work) {
  if (busy) return;
  busy = true;
  for (const element of document.querySelectorAll('button, input[type="file"]')) element.disabled = true;
  status.textContent = t('Working…');
  try { const message = await work(); status.textContent = message ?? t('Ready. Content is verified before use.'); }
  catch (error) {
    // 400 is the helper refusing what was typed.
    problems.failed(error, { offer: error.status !== 400 });
    status.textContent = t.message(error.message);
  }
  finally {
    busy = false;
    for (const element of document.querySelectorAll('button, input[type="file"]')) element.disabled = false;
  }
}
function button(label, work) {
  const element = document.createElement('button'); element.type = 'button'; element.textContent = label;
  element.addEventListener('click', () => action(work)); return element;
}
function resetProviderForm() {
  editing = undefined; providerForm.reset();
  providerForm.elements.namedItem('id').readOnly = false;
  providerForm.elements.namedItem('type').disabled = false;
  document.querySelector('#provider-form-title').textContent = t('Add a provider');
  document.querySelector('#save-provider').textContent = t('Add provider');
  document.querySelector('#cancel-edit').hidden = true;
}
function editProvider(provider) {
  editing = provider.id;
  const values = { id: provider.id, type: provider.type, location: provider.path ?? provider.url ?? provider.repo,
    ref: provider.ref ?? 'HEAD', directory: provider.directory ?? 'cids', token_env: provider.token_env ?? '',
    api_url: provider.api_url ?? 'https://api.github.com', timeout: provider.timeout ?? 15 };
  for (const [name, value] of Object.entries(values)) providerForm.elements.namedItem(name).value = value;
  providerForm.elements.namedItem('use_gh').checked = provider.use_gh === true;
  providerForm.elements.namedItem('id').readOnly = true;
  providerForm.elements.namedItem('type').disabled = true;
  document.querySelector('#provider-form-title').textContent = t('Edit {provider}', { provider: provider.id });
  document.querySelector('#save-provider').textContent = t('Save provider');
  document.querySelector('#cancel-edit').hidden = false;
  providerForm.elements.namedItem('location').focus();
  providerForm.scrollIntoView({ block: 'nearest' });
}
async function exportIndex(provider) {
  const mapping = await request(`/api/index?id=${encodeURIComponent(provider.id)}`);
  const url = URL.createObjectURL(new Blob([JSON.stringify(mapping, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `${provider.id}-cids.json`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return t('Exported {count} content identifiers for {provider}', { count: Object.keys(mapping).length, provider: provider.id });
}
function render() {
  if (editing && !config.providers.some(provider => provider.id === editing)) resetProviderForm();
  const rows = config.providers.map((provider, index) => {
    const row = document.createElement('tr');
    for (const text of [`${provider.id} · ${provider.type}${provider.enabled === false ? ` (${t('disabled')})` : ''}`, provider.path ?? provider.url ?? provider.repo]) {
      const cell = document.createElement('td'); cell.textContent = text; row.append(cell);
    }
    const controls = document.createElement('td');
    controls.append(button(t('Edit'), () => editProvider(provider)));
    controls.append(button(t(provider.enabled === false ? 'Enable' : 'Disable'), () => edit(next => { next.providers[index].enabled = provider.enabled === false; })));
    if (index) controls.append(button(t('Move up'), () => edit(next => { [next.providers[index - 1], next.providers[index]] = [next.providers[index], next.providers[index - 1]]; })));
    if (['folder', 'git'].includes(provider.type)) controls.append(button(t('Index files'), async () => { const result = await request('/api/index', { id: provider.id }); return t('Indexed {count} content identifiers', { count: result.indexed }); }));
    if (['folder', 'git', 'github'].includes(provider.type)) {
      const upload = document.createElement('input'); upload.type = 'file'; upload.accept = '.json,application/json';
      upload.setAttribute('aria-label', t('Import index for {provider}', { provider: provider.id }));
      const label = document.createElement('label'); label.className = 'import-index'; label.textContent = t('Import index'); label.append(upload);
      upload.addEventListener('change', () => action(async () => {
        const file = upload.files[0]; if (!file) return;
        try {
          if (file.size > 1000 * 1024) throw new Error(t('This index is too large for settings. Import it using the helper command instead.'));
          const result = await request('/api/import-index', { id: provider.id, mapping: JSON.parse(await file.text()) });
          return t('Imported {count} content identifiers for {provider}', { count: result.indexed, provider: provider.id });
        } finally { upload.value = ''; }
      }));
      controls.append(label);
      controls.append(button(t('Export index'), () => exportIndex(provider)));
    }
    controls.append(button(t('Remove'), () => edit(next => { next.providers.splice(index, 1); })));
    row.append(controls); return row;
  });
  document.querySelector('#providers').replaceChildren(...rows);
  const origins = config.allowed_origins.map(origin => {
    const item = document.createElement('li'); item.textContent = origin + ' ';
    item.append(button(t('Revoke'), async () => { await edit(next => { next.allowed_origins = next.allowed_origins.filter(value => value !== origin); }); document.querySelector('#connection').textContent = ''; })); return item;
  });
  document.querySelector('#origins').replaceChildren(...origins);
  for (const name of ['max_bytes', 'cache_bytes']) document.querySelector(`[name="${name}"]`).value = config[name] / 1048576;
}
async function refreshCache() {
  const cache = await request('/api/cache');
  document.querySelector('#cache-status').textContent = t('{count} cached objects · {used} MiB of {budget} MiB', { count: cache.entries, used: (cache.bytes / 1048576).toFixed(2), budget: (cache.budget / 1048576).toFixed(2) });
}
async function edit(change) {
  const next = structuredClone(config); change(next);
  await request('/api/config', next); config = next; render();
  await refreshCache();
}
providerForm.addEventListener('submit', event => {
  event.preventDefault(); action(async () => {
    const form = new FormData(event.target); const type = providerForm.elements.namedItem('type').value;
    const provider = editing ? { ...config.providers.find(value => value.id === editing) } : { id: form.get('id'), type, enabled: true };
    provider[type === 'http' ? 'url' : type === 'github' ? 'repo' : 'path'] = form.get('location');
    if (['git', 'github'].includes(type)) Object.assign(provider, { ref: form.get('ref'), directory: form.get('directory') });
    if (form.get('token_env')) provider.token_env = form.get('token_env');
    else delete provider.token_env;
    provider.timeout = Number(form.get('timeout'));
    if (type === 'github') Object.assign(provider, { use_gh: form.has('use_gh'), api_url: form.get('api_url') });
    await edit(next => {
      if (editing) next.providers[next.providers.findIndex(value => value.id === editing)] = provider;
      else next.providers.push(provider);
    }); resetProviderForm();
  });
});
document.querySelector('#cancel-edit').addEventListener('click', resetProviderForm);
document.querySelector('#open-content').addEventListener('submit', event => {
  event.preventDefault(); action(async () => {
    const result = await request('/api/open', { uri: new FormData(event.target).get('uri').trim() });
    const link = document.createElement('a'); link.href = result.url; link.target = '_blank'; link.rel = 'noopener'; link.textContent = t('Open verified content');
    document.querySelector('#connection').replaceChildren(link); link.click();
  });
});
document.querySelector('#check-providers').addEventListener('click', () => {
  const form = document.querySelector('#open-content');
  if (!form.reportValidity()) return;
  action(async () => {
    const output = document.querySelector('#check-result'); output.textContent = t('Checking…');
    document.querySelector('#provider-diagnostics').replaceChildren();
    const showFailures = failures => {
      const items = failures.map(failure => {
        const item = document.createElement('li'); item.textContent = `${failure.provider}: ${t.message(failure.reason)}`; return item;
      });
      document.querySelector('#provider-diagnostics').replaceChildren(...items);
    };
    try {
      const result = await request('/api/check', { uri: new FormData(form).get('uri').trim() });
      output.textContent = t('Verified {length} bytes · {type} · {provider}', result);
      showFailures(result.failures);
    } catch (error) {
      output.textContent = t.message(error.message); showFailures(error.failures ?? []); throw error;
    }
  });
});
document.querySelector('#grant').addEventListener('submit', event => {
  event.preventDefault(); action(async () => {
    const origin = new URL(new FormData(event.target).get('origin')).origin;
    if (!config.allowed_origins.includes(origin)) await edit(next => { next.allowed_origins.push(origin); });
    const result = await request('/api/grant', { origin });
    document.querySelector('#connection').textContent = result.base;
    try { await navigator.clipboard.writeText(result.base); } catch { /* The visible URL can also be copied manually. */ }
  });
});
document.querySelector('#limits').addEventListener('submit', event => {
  event.preventDefault(); action(async () => {
    const form = new FormData(event.target);
    await edit(next => {
      for (const name of ['max_bytes', 'cache_bytes']) next[name] = Math.floor(Number(form.get(name)) * 1048576);
    });
  });
});
async function refreshRegistration() {
  const reg = await request('/api/registration');
  const output = document.querySelector('#registration-status');
  if (!reg.installed) output.textContent = t('OS handler is not installed for this settings directory.');
  else if (reg.moved) output.textContent = t('OS handler is installed, but the helper or Python path changed. Select Install or update OS handler.');
  else output.textContent = t('OS handler is installed for this helper.');
  document.querySelector('#uninstall-registration').disabled = !reg.installed;
}
document.querySelector('#refresh-cache').addEventListener('click', () => action(refreshCache));
document.querySelector('#clear-cache').addEventListener('click', () => action(async () => {
  const result = await request('/api/cache/clear', {}); await refreshCache();
  return t('Removed {count} cached objects. Providers and indexes were retained.', { count: result.removed });
}));
document.querySelector('#install-registration').addEventListener('click', () => action(async () => {
  await request('/api/registration/install', {});
  await refreshRegistration();
  return t('Installed or updated per-user t256 OS handler.');
}));
document.querySelector('#uninstall-registration').addEventListener('click', () => action(async () => {
  await request('/api/registration/uninstall', {});
  await refreshRegistration();
  return t('Removed per-user t256 OS handler. Settings and verified cache were retained.');
}));
action(async () => {
  if (!key) throw new Error(t('Open settings using the helper’s serve --open command or browser extension.'));
  config = await request('/api/config'); render(); await refreshCache(); await refreshRegistration();
});
