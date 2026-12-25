import { api } from './api.mjs';

// Websites where the person asked for links to be adapted on every visit, by origin.
const KEY = 't256.persistedSites.v1';
export const sitePattern = origin => `${origin}/*`;

export async function readSites() {
  const sites = (await api.storage?.local?.get(KEY))?.[KEY];
  return sites && typeof sites === 'object' ? { ...sites } : {};
}

/** Remember a site, or forget it when there is no entry. */
export async function saveSite(origin, entry) {
  const sites = await readSites();
  if (entry) sites[origin] = entry;
  else delete sites[origin];
  await api.storage?.local?.set({ [KEY]: sites });
}
