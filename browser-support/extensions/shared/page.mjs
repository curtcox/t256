// The script put into a page after the person asks for it (activeTab, or a site they enabled).
import { watchSummary } from './changes.mjs';
import { adaptLinks, stopLinks, watchLinks } from './links.mjs';
import { adaptPage, stopResources, watchResources } from './resources.mjs';
import { hydrateScripts } from './scripts.mjs';

/** Everything the popup and background may call, by name, through tabs.mjs. */
export const page = {
  adaptLinks, watchLinks, stopLinks, adaptPage, watchResources, stopResources, hydrateScripts,
  watching: () => ({ links: watchSummary('links'), resources: watchSummary('resources') }),
};
