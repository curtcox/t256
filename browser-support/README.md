# t256 desktop and browser support

The helper resolves `t256:<CID>[.suffix]` using user-selected content providers.
It verifies original bytes before serving them, and keeps settings separate from
content access. Python 3.9 or later is required; the helper has no third-party
runtime dependencies. Node.js and Playwright are needed only for browser tests.

## Start

Download `browser-support/dist/t256-desktop.zip` from the published URI resolver
and extract it, or clone this repository. Preserve the directory layout.

From the repository root:

```sh
python3 browser-support/run.py serve --open
```

The provider settings page lets you add, edit, reorder, disable, remove, and index
providers, import/export file indexes, and view or clear cached content.
Hashbin's public content origin, `https://256t.us`, is selected initially.
**Check providers** verifies a pasted URI without opening it and lists provider
failures encountered before a match, or all failures if none matched. Diagnostics
use fixed descriptions and status codes; provider paths, credential values, raw
network errors, and GitHub CLI output are never included. The page loader exposes
the same structured diagnostics on `error.failures`, and the public resolver shows
helper failures and successful fallback details.
Use `python` in place of `python3` on Windows if that is your Python command.
Keep this checkout in a stable location if you install desktop registration.

To open a URI, starting the helper automatically:

```sh
python3 browser-support/run.py open t256:AAAAAAAFaGVsbG8.txt
python3 browser-support/run.py settings
python3 browser-support/run.py stop
```

Settings live in `~/Library/Application Support/t256` on macOS,
`%LOCALAPPDATA%/t256` on Windows, or `$XDG_CONFIG_HOME/t256` (normally
`~/.config/t256`) on Linux. Override this with `--state DIRECTORY` **before** the
subcommand, or `T256_HOME`. Restart after editing `config.json` manually.

## Content providers

```sh
# Folder or mounted network drive; files named with their CID need no index.
python3 browser-support/run.py add documents folder /path/to/documents
python3 browser-support/run.py index documents

# HTTP(S) base URL: retrieval appends /<CID>, without a suffix.
python3 browser-support/run.py add public http https://example.org/cids

# GitHub: CID-named files in a directory, using the existing GitHub CLI login.
python3 browser-support/run.py add github github owner/repository --directory cids --ref main --use-gh

# Alternatively specify the NAME of a token environment variable, not its value.
python3 browser-support/run.py add private github owner/private-repository --token-env GH_TOKEN

# A clone uses committed content at the selected revision, including ordinary filenames.
# Clone/fetch using your existing Git/SSH credentials, then point the helper at it.
python3 browser-support/run.py add clone git /path/to/clone --directory '' --ref HEAD
python3 browser-support/run.py index clone

python3 browser-support/run.py disable public
python3 browser-support/run.py enable public
python3 browser-support/run.py resolve t256:AAAAAAAFaGVsbG8.txt --output hello.txt
```

Public, private, and organization repositories use the access granted to the user's
credentials. `--api-url https://github.example/api/v3` supports GitHub Enterprise.
An explicitly selected credential variable or GitHub CLI login must be available;
missing credentials fail that provider and allow the next selected provider to run.
Leaving both options unset allows public access, or the default `GH_TOKEN` if set.
API providers default to `cids/<CID>`. To use ordinary filenames remotely, import
a JSON object mapping full CIDs to relative paths:

```sh
python3 browser-support/run.py import-index github cid-paths.json
```

Generate that mapping from a local clone or folder without reading helper state
files manually, then import it into a GitHub provider for the same file layout:

```sh
python3 browser-support/run.py export-index clone --output cid-paths.json
```

Use **Import index** beside a folder, local clone, or GitHub provider in settings
to select the same JSON file. Keys are bare CIDs; paths are relative to the folder
or repository root (include repository directories in imported paths). The settings
upload is limited to 1000 KiB; use the command above for larger manifests. **Export
index** downloads the current mapping. Folder indexes use forward slashes on all
operating systems so exported manifests can be reused on other desktop platforms.
Older Windows indexes should be rebuilt before export.

**Edit** preserves a provider's name, type, order, enabled state, index, and any
unshown options while updating its location, revision, authentication choices, or
timeout. Reindex after changes that affect filenames or revisions; use **Cancel
edit** to discard a draft. HTTP timeouts currently apply to individual socket
operations, rather than an overall download deadline.
Timeouts must be positive and at most 3600 seconds. Credential variable names use
letters, digits, and underscores, beginning with a letter or underscore. Providers
with explicitly selected authentication require HTTPS. Invalid settings are rejected
before they replace the saved configuration.

Indexes never establish trust: the returned bytes still have to match the CID.
Reindex after changing files or repository revisions. Local clones are not
automatically fetched. Mounted shares use the user's existing mount credentials.
Symlinks escaping selected roots are refused. Git indexing excludes symlinks and
submodules. HTTP redirects stay on the configured origin; cross-origin redirects
are refused, including for authenticated providers.

The default per-content limit is 64 MiB; the disk cache budget is 256 MiB.
These limits are editable in settings. Original objects are currently buffered in
memory; this version is intended for bounded desktop resources rather than
multi-gigabyte media. The cache is verified on every read and evicted by last use.
Simultaneous requests for the same CID share one provider retrieval and verification,
including when the object exceeds the disk cache budget. Requests for different
CIDs can resolve in parallel. Provider or file-index changes start a new retrieval
generation, so new requests do not join work that began under older settings.
The gateway supports single HTTP byte ranges for original resources, allowing
audio/video seeking and partial downloads. The entire object is retrieved and
verified before any range is sent. Transformed HTML/CSS, malformed or multipart
ranges, and conditional ranges without a matching validator receive full responses.
Disabling a provider retains previously verified cached content. Clear the
cache using **Clear cached content** in settings if you want to remove those copies.
Cache usage is available there too; reducing the budget evicts the oldest copies
immediately. Provider configuration and file indexes survive clearing the cache.

## Browser integration choices

| Browser | Page loader / gateway | Optional extension | Desktop navigation |
|---|---|---|---|
| Chrome / Edge | Implemented; Chromium engine checks | Chromium package; native messaging | OS handler |
| Brave / Opera | Implemented; branded-browser validation pending | Chromium package; validation pending | OS handler |
| Firefox | Implemented; Firefox engine checks in CI | Firefox package; native messaging | OS handler |
| Safari on macOS | Implemented; WebKit engine checks | Safari Web Extension source; manual connection URL | macOS handler |

Engine tests do not establish installed-browser protocol prompts, address-bar
behavior, extension-store approval, or Safari signing. These require the manual
checks below. A browser extension does not register a general `t256:` network
scheme. Website/PWA registration cannot register bare `t256:` or `web+t256:`;
the active web-handler plan below uses an optional letters-only alias.

### Active implementation plan

All three mechanisms are active workstreams. **Live task status, dependencies and
remaining work are tracked exclusively in [TASKS.md](../TASKS.md)**; the sections
below document the scope, design constraints and acceptance criteria for each
workstream. A mechanism is release-ready only after its acceptance checks pass in
installed browsers. Engine tests and generated extension packages alone do not
establish that result.

| Mechanism | Scope | Strengths | Limitations | Next deliverable |
|---|---|---|---|---|
| Content script rewrites `t256:` links to a viewer/gateway; optional address-bar keyword | Explicit-click and opt-in dynamic link/resource adaptation (top document, open shadow roots, same-origin frames), helper-free viewer navigation, per-site opt-in persistence, loader-backed script/importmap hydration, Chromium/Firefox packages, Safari containing-app/conversion source, native context menus and validated CID/URI keyword input. | Preserves the RFC URI; can adapt existing links and selected page resources; can use the helper's private/local providers. | Requires permission to access the page; closed shadow roots and cross-origin frames remain platform-bounded. Extension-store/signing and installed Firefox/Chromium/Safari checks remain. A keyword is a separate address-bar gesture. | Validate each installed extension package (`^ext-validate-firefox`, `^ext-validate-chromium`, `^ext-validate-safari`). |
| Web protocol handler, including the requested `web+t256:` spelling | Strict alias conversion, explicit website registration/removal controls, session-scoped helper connections, optional Firefox manifest handling and optional Chromium PWA. | A valid alias can open a browser viewer without an extension; website, Firefox extension, and installed Chromium PWA registration are separate options. | `web+t256:` fails the standard's scheme rules; an alias differs from the RFC. Registration does not enable custom-scheme subresources. Safari needs another route. | Validate installed-browser consent/dispatch and optional PWA/Firefox manifest flows (`^web-validate-website`, `^web-validate-pwa`, `^web-validate-firefox-manifest`). |
| OS registration of `t256:` with a desktop helper | macOS app wrapper and native Swift app/DMG build, Windows per-user registry registration and Inno Setup installer build, Linux desktop entry, startup, native messaging, uninstall, settings registration UI and standalone/embedded-runtime platform packages. | Preserves the exact scheme; opens content with user-selected folders, mounted shares, HTTP bases and authenticated repositories; offers Safari an external navigation route. | Requires installation and browser approval where prompted. Typed/pasted address-bar dispatch varies. Signed/notarized installers await signing identities. Does not turn `t256:` into a browser resource protocol. | Acquire signing/notarization identities and validate real browser dispatch and clean installation/removal on all three OSes (`^os-signing-identities`, `^os-macos-app`, `^os-windows-installer`, `^os-linux-desktop`, `^os-fresh-profile-checks`). |

The [HTML custom-handler rules](https://html.spec.whatwg.org/multipage/system-state.html#custom-handlers)
allow `web+` followed by lowercase ASCII letters, so neither bare `t256` nor
`web+t256` can be registered through the standard website API. Keep `t256:` as
the canonical RFC scheme. Use `web+tcontent:` as the working compatibility alias;
document the convention before publishing alias links. Exact `web+t256:` support
requires a browser-specific exception or an upstream change and is an
investigation item, not a promised shipping capability.

Desktop Firefox and Chromium support
[`navigator.registerProtocolHandler()`](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/registerProtocolHandler)
for eligible schemes; do not describe the Chromium website API as generally
flag-only. Chrome also documents
[installed-PWA protocol handlers](https://developer.chrome.com/docs/web-platform/best-practices/url-protocol-handler)
as available from Chrome 96. Test website registration, extension manifest
registration and PWA installation independently, with default browser settings.

Safari can also adapt page links through a
[Safari Web Extension](https://developer.apple.com/documentation/safariservices/safari-web-extensions)
or use the loader/gateway. The OS helper is the primary planned external route
for the exact scheme in Safari; it is not the only practical Safari integration.

#### 1. Extension links, viewer and keyword

Tracked in [TASKS.md](../TASKS.md) under **1. Extension links, viewer and keyword**:

- Build Chromium and Firefox extensions and Safari conversion source from
  shared code (`extensions/shared`, `build_extensions.py`) (`^ext-build`).
- Rewrite existing page navigation links to the verified helper gateway
  after an explicit user action; adapt images, stylesheets and media too
  (`^ext-adapt-click`).
- Provide native-host context menus and keyword event handling on browsers
  with those APIs; make `t256 <CID>[.suffix]` work in keyword mode by accepting
  bare CIDs and full URIs, preserving CID case, validating with the shared RFC
  parser before native launch, and showing input guidance alongside Chrome's
  [keyword API](https://developer.chrome.com/docs/extensions/reference/api/omnibox)
  (`^ext-keyword`).
- Provide a configurable viewer destination and **Open in browser viewer** /
  **Adapt links without helper** actions. Default to the public HTTPS resolver
  for public/inline content; private/local content retains the helper route.
  Strictly validate URIs and viewer locations, preserve existing link relations
  and leave invalid links/resources unchanged (`^ext-viewer-fallback`).
- Provide **Keep adapting links on this page** and **Stop adapting new links**.
  Watch new/changed HTML anchors in the top document, scan in bounded batches,
  collapse large mutation bursts, ignore removed elements and preserve ordinary
  page edits. Reinjection replaces the previous observer; stopping/page exit
  clears its queued work (`^ext-watch-links`).
- Extend optional continued adaptation to resources (`^ext-watch-resources`):
  preserve page edits during retrieval, release resources on teardown and avoid
  repeated media loads. Add optional per-site persistence only with explicit
  site permissions and a disable control (`^ext-site-persistence`); current link
  watching is confined to this document.
- Define frame and open-shadow-root coverage (`^ext-frames-shadow`); report
  inaccessible frames, protected browser pages, restrictive CSP and
  local-network permission failures. Link-only adaptation already works without
  granting local provider access.
- Validate Firefox installation/signing (`^ext-validate-firefox`),
  Edge/Brave/Opera compatibility (`^ext-validate-chromium`) and a built Safari
  extension (`^ext-safari-app`, `^ext-validate-safari`). For Safari, retain the
  manual connection option and plan containing-app messaging; do not assume
  Python native-host registration or an omnibox API works there.
- Connect page-resource improvements to the existing loader and gateway
  (`^ext-loader-scripts`): scripts need ordered loading, module dependency maps
  and CSP handling, beyond link rewriting. Track module workers, computed
  imports and SVG dependencies as separate capability work
  (`^ext-advanced-resources`) rather than claiming transparent script support.

Acceptance: unmodified `t256:` anchors navigate after activation; keyword mode
accepts bare CIDs and full URIs where available; dynamic adaptation stops when
disabled; copied/shared links contain no helper capability; unavailable content
has a useful failure state. Validate inline and hashed CIDs, mixed CID case,
compound suffixes, invalid input, missing helper, revoked grants and private
windows. Resource tests must verify bytes before use and script execution order.

#### 2. Web handler and compatibility alias

Tracked in [TASKS.md](../TASKS.md) under **2. Web handler and compatibility alias**:

- Standards restriction on `web+t256:` and the letters-only `web+tcontent:`
  route (`^web-alias-spec`). No change to the canonical RFC is needed.
- Shared alias adapter and handler entry point in `web/protocol-handler.mjs`
  and the public resolver (`^web-alias-adapter`). Convert only the recognized
  alias's scheme, preserve CID case, use the strict RFC parser and decode the
  transport once.
- Explicit website registration and supported removal buttons (`^web-register-ui`).
  Use a same-origin `%s` fragment template without existing query parameters or
  helper capabilities; support HTTPS and secure loopback development. Feature
  detection, rejection feedback and manual resolution remain available.
- Verified public/inline and pasted-helper resolution (`^web-alias-resolve`).
  Explain that this page can read the identifier, including inline bytes, and
  wait for the user's provider choice before fetching. Hash changes clear old
  previews; downloads and shared links retain canonical `t256:` identifiers.
- Validate real consent and dispatch in installed Firefox/Chrome/Edge,
  including denied prompts, private windows and browser-settings removal
  (`^web-validate-website`).
- Explicit **Remember connection for this session** and **Forget session
  connection** controls (`^web-remember-connection`, `^remember-connection`).
  Restore a validated loopback connection in tab-scoped `sessionStorage` without
  retrieving anything automatically or including it in registration
  templates/shared links.
- Test Firefox's optional
  [`protocol_handlers` extension manifest](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/protocol_handlers)
  route to an extension viewer (`^web-firefox-manifest`,
  `^web-validate-firefox-manifest`). Keep browser-specific manifest fields
  separate from the Chromium/Safari packages and avoid competing registrations
  by default.
- Add an optional installable Chromium PWA with `protocol_handlers`, scoped
  handler URLs and clear installation/removal instructions (`^web-chromium-pwa`,
  `^web-validate-pwa`). Test OS integration separately from website registration;
  keep the basic resolver usable without PWA installation. Probe Edge, Brave and
  Opera rather than inheriting Chrome's support claim.
- Negative engine checks for exact `web+t256:` registration (`^web-negative-t256`)
  and isolated-profile investigation of any documented browser-specific
  exception or required flag (`^web-investigate-t256`). Explore an upstream
  scheme-rule or allowlist change only as a long-term route; never silently
  enable browser flags.
- Canonical/alias/HTTPS examples and the conversion convention (`^web-alias-docs`).
  Provide removal controls where available and settings guidance otherwise;
  retain extension/OS/manual alternatives for unsupported browsers.

Acceptance: a clicked valid alias arrives as the exact canonical identifier;
invalid aliases never retrieve content; registration requires explicit action;
declining or removing registration leaves the fallback usable. Test the website
flow in installed Firefox/Chrome/Edge and PWA/extension flows only where supported.
Record address-bar results independently from link activation. Do not count
navigation-handler success as `fetch`, image or script protocol support.

#### 3. OS registration, native helper and distribution

Tracked in [TASKS.md](../TASKS.md) under **3. OS registration, native helper and distribution**:

- Per-user scheme registration for macOS, Windows and Linux in
  `t256_helper/install.py`, plus automatic helper startup, strict URI parsing,
  ownership-aware removal and Linux previous-handler restoration
  (`^os-scheme-register`).
- Verified gateway page launch and Chrome-family/Firefox native-host
  registration restricted to the specified extension ID (`^os-native-host`).
- Helper, gateway and registration unit tests across all three OSes in CI
  (`^os-unit-ci`). These do not exercise every installed desktop/browser
  registration service.
- Fresh-profile installation and dispatch checks (`^os-fresh-profile-checks`):
  exercise clicked links, typed and pasted URIs, prompt acceptance/denial,
  browser closed, helper stopped, repeated launches and private windows. Record
  browser build, OS version and default settings; classify address-bar input
  that becomes a search as a limitation and provide keyword/paste-into-viewer
  alternatives.
- Package an embedded runtime or standalone helper for each platform, with
  installation, update and removal UI (`^os-standalone-packages`). Test paths
  containing spaces/non-ASCII characters, moved installs, existing handler
  ownership and uninstall after the default handler changes. Keep the existing
  Python source package usable.
- For macOS (`^os-signing-identities`, `^os-macos-app`), validate LaunchServices
  delivery and create a distributable signed/notarized app; include the Safari
  extension/containing-app connection path. Treat the current generated ad-hoc
  wrapper as a development installation.
- For Windows (`^os-signing-identities`, `^os-windows-installer`), validate
  per-user registry delivery, safe argument forwarding, browser/native-host
  discovery and a signed installer. Avoid administrator requirements and avoid
  replacing another handler without a deliberate choice.
- For Linux (`^os-linux-desktop`), validate desktop entry and `xdg-mime`
  behavior on GNOME/KDE, desktop portals and packaged browsers such as
  Flatpak/Snap. Document dependency and sandbox access limits for mounted
  shares, launchers and native hosts.
- Improve launch feedback and destination selection (`^os-launch-feedback`):
  distinguish invalid URI, missing provider/authentication, blocked browser
  launch and expired helper connection. Support opening in the requesting
  extension where available, with the default browser/gateway as the OS-handler
  fallback.

Acceptance: installation routes the unchanged URI to one running helper and a
verified viewer without a launch loop; denying a browser prompt does not open
content; uninstall leaves user settings intact and respects subsequent handler
changes. Verify inline/hashed content and selected filesystem, mounted share,
HTTP, Hashbin and authorized GitHub providers. Keep OS navigation tests separate
from page-resource tests: resource loading uses the loader or transformed gateway.

#### Browser coverage and delivery order

| Target | Extension plan | Web-handler plan | OS-handler release gate |
|---|---|---|---|
| Chrome / Edge on macOS, Windows, Linux | Shared package, native host, keyword; test each installed browser | HTTPS website alias; optional PWA, tested separately | Actual click/typed/pasted dispatch and install/removal on each OS |
| Firefox on macOS, Windows, Linux | Signed package, native host, keyword; actual extension tests | HTTPS website alias; optional extension manifest handler | Actual dispatch, prompts and native-host discovery on each OS |
| Brave / Opera on macOS, Windows, Linux | Shared Chromium source; branded-browser permission/store tests | Probe website/PWA support under default settings | Actual dispatch and browser-specific native-host discovery |
| Safari on macOS | Built containing app, link adaptation and manual/native connection choices; no current keyword route | Feature detection and HTTPS fallback; no website API support promised | LaunchServices, Safari prompts, signing/notarization and real Safari tests |

Delivery order: implementation and packaging milestones for extensions, web
handlers (including optional Firefox manifest and Chromium PWA routes) and
desktop helpers are complete; next acquire signing/notarization identities and
validate installed browser/OS combinations using [VALIDATION.md](VALIDATION.md).
Record test and manual-check evidence in [TASKS.md](../TASKS.md)
(`^gate-chrome-edge`, `^gate-firefox`, `^gate-brave-opera`, `^gate-safari`).
Every supported combination needs a recorded pass or a documented limitation
before being advertised as release-ready.

### Cooperating pages

Grant the page's **exact origin** in helper settings, then copy its connection URL.
For example, a local development site might use `http://127.0.0.1:8080`.
Connections rotate on helper restart; revoke an origin in settings to reject
subsequent requests. Granting that origin again creates a new connection URL;
previously revoked URLs remain invalid. Unrelated provider or storage edits preserve
connections for origins that stayed allowed. A connection is a bearer capability: anyone holding it can
request known CIDs from your selected providers. Do not embed private connection
URLs in publicly distributed source or share links.

```html
<img data-t256-src="t256:YOUR_IMAGE_CID.png" alt="Content image">
<link rel="stylesheet" data-t256-href="t256:YOUR_STYLESHEET_CID.css">
<script type="application/t256" data-t256-src="t256:YOUR_FIRST_SCRIPT_CID.js"></script>
<script type="application/t256" data-t256-src="t256:YOUR_SECOND_SCRIPT_CID.js"></script>
<script type="module">
  import { T256Client } from './browser-support/web/loader.mjs';
  const client = new T256Client(connectionUrlSuppliedByTheUser);
  await client.hydrate(document);
  const observer = client.observe(document, { onError: console.error });
  // On teardown: observer.disconnect(); client.dispose();
</script>
```

Inert declarations avoid races with the browser's parser. Classic scripts run
sequentially in document order; they are verified again in the browser and loaded
as blobs, without `eval`. Repeated or overlapping hydration does not rerun unchanged
declarations. Stylesheets finish loading before declared scripts run. Dynamic opt-in
declarations can be handled with `observe()`. Load events are bounded by the client
timeout, and `dispose()` cancels pending retrieval/loading, disconnects observers,
and releases owned blob URLs. Script execution already started cannot be undone;
workers returned to the page must be terminated by the caller.

For modules, supply the whole dependency graph before loading any modules:

Use `<script src="./browser-support/web/loader.js"></script>` for this path, then
access `window.T256Client`. Firefox requires its import map before the first module
load, including the loader itself. The ES module entry remains suitable for pages
with a static import map, classic scripts, images, or self-contained modules.

```js
await client.imports({
  't256:DEPENDENCY_CID.mjs': 't256:DEPENDENCY_CID.mjs',
  'named-dependency': 't256:ANOTHER_DEPENDENCY_CID.mjs',
});
await client.script('t256:ENTRY_CID.mjs', { module: true });
const bytes = await client.bytes('t256:DATA_CID.json', { signal });
const worker = await client.worker('t256:WORKER_CID.js');
```

Modules are served as original source through the verified gateway. Import maps
are explicit; JavaScript source and computed imports are not rewritten. Classic,
self-contained workers are supported; module-worker dependency graphs are not.
The opaque t256 syntax has no relative-reference semantics, so dependencies must
use complete identifiers or explicit import-map names.

Normal page CSP still applies: permit the loader's source, `blob:` for classic
scripts/images/workers, and the helper origin for module and stylesheet requests.
A CSP nonce can be supplied to loader methods or set on declarative
`application/t256` and `application/t256-importmap` script elements. Browser
local-network permission and CORS checks are preserved. The helper's `/demo.html`
is a runnable example.

#### Capability boundaries (scripts, modules, workers and SVG)

| Capability | Current status | Supported route / boundary |
|---|---|---|
| Ordered classic scripts | Supported | Inert `<script type="application/t256" data-t256-src="…">` hydrated by `T256Client.hydrate()` or opt-in `t256HydrateScripts()`, verified as bytes before `blob:` execution (no `eval`). Passive extension adaptation leaves `<script>` tags untouched. |
| Static ES module graphs | Supported | Explicit `client.imports(…)` or declarative `<script type="application/t256-importmap">` resolved before module scripts load; JavaScript source is never rewritten. |
| Classic self-contained workers | Supported | `client.worker(uri)` verifies bytes and launches a classic `blob:` worker. |
| Module workers (`{ type: 'module' }`) | Separate future work | Browsers do not inherit document import maps into workers, so module-worker dependency graphs cannot be mapped without rewriting JS source or native browser scheme support. |
| Computed dynamic `import(expr)` | Separate future work | Unmapped runtime-computed `t256:` specifiers are not intercepted; callers must either pre-declare every target in an import map or resolve bytes via `client.bytes()` / `client.resolve()`. |
| SVG-internal dependencies (`<use>`, `<image>`, `<feImage>`, external CSS inside `.svg`) | Separate future work | SVG documents are served as verified original bytes in an opaque sandboxed origin (`X-T256-Representation: original`); internal `t256:` references inside SVG markup are not rewritten by the gateway or extension. |
| Transparent `fetch('t256:…')` / `XMLHttpRequest` | Separate future work | Extensions and protocol handlers do not register `t256:` as a browser network fetch scheme; pages should use `T256Client.bytes()` or `T256WebClient.read()`. |

### Gateway for existing pages

Open a `.html` URI with the helper or settings page. The gateway verifies the
original HTML, then transforms URL-bearing attributes, inline CSS, and import-map
values before the browser parses it. Responsive image candidates in `srcset` and
`imagesrcset` are transformed as complete URLs, preserving data URLs and descriptors.
External CSS `url()` and quoted `@import` references are also transformed, including
CSS character escapes, escaped keywords, and quoted line continuations. Comments
and ordinary CSS strings remain unchanged. These use the standard
[CSS escape syntax](https://www.w3.org/TR/css-syntax-3/#escaping).
Nested HTML frames and t256 navigation links use
the gateway. Original JavaScript is not changed.

Transformed HTML and CSS must be UTF-8 and are served explicitly as UTF-8.

An existing page can use standard import maps with t256 targets:

```html
<script type="importmap">
{"imports":{"named-dependency":"t256:DEPENDENCY_CID.mjs"}}
</script>
<script type="module" src="t256:ENTRY_CID.mjs"></script>
```

HTML and SVG content documents have a sandboxed, opaque origin, including direct
navigation to original/raw representations. They can run their selected
scripts but cannot read helper management settings or authenticate to providers.
Their CSP limits resource and connection destinations to the gateway. Verified
source bytes remain in the CID cache; generated HTML/CSS are labeled with
`X-T256-Representation: transformed` and `X-T256-Source-CID`, and are not claimed
to hash to that source CID.

### Extensions

```sh
python3 browser-support/build_extensions.py
```

Packages are created under `browser-support/dist/extensions`:

- Chrome, Edge, Brave, Opera: load the `chromium` directory as an unpacked extension.
- Firefox: load `firefox/manifest.json` temporarily for development. Persistent
  installations require Mozilla signing or an appropriate managed deployment.
  To include Firefox's optional `protocol_handlers` entry (`web+tcontent:` →
  extension `handler.html`), build with
  `python3 browser-support/build_extensions.py --firefox-protocol-handler`. It
  is omitted by default to avoid competing with website or OS registrations.
- Safari: convert the `safari` directory with
  `xcrun safari-web-extension-converter`, then build/sign the containing app in
  Xcode. By default this package uses copied website connection URLs without
  requesting `nativeMessaging`. To build a containing app with native messaging
  via [`SafariWebExtensionHandler.swift`](extensions/safari/SafariWebExtensionHandler.swift),
  run `./browser-support/build_safari_app.sh` (see
  [`extensions/safari/README.md`](extensions/safari/README.md)); the manual
  connection URL option always remains available. The page loader/gateway also
  work without a Safari extension.

The sources in `extensions/shared` are ES modules that import the shared URI parser, address
checks and loader from `web/`. The build bundles them into three classic scripts: `background.js`,
`popup.js`, and `page.js`, the only one put into a website. Its functions are the `page` object in
[page.mjs](extensions/shared/page.mjs), and `tabs.mjs` calls them by name.

The extension uses `activeTab`; it does not automatically read every website.
**Open in browser viewer** sends a validated URI to the selected viewer (the
public HTTPS resolver by default) without invoking a native host.
**Adapt links without helper** rewrites only current `t256:` anchors to that
viewer. It does not retrieve content, rewrite page resources, or require a helper
connection/provider grant. Invalid URIs remain unchanged and report an error;
existing link relations are retained. Only HTTPS or loopback HTTP viewer URLs
without credentials, queries or fragments are accepted. The URI is carried in
the viewer's fragment, and the viewer waits for a resolution action. The selected
viewer can read the identifier and inline bytes after navigation. These actions
are included in Safari conversion source; signed Safari installation remains a
release check.

**Keep adapting links on this page** also handles new HTML anchors and changed
`href` values after the popup closes. It scans in batches and fetches nothing.
Reopen the popup to see its state or select **Stop adapting new links**. Stopping
keeps links already adapted, cancels queued work and leaves subsequent page edits
alone. Leaving the page stops watching, including navigation through the browser's
back/forward cache; returning requires enabling it again. Starting it again
replaces the previous watcher. A changed viewer applies to subsequently processed
`t256:` links; already rewritten viewer links retain their existing destination.
This option covers the top document, open shadow roots and accessible same-origin
frames. Inaccessible cross-origin or sandboxed frames, protected browser pages,
restrictive CSP and local-network permission failures are reported explicitly;
closed shadow roots remain inaccessible by platform design. Link-only adaptation
continues to work without granting local provider access. Dynamic resource
adaptation is also available via **Keep adapting resources on this page** /
**Stop adapting new resources** (with a granted helper connection).

“Adapt images, media, and links” handles current images (including `srcset` and
picture sources), audio/video sources, posters, caption tracks, stylesheets, and
navigation references after an explicit click. Source changes reload the affected
media element once, so resources can be selected again. Identical URIs share one
metadata request per adaptation. Attributes changed by the page during retrieval
are left alone, and unavailable content reports the helper's provider diagnostics.
It deliberately leaves existing script tags
alone; use the page loader or gateway for execution order and module support.

Chrome/Firefox native launch integration uses this per-user registration:

```sh
python3 browser-support/run.py install --browser chrome --extension-id YOUR_32_CHARACTER_EXTENSION_ID
python3 browser-support/run.py install --browser firefox --extension-id t256@256t.org
```

Use `edge`, `brave`, or `opera` for other native-host locations. The installed
native manifests allow only the specified extension. Context menus and the
`t256` address-bar keyword open content through the gateway. The keyword requires
the browser's keyword activation gesture; it does not make bare address-bar URIs
universally recognized. Enter either a CID (for example,
`t256 AAAAAAAFaGVsbG8.txt`) or a full URI after activating the keyword. Invalid
identifiers show input guidance and do not launch the native host.

### OS registration

```sh
python3 browser-support/run.py install
python3 browser-support/run.py status
python3 browser-support/run.py uninstall
```

You can also install, update (after moving the helper or upgrading Python), and
remove per-user OS registration directly from the helper settings page under
**Desktop registration**. Pass `--replace` to `install` only when deliberately
overwriting an existing per-user handler installed elsewhere.

To build self-contained per-platform bundles (with optional embedded Python
runtime via `--python-runtime DIR`), while keeping `t256-desktop.zip` usable:

```sh
python3 browser-support/build_packages.py
```

This creates `t256-helper-macos.zip`, `t256-helper-linux.tar.gz`, and
`t256-helper-windows.zip` under `browser-support/dist/packages/`, each with
platform `t256`, `install`, and `uninstall` launchers that automatically prefer
a bundled `runtime/` Python executable when present.

Registration uses an AppleScript `.app` on macOS, per-user URL protocol registry
keys on Windows, and a desktop entry plus `xdg-mime` on Linux. It does not require
administrator access. Python and this checkout must remain at their installed
paths. Uninstallation retains provider settings and cached bytes.

The macOS wrapper is locally ad-hoc signed. It is generated on installation and
does not require a developer signing identity. Safari extension distribution is a
separate signed-containing-app process.

## Public HTTPS fallback

The [URI resolver](../resolve.html) (published at
[`https://256t.org/resolve.html`](https://256t.org/resolve.html) directly from
this repository) extracts inline content and verifies
bytes from public CORS-enabled providers without installation. Its optional
connection field uses the desktop resolver for selected private/local providers.
The resolver also accepts the compatibility alias `web+tcontent:<CID>[.suffix]`.
It replaces that scheme with `t256:` before parsing or retrieving content; CID
case is preserved and suffixes follow the canonical parser's normalization.
For example, `web+tcontent:AAAAAAAFaGVsbG8.txt` maps to
`t256:AAAAAAAFaGVsbG8.txt`. No other alias is accepted, and the RFC parser/helper
continue to require `t256:`.

Select **Enable browser links** on the HTTPS resolver (or a secure local helper
page) to request website registration, then approve it in the browser. The
template uses `resolve.html#uri=%s` on that same origin, with no existing query,
connection or credentials. A successful API call reports a request sent rather
than claiming approval; the browser controls confirmation and defaults. Incoming
links populate the canonical URI field and wait for **Resolve and verify** before
accessing providers. Existing providers and a pasted helper connection can be
selected for that visit. **Remember connection for this session** explicitly saves the validated
connection in this tab's `sessionStorage` and restores it across reloads within
the same tab session, including alias navigation. Connections are never written
to persistent `localStorage`, are not saved automatically, and clear when the
tab closes; restoration does not fetch content. Replace a session URL after
restarting the helper; stale/revoked grants still fail at retrieval. **Forget
session connection** removes the saved URL and clears the field; revoking
provider access requires removing the site's grant in helper settings. If
session storage is blocked, manual connection entry and resolution still work.

Use **Remove browser link handler** where the browser exposes removal, or change
the handler in browser settings. Unsupported/blocked registration leaves manual
resolution usable.

#### Optional Chromium PWA installation and removal

`resolve.html` also links [`resolve.webmanifest`](../resolve.webmanifest) with a
same-origin, scoped `protocol_handlers` entry for `web+tcontent:`
(`./resolve.html#uri=%s`, carrying no query parameters, credentials, or helper
capabilities). Installing the resolver as a PWA is optional and never prompted
automatically; the web page stays fully usable without installing.

- **Install:** Open `resolve.html` over HTTPS (or secure loopback) in a Chromium
  browser that supports installed-PWA protocol handlers, then use the browser's
  address-bar install button or **Optional Chromium app install (PWA) → Install
  resolver app**.
- **Test independently:** Treat OS-level PWA protocol dispatch separately from
  website `registerProtocolHandler()` consent. Probe Edge, Brave, and Opera
  under default settings rather than assuming Chrome parity.
- **Remove:** Uninstall the app from the browser's app management page (for
  example `chrome://apps` or the installed window's app menu → Uninstall) to
  remove its OS-level `web+tcontent:` registration.

Engine tests simulate valid-registration UI outcomes and
exercise real invalid-scheme rejection without registering a handler in the
user's browser; installed-browser consent and external dispatch remain release
checks.

HTML, JavaScript, and SVG previews are text. Downloads use a binary media type,
preserve the original verified bytes, and cannot create an HTML/SVG document under
the resolver page's origin. Bitmap previews use separate temporary URLs.
Shared links contain only the URI in
their fragment, never a helper capability or provider credential.
Use **Cancel retrieval** to stop a pending provider or helper request and retry.
Cancellation clears stale previews/download links, and leaving the page releases
its preview objects. Public providers that time out while streaming content fall
back to the next selected provider; caller cancellation stops the search entirely.
The reader cancels stalled streams and releases their locks. A cancelled browser
request to the helper can leave an already-started provider retrieval running for
other requests that share it.

## Hashbin integration

Hashbin's local documentation specifies `https://256t.us/<CID>[.<ext>]` for public,
cookie-free bytes; `https://hashbin.org/api/content/<CID>` returns metadata.
The helper uses `https://256t.us/<CID>` and applies the suffix locally, including
compound suffixes. HTTP failures, including 404/451/429, participate in provider
fallback. Publishing/authentication APIs are outside this read-only resolver.

## Problem reports

The resolver page, the helper's settings page and the extension popup can show
**Report a problem**, and offer it after something fails. Reporting is off unless
whoever builds a copy sets a topic of their own: then there is no button, and
nothing is recorded anywhere but in the page's memory.

A person sees the whole report first, and it is sent only when they press *Send
report*. It works without signing in. It is encrypted in the browser to the topic
owner's public key and sent to `https://subetha.us`, which cannot read it.

- **In a report:** the version, browser, language and screen size; which buttons
  were pressed; the helper's version, operating system and Python version; the
  helper operations that failed, with their status and error code; error texts that
  are fixed wordings of ours or the browser's; and what the person adds.
- **Never in a report:** content, content identifiers, provider names, paths and
  addresses, credentials, connection URLs, website origins, the addresses of pages
  visited, and any other error text, because it may quote one of these. The same
  values are removed from what the person types where they can be recognized.

The helper keeps its last 50 failures in memory for its settings page, as fixed
names and codes only. It sends nothing itself. A failure before the settings page
can open, such as in the command line, has no report.

To turn it on for the copies you build:

1. Make a topic: `subetha reports init @you/t256-reports`. It prints the topic, its
   public key and how many days it keeps a report. Keep the private key to yourself.
2. Build with those in `T256_PROBLEM_REPORTS`, as JSON with exactly these fields:

   ```sh
   export T256_PROBLEM_REPORTS='{"topic":"@you/t256-reports","key":{"kty":"EC","crv":"P-256","x":"…","y":"…"},"days":30}'
   python3 browser-support/build_distribution.py
   ```

`build_distribution.py`, `build_packages.py` and `build_extensions.py` write it to
`web/problem-reports-config.mjs` before they package anything; `problem_reports.py`
does only that. A wrong value, or a private key, stops the build. Never commit the
file they change: a fork must not send its reports to you, and a test checks that
the committed one is empty. A site that deploys `resolve.html` and `web/` from a
checkout sets the variable on the step that runs `build_distribution.py`. If it has a
Content Security Policy, `connect-src` needs `https://subetha.us`; without that the
report cannot be sent, but the person can still copy or save it.

The extension needs no new permission. The Firefox package stays off whatever the
variable says: its manifest tells Firefox that it transmits no data, and reporting
would mean declaring `technicalAndInteraction` instead.

The client is [vendored](web/vendor/subetha/README.md) and pinned by its hash.

## Shared constants

The URI grammar, media types, languages, limits, port, default provider and
`web+tcontent` alias are declared once, in
[t256_helper/spec.json](t256_helper/spec.json). The helper reads that file.
`python3 browser-support/build_loader.py` writes the same values to `web/spec.mjs`
for the pages and regenerates `web/loader.js`; run it after a change and commit the result.
Extension builds bundle the same modules. `check_structure.py literals` refuses these values elsewhere.

Provider types are declared there too (`provider_types`: label, location field, options,
and whether files can be indexed or an index imported). To add one, declare it and name its
functions in `IMPLEMENTATIONS` in [t256_helper/providers.py](t256_helper/providers.py);
validation, the `add` command and the settings page read the declaration.

Failure codes are declared there as well (`failures`): each provider code with its reason, the
reasons for HTTP statuses, which of them mean missing authentication, and the codes clients see.

A few copies cannot read the file: `implementations/ecmascript/uri.mjs`, which stays
byte for byte the same as in curtcox/256t.org, and static HTML and manifests.
`tests/test_spec.py` compares those with the spec, and `tests/parity.test.mjs` sends
the same input through the Python and JavaScript implementations.

## Structural checks

Section 6 of [TASKS.md](../TASKS.md) removed copied code, repeated constants and long condition
chains. The checks chosen here keep them from returning. Each candidate was run on the code before
that work (`58db528`) and after it, on 2026-12-24, leaving out tests, vendored and generated files:

| Concern | Choice | Cost | Before | After |
| --- | --- | --- | --- | --- |
| Copied code | jscpd 5, at least 30 tokens and 4 lines | 0.3 s | 15 clones, 761 tokens | 5 clones, 203 tokens |
| Python complexity above 10 | ruff `C901` | under 0.1 s | 7 functions, the worst 31 | 5 functions, the worst 22 |
| JavaScript complexity above 10 | ESLint `complexity` | 1 to 6 s | 18 functions, the worst 35 | 12 functions, the worst 24 |
| Python module boundaries | import-linter layers | 2 s | not measured | one-way, no cycles |
| JavaScript module boundaries | dependency-cruiser | 3 s | not measured | no violations |
| Spec constants written elsewhere | our own check, which reads the spec | 1 to 4 s | 87 | 1, the demo page's own link |

The clone counts are at 30 tokens. The check uses 40, because at 30 jscpd also reports lists of imports.

Not chosen:

- **semgrep** took 43 s, installs hundreds of megabytes, and its rules would repeat the very
  constants they forbid. Python's `ast` module and an ESLint rule can read them from `spec.json`.
- **PMD CPD** needs a Java runtime for what jscpd already does. It was not run.
- **ruff `PLR0912`, `PLR0911` and `PLR0915`** named only functions that `C901` names too.

`check_structure.py` runs them (after `npm --prefix browser-support ci` and
`pip install -r browser-support/requirements-checks.txt`) and CI requires it.
A release is not published unless it passes. What it
still allows is in [structure-baseline.json](structure-baseline.json), which may only shrink: an
improvement fails too, until `check_structure.py --update` lowers the baseline to match.

Complexity is the sum for all functions of one name in a file, so another unnamed one counts too.

The helper's layers are in [.importlinter](.importlinter); a new module must be given a place there.
The contracts for `web/`, `extensions/` and `implementations/` are in
[.dependency-cruiser.cjs](.dependency-cruiser.cjs). Import checks see only imports, and would not
have found the old extension scripts' shared globals, so `t256` globals are counted as well. The
baseline allows five: the page interface, its watchers, the demo, and two in the parser files
shared with 256t.org.

## Validation

These commands apply to the source checkout; the small downloadable runtime
package omits development dependencies and test fixtures.

```sh
PYTHONPATH=browser-support python3 -m unittest discover -s browser-support/tests -v
npm --prefix browser-support test
npm --prefix browser-support ci
browser-support/node_modules/.bin/playwright install chromium firefox webkit
npm --prefix browser-support run test:browsers
```

The dedicated workflow tests resolver/gateway/native framing on macOS, Windows,
and Linux and browser resources on Chromium, Firefox, and WebKit. Tests use local
providers, not live private repositories or credentials.

Manual release checks (see [VALIDATION.md](VALIDATION.md) for the step-by-step
runbook and evidence ledger): clicked and pasted URIs; browser launch prompts; private
windows; provider grants/revocation; disconnected shares; GitHub login/SSO and
credential renewal; signed Safari extension; branded Brave/Opera; installation
and removal on each OS. Native transparent `fetch('t256:…')`, arbitrary dynamic
imports, SVG-internal resources, multipart media ranges, and upstream
browser-engine implementation remain future work.
