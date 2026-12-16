import { browserScheme } from './protocol-handler.mjs';

/** Validate a PWA manifest's scope and protocol_handlers against the hosting page URL. */
export function validatePwaManifest(manifest, pageUrl) {
  if (!manifest || typeof manifest !== 'object') throw new TypeError('Manifest must be a JSON object');
  const base = new URL(pageUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.username || base.password || !(base.protocol === 'https:' || (base.protocol === 'http:' && loopback))) {
    throw new TypeError('PWA protocol handlers require HTTPS or a secure loopback origin');
  }
  const scope = new URL(manifest.scope, base);
  const start = new URL(manifest.start_url, base);
  for (const url of [scope, start]) {
    if (url.origin !== base.origin || url.username || url.password) {
      throw new TypeError('PWA scope and start_url must stay on the hosting origin without credentials');
    }
  }
  if (!start.href.startsWith(scope.href)) {
    throw new TypeError('PWA start_url must stay within its manifest scope');
  }
  if (!Array.isArray(manifest.protocol_handlers) || manifest.protocol_handlers.length === 0) {
    throw new TypeError('Manifest must declare at least one protocol_handlers entry');
  }
  const handlers = manifest.protocol_handlers.map(entry => {
    if (!entry || entry.protocol !== browserScheme) {
      throw new TypeError(`Manifest protocol_handlers may only register ${browserScheme}`);
    }
    if (typeof entry.url !== 'string' || !entry.url.includes('%s')) {
      throw new TypeError('Manifest protocol handler URL must include %s');
    }
    const resolved = new URL(entry.url.replace(/%s/g, 'PLACEHOLDER'), base);
    if (resolved.origin !== base.origin || resolved.username || resolved.password) {
      throw new TypeError('Manifest protocol handler URL must stay on the hosting origin without credentials');
    }
    if (!resolved.href.startsWith(scope.href)) {
      throw new TypeError('Manifest protocol handler URL must stay within manifest scope');
    }
    if (resolved.search) {
      throw new TypeError('Manifest protocol handler URL must carry the URI in its fragment, not query parameters');
    }
    if (resolved.hash !== '#uri=PLACEHOLDER') {
      throw new TypeError('Manifest protocol handler URL must use the #uri=%s fragment template');
    }
    return { protocol: entry.protocol, url: resolved.href.replace('PLACEHOLDER', '%s') };
  });
  const sizes = new Set((Array.isArray(manifest.icons) ? manifest.icons : [])
    .filter(icon => icon && icon.type === 'image/png' && typeof icon.src === 'string')
    .map(icon => icon.sizes));
  if (!sizes.has('192x192') || !sizes.has('512x512')) {
    throw new TypeError('Manifest must include 192x192 and 512x512 PNG icons');
  }
  return { scope: scope.href, startUrl: start.href, handlers };
}

/** Progressive-enhancement PWA install control; never prompts automatically. */
export function setupPwaInstall({ installButton, statusElement, win = globalThis.window } = {}) {
  if (!installButton || !statusElement || !win) return;
  let deferred = null;
  const setStatus = text => { statusElement.textContent = text; };

  if (win.matchMedia?.('(display-mode: standalone)').matches) {
    setStatus('Running as an installed app. Uninstall it from your browser’s app menu or chrome://apps to remove OS-level web+tcontent: integration.');
  }

  win.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferred = event;
    installButton.hidden = false;
    installButton.disabled = false;
    setStatus('Optional app installation is available in this browser. Installing registers web+tcontent: at the OS level separately from website links.');
  });

  win.addEventListener('appinstalled', () => {
    deferred = null;
    installButton.hidden = true;
    installButton.disabled = true;
    setStatus('Resolver app installed. To remove it and its OS protocol handler, uninstall it from your browser’s app settings (for example chrome://apps).');
  });

  installButton.addEventListener('click', async () => {
    if (!deferred) return;
    installButton.disabled = true;
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      deferred = null;
      installButton.hidden = choice?.outcome === 'accepted';
      installButton.disabled = choice?.outcome === 'accepted';
      setStatus(choice?.outcome === 'accepted'
        ? 'App installation accepted. OS protocol integration for web+tcontent: is managed in your browser’s installed apps settings.'
        : 'App installation dismissed. The web resolver remains fully usable without installing.');
    } catch {
      installButton.disabled = false;
      setStatus('App installation could not be started. The web resolver remains fully usable without installing.');
    }
  });
}
