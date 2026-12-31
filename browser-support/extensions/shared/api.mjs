// The browser's extension API, and text from _locales with its English original as the fallback.
export const api = globalThis.browser ?? globalThis.chrome;
export const msg = (key, english, ...values) => api.i18n?.getMessage?.(key, values.map(String)) || english;
/** Puts a page's own text in the browser's language, from _locales. */
export function translatePage(page) {
  page.documentElement.lang = msg('languageTag', 'en');
  for (const element of page.querySelectorAll('[data-i18n]')) element.textContent = msg(element.dataset.i18n, element.textContent);
  for (const element of page.querySelectorAll('[data-i18n-placeholder]')) element.placeholder = msg(element.dataset.i18nPlaceholder, element.placeholder);
}
/** Translates English messages from the helper and page scripts with the shared catalogs, or leaves them as they are. */
export const helperTranslator = page => import('./i18n.mjs').then(module => module.translator(page.documentElement.lang)).catch(() => ({ message: value => value }));
