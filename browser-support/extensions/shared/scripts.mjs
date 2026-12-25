// Opt-in ordered execution for inert application/t256 declarations. Never runs automatically with adaptPage.
import { declaredImports, T256Client } from '../../web/loader.mjs';

/** Module maps first, then scripts in document order. Classic scripts are verified again and run as blobs. */
export async function hydrateScripts(base, { nonce } = {}) {
  const client = new T256Client(base);
  const failures = new Set();
  const run = async (selector, load) => {
    let count = 0;
    for (const element of document.querySelectorAll(selector)) {
      if (element.dataset.t256Hydrated === 'true') continue;
      try {
        await load(element, nonce || element.nonce || undefined);
        element.dataset.t256Hydrated = 'true';
        count++;
      } catch (error) { failures.add(error.message); }
    }
    return count;
  };
  try {
    const importMaps = await run('script[type="application/t256-importmap"]', (element, nonce) => client.imports(declaredImports(element), { nonce }));
    const executed = await run('script[type="application/t256"][data-t256-src]', (element, nonce) => (
      client.script(element.dataset.t256Src, { module: element.dataset.t256Module === 'true', nonce })));
    return { executed, importMaps, ...(failures.size && { error: [...failures].join('\n') }) };
  } finally { client.dispose(); }
}
