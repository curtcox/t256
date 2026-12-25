// Used by check_structure.py from the repository root.
const forbid = (name, comment, from, to) => ({ name, comment, severity: 'error', from, to });
const web = '^browser-support/web/', extensions = '^browser-support/extensions/';

module.exports = {
  options: { doNotFollow: { path: 'node_modules' } },
  forbidden: [
    forbid('no-circular', 'A module must not need itself.', {}, { circular: true }),
    forbid('parser-alone', 'implementations/ is shared with 256t.org, which has its own copy.', { path: '^implementations/' }, { path: '^browser-support/' }),
    forbid('web-without-extensions', 'The website and helper serve web/ without the extensions.', { path: web }, { path: extensions }),
    forbid('shared-without-firefox', 'Every browser gets extensions/shared.', { path: `${extensions}shared/` }, { path: `${extensions}firefox/` }),
    forbid('extensions-without-pages', 'These modules belong to a page of the website or helper.', { path: extensions },
      { path: `${web}(resolver|settings|pwa|connection-preference|web-client|demo)\\.` }),
    forbid('page-script-is-small', 'What enters a website holds no extension API, settings or reports.', { path: `${extensions}shared/page\\.mjs$` },
      { path: `${extensions}shared/(api|tabs|sites|popup|background)\\.|${web}(problem-reports|i18n|vendor/)`, reachable: true }),
    forbid('vendor-behind-reports', 'Only problem-reports.mjs decides what the diagnostics client is given.', { path: '.', pathNot: `${web}(problem-reports\\.mjs$|vendor/)` },
      { path: `${web}vendor/` }),
    forbid('no-packages', 'What ships has no dependencies.', {}, { dependencyTypes: ['npm', 'npm-dev', 'npm-no-pkg', 'npm-unknown'] }),
    // The popup imports these two from beside itself in the built extension.
    forbid('resolvable', 'An import must name a file.', {}, { couldNotResolve: true, pathNot: '^\\./(i18n|problem-reports)\\.mjs$' }),
  ],
};
