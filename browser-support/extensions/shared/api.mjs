// The browser's extension API, and text from _locales with its English original as the fallback.
export const api = globalThis.browser ?? globalThis.chrome;
export const msg = (key, english, ...values) => api.i18n?.getMessage?.(key, values.map(String)) || english;
