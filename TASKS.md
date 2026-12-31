# t256: work

The work list for this repository, in [Tasklines](https://github.com/curtcox/todo/blob/v0.2.0/docs/formats/tasklines.md):
the only record of what is done, in progress and left.
[browser-support/README.md](browser-support/README.md) holds the architecture, protocol constraints,
browser coverage targets and acceptance criteria. Agents: see "Work tracking" in [AGENTS.md](AGENTS.md).

Migrated from [curtcox/256t.org](https://github.com/curtcox/256t.org) on 2026-12-16 as the standalone home for t256 browser and desktop support.

- @curt Owner can:decide,review,release,secrets,ops,legal,manual-test
- @claude Coding agent can:python,js,html,css,shell,tests,docs
- @subetha subetha.us, in ../subetha

## 1. Extension links, viewer and keyword

- [x] Build Chromium, Firefox and Safari Web Extension conversion source from shared code ^ext-build done:2026-10-14 #extension
  Shared code in browser-support/extensions/shared; packaged by browser-support/build_extensions.py.
- [x] Rewrite existing page links and resources (images, stylesheets, media) via helper gateway on explicit click ^ext-adapt-click done:2026-10-14 #extension
  Exercised by the Chromium extension smoke test (browser-support/tests/extension-smoke.mjs).
- [x] Add native-host context menus and validated `t256 <CID>[.suffix]` omnibox keyword input ^ext-keyword done:2026-10-14 #extension
  Accepts bare CIDs and full URIs, preserves CID case and validates with the shared RFC parser before native launch.
  Unit tests cover built Chromium and Firefox background scripts.
- [x] Add configurable browser viewer destination and helper-free link adaptation ^ext-viewer-fallback done:2026-10-14 #extension
  Defaults to the public HTTPS resolver for public/inline content and retains the helper route for private/local content.
- [x] Add opt-in dynamic link watching on the active document with stop and teardown ^ext-watch-links done:2026-10-14 #extension
  Bounded batched scans, burst collapsing, reinjection replacement and zero provider requests; tested with 700 added links in Chromium.
- [x] Extend optional continued adaptation to dynamic page resources ^ext-watch-resources after:ext-watch-links needs:js,tests #extension who:claude done:2026-12-16
  Preserve page edits during retrieval, release resources on teardown, avoid repeated media loads and verify bytes before use.
  Added watch-resources.js and shared t256CreateResourceAdapter in content.js with popup start/stop controls, i18n keys (en/zh_CN/pt_BR), AbortController teardown, in-flight page-edit preservation, deduplicated media.load(), unit and Chromium extension-smoke tests; 22/22 Node and 52/52 Python tests pass.
- [x] Add optional per-site adaptation persistence with explicit site permissions and disable control ^ext-site-persistence after:ext-watch-resources needs:js,tests #extension who:claude done:2026-12-16
  Opt-in only; current link watching remains confined to the active document until granted.
  Added opt-in per-site link adaptation via optional_host_permissions, popup enable/disable controls with host permission request/revocation, tabs.onUpdated auto-activation with revoked-origin cleanup, i18n keys (en/zh_CN/pt_BR), and unit tests; 24/24 Node and 52/52 Python tests pass.
- [x] Define and implement frame and open-shadow-root coverage plus failure reporting ^ext-frames-shadow after:ext-watch-links needs:js,tests #extension who:claude done:2026-12-16
  Report inaccessible frames, protected browser pages, restrictive CSP and local-network permission failures; keep link-only adaptation free of local provider grants.
  Added t256CollectRoots for open shadow roots and accessible same-origin frames across content.js/watch-links.js/watch-resources.js, protected-page validation in navigation.js/popup.js, CSP/local-network failure reporting, zh-Hans/pt-BR translations, unit and Chromium extension-smoke tests; 23/23 Node and 52/52 Python tests pass.
- [x] Connect page-resource adaptation to the loader and gateway for ordered scripts and modules ^ext-loader-scripts after:ext-watch-resources needs:js,tests #extension who:claude done:2026-12-16
  Scripts need ordered loading, explicit module dependency maps and CSP handling beyond link rewriting; verify execution order and bytes before use.
  Added declarative application/t256-importmap support, per-element CSP nonce forwarding and CSP violation directive reporting in loader.mjs/loader.js, plus opt-in t256HydrateScripts in content.js with byte verification before blob execution; 26/26 Node and 52/52 Python tests pass.
- [x] Document capability boundaries for module workers, computed dynamic imports and SVG-internal dependencies ^ext-advanced-resources after:ext-loader-scripts needs:docs #extension who:claude done:2026-12-16
  Track these as separate future capability work rather than claiming transparent script or fetch('t256:…') support.
  Documented capability boundaries table in browser-support/README.md covering ordered classic scripts, static ES module graphs, classic workers, and future work boundaries for module workers, computed dynamic import(), SVG-internal references and transparent fetch('t256:…').
- [x] Design and implement Safari containing-app messaging alongside manual connection URL ^ext-safari-app after:ext-build needs:docs,shell #extension #safari who:claude done:2026-12-16
  Retain the manual connection URL option; do not assume Python native-host registration or an omnibox API on Safari.
  Added SafariWebExtensionHandler.swift (verified with swiftc -parse), extensions/safari/README.md, build_safari_app.sh, and opt-in --safari-native-app flag in build_extensions.py while retaining manual connection URL fallback and keeping omnibox omitted; 27/27 Node tests pass.
- [ ] Validate Firefox extension installation, Mozilla signing and installed keyword behavior ^ext-validate-firefox after:ext-build,ext-keyword who:claude #extension #firefox
  Verify signed package, native messaging, omnibox keyword, private windows and revoked grants in installed Firefox.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. On macOS, in a fresh profile: include install, uninstall, opening links, and the manifest protocol_handlers check from ^web-validate-firefox-manifest.
  Owner 2026-12-31 (asked in session): agents may run this as a guided session with the owner present. Limits: the owner starts the session, signs in, approves, accepts any terms and makes any key personally; agents never type passwords or add money; it shares the $25 total agreed for live checks. Where an agent can't click (Firefox, Safari), read the steps out and record the results. The release sign-off, ^gate-chrome-edge, stays the owner's.
- [ ] Validate Chromium extension compatibility on installed Chrome ^ext-validate-chromium after:ext-build,ext-keyword who:claude #extension
  Verify permissions, unpacked/store installation, native-host discovery, keyword input and private windows in each branded browser.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Chrome only, on macOS, in a fresh profile: include install, uninstall and opening clicked, typed and pasted links.
  Owner 2026-12-31 (asked in session): agents may run this as a guided session with the owner present. Limits: the owner starts the session, signs in, approves, accepts any terms and makes any key personally; agents never type passwords or add money; it shares the $25 total agreed for live checks. Where an agent can't click (Firefox, Safari), read the steps out and record the results.
- [-] Build, sign and validate Safari Web Extension in installed Safari on macOS ^ext-validate-safari after:ext-safari-app,os-macos-app who:curt needs:manual-test,release #extension #safari
  Convert browser-support/dist/extensions/safari with xcrun safari-web-extension-converter, build/sign in Xcode and verify in Safari.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.

## 2. Web handler and compatibility alias

- [x] Document HTML custom-handler restriction on `web+t256:` and adopt `web+tcontent:` alias ^web-alias-spec done:2026-10-14 #web-handler
  Canonical RFC scheme remains t256:; web+tcontent: is the letters-only compatibility alias.
- [x] Implement strict alias adapter and handler entry point in `web/protocol-handler.mjs` and `resolve.html` ^web-alias-adapter done:2026-10-14 #web-handler
  Converts only the recognized alias, preserves CID case, decodes transport once and rejects malformed encodings, unknown aliases and duplicate parameters.
- [x] Add explicit website protocol-handler registration and removal controls ^web-register-ui done:2026-10-14 #web-handler
  Same-origin resolve.html#uri=%s fragment template without queries or helper capabilities; verified by engine tests.
- [x] Reuse verified public, inline and pasted-helper resolution on incoming alias links ^web-alias-resolve done:2026-10-14 #web-handler
  Waits for user provider choice before fetching, clears old previews on hash change and retains canonical t256: in downloads and shared links.
- [x] Add explicit Remember connection and Forget remembered connection controls ^web-remember-connection done:2026-10-14 #web-handler
  Restores validated loopback URL without auto-fetching; see Ecosystem principles task remember-connection for storage policy decision.
- [x] Add negative engine tests for exact `web+t256:` registration rejection ^web-negative-t256 done:2026-10-14 #web-handler
  Verified in Chromium, WebKit and Firefox CI checks without bypassing valid-registration consent.
- [x] Publish canonical, alias and HTTPS resolver examples with fallback guidance ^web-alias-docs done:2026-10-14 #web-handler
  Documented in browser-support/README.md and resolve.html.
- [x] Add optional Firefox `protocol_handlers` extension manifest route to extension viewer ^web-firefox-manifest after:web-alias-adapter,ext-build needs:js,python,tests #web-handler #firefox who:claude done:2026-12-16
  Keep Firefox-specific manifest fields separate from Chromium and Safari packages and avoid competing registrations by default.
  Added opt-in --firefox-protocol-handler flag in build_extensions.py with Firefox-only extensions/firefox/handler.{html,js} (web+tcontent: -> handler.html#uri=%s), kept off by default and out of Chromium/Safari; 20/20 Node and 52/52 Python tests pass.
- [x] Add optional installable Chromium PWA with scoped `protocol_handlers` and install/removal docs ^web-chromium-pwa after:web-register-ui needs:html,js,docs,tests #web-handler #pwa who:claude done:2026-12-16
  Keep resolve.html usable without PWA installation and test OS integration separately from website registration.
  Added resolve.webmanifest with relative same-origin scoped web+tcontent: protocol_handlers, 192/512px PNG icons, browser-support/web/pwa.mjs validation and optional install UI in resolve.html, server/distribution wiring, and install/removal docs; 21/21 Node and 52/52 Python tests pass.
- [ ] Validate real website protocol-handler consent and dispatch in installed Firefox and Chrome ^web-validate-website after:web-register-ui who:claude #web-handler
  Exercise accepted and denied prompts, private windows and browser-settings removal; record address-bar results separately from clicked links.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Firefox and Chrome only; Edge is untested.
  Owner 2026-12-31 (asked in session): agents may run this as a guided session with the owner present. Limits: the owner starts the session, signs in, approves, accepts any terms and makes any key personally; agents never type passwords or add money; it shares the $25 total agreed for live checks. Where an agent can't click (Firefox, Safari), read the steps out and record the results.
- [-] Probe website and PWA protocol-handler support on installed Edge, Brave and Opera ^web-validate-pwa after:web-chromium-pwa who:curt needs:manual-test #web-handler #pwa
  Test under default browser settings rather than inheriting Chrome's support claim.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [-] Validate Firefox extension manifest `protocol_handlers` dispatch in installed Firefox ^web-validate-firefox-manifest after:web-firefox-manifest who:curt needs:manual-test #web-handler #firefox
  Verify clicked alias arrives as canonical t256: and does not conflict with website registration.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Now part of ^ext-validate-firefox.
- [-] Investigate browser-specific exceptions or flags for exact `web+t256:` in isolated profiles ^web-investigate-t256 after:web-negative-t256 who:curt needs:decide,manual-test #web-handler
  Document findings only; never silently enable browser flags. Upstream WHATWG/engine allowlist changes are long-term only.
  Curt chose “Close the exact-scheme investigation and keep the supported paths.” Keep the negative engine checks and test the web alias, HTTPS resolver, and native scheme.

## 3. OS registration, native helper and distribution

- [x] Implement per-user `t256:` scheme registration for macOS, Windows and Linux in `t256_helper/install.py` ^os-scheme-register done:2026-10-14 #os-helper
  Includes automatic helper startup, strict URI parsing, ownership-aware removal and Linux previous-handler restoration.
- [x] Implement verified gateway launch and extension-scoped Chrome-family/Firefox native-host registration ^os-native-host done:2026-10-14 #os-helper
  Native manifests allow only the specified extension ID.
- [x] Run Python helper, gateway and registration unit tests on macOS, Windows and Linux in CI ^os-unit-ci done:2026-10-14 #os-helper
  Configured in .github/workflows/browser-support.yml.
- [x] Improve launch feedback and destination selection in desktop helper ^os-launch-feedback after:os-native-host needs:python,js,tests #os-helper who:claude done:2026-12-16
  Distinguish invalid URI, missing provider/auth, blocked browser launch and expired connection; open in requesting extension when available with default browser/gateway fallback.
  Added typed LaunchError codes (invalid_uri, missing_provider, auth_required, browser_launch_blocked, expired_connection) in desktop.py/server.py/loader.mjs and extension-vs-browser destination selection in dispatch()/background.js; 52/52 Python and 19/19 Node tests pass.
- [x] Package standalone desktop helper runtime with install, update and removal UI for macOS, Windows and Linux ^os-standalone-packages after:os-launch-feedback needs:python,shell,tests,docs #os-helper #packaging who:claude done:2026-12-16
  Keep the existing Python source package (t256-desktop.zip) usable; test spaces/non-ASCII paths, moved installs, existing handler ownership and uninstall after default-handler changes.
  Added build_packages.py (macOS/Linux/Windows bundles with optional embedded Python runtime), moved-install detection and ownership-safe install/update/uninstall in install.py, admin-only /api/registration endpoints and settings Desktop registration UI with i18n, CI packaging step, and Unicode/moved/ownership/default-change tests; 54/54 Python and 27/27 Node tests pass.
- [-] Acquire macOS and Windows code-signing and notarization identities ^os-signing-identities who:curt needs:secrets,ops #os-helper #external
  Required for distributable signed/notarized macOS app and signed Windows installer.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [-] Build signed and notarized macOS app bundle with LaunchServices validation and Safari containing-app path ^os-macos-app after:os-standalone-packages,os-signing-identities,ext-safari-app needs:python,shell,docs #os-helper #macos
  Replaces the locally ad-hoc signed AppleScript development wrapper for end-user distribution.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [-] Build signed per-user Windows installer with safe argument forwarding and native-host discovery ^os-windows-installer after:os-standalone-packages,os-signing-identities needs:python,shell,docs #os-helper #windows
  Avoid administrator requirements and avoid replacing another handler without a deliberate user choice.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [-] Validate Linux desktop entry, `xdg-mime`, portals and Flatpak/Snap sandbox behavior ^os-linux-desktop after:os-standalone-packages who:curt needs:manual-test #os-helper #linux
  Test GNOME and KDE and document dependency and sandbox access limits for mounted shares, launchers and native hosts.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [-] Perform fresh-profile OS dispatch and install/uninstall checks on macOS, Windows and Linux ^os-fresh-profile-checks after:os-launch-feedback who:curt needs:manual-test #os-helper
  Exercise clicked, typed and pasted URIs, prompt accept/deny, browser closed, helper stopped, repeated launches, private windows, provider grants/revocation, disconnected shares and GitHub login/SSO.
  Record browser build, OS version and default settings; classify address-bar search fallback as a limitation.
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. The macOS checks are now part of ^ext-validate-chromium and ^ext-validate-firefox; Windows and Linux are out of scope.
- [x] Build native Swift macOS app bundle, DMG and codesign/notarytool script ahead of signing ^os-macos-app-build after:os-standalone-packages,ext-safari-app needs:python,shell,tests,docs #os-helper #macos who:claude done:2026-12-16
  Added native Swift/AppKit T256HelperApp.swift, Info.plist.in, entitlements.plist, build_macos_app.sh (ad-hoc and Developer ID codesign/DMG/notarytool), and macOS unit test test_native_macos_swift_app_builds_signs_and_passes_smoke_test (13/13 DesktopTests pass).
- [x] Build per-user Inno Setup Windows installer script, builder and signing hook ahead of signing ^os-windows-installer-build after:os-standalone-packages needs:python,shell,tests,docs #os-helper #windows who:claude done:2026-12-16
  Added per-user Inno Setup 6 template windows/t256-helper.iss.in (PrivilegesRequired=lowest, foreign-handler detection, direct Python forwarding, ownership-aware uninstall, Authenticode SignTool hook), build_windows_installer.py, windows/README.md, and unit test test_windows_inno_setup_staging_is_per_user_and_ownership_aware (14/14 DesktopTests pass).
- [x] Add checksum-pinned python-build-standalone runtime embedder and tagged release workflow ^os-embedded-runtimes after:os-standalone-packages needs:python,shell,tests,docs #os-helper #packaging who:claude done:2026-12-16
  Added SHA-256-pinned python-runtimes.json (cpython-3.12.16+20261215 for macos-arm64/x64, linux-x64/arm64, windows-x64), fetch_runtime.py with checksum verification and safe tar extraction, --name-suffix in build_packages.py, .github/workflows/release.yml, and unit tests (15/15 DesktopTests pass).

## 4. Browser coverage and release gates

Every target needs a recorded pass or a documented limitation in browser-support/README.md before being advertised as release-ready.

- [ ] Record release-gate evidence for Chrome and Firefox on macOS ^gate-chrome-edge after:ext-validate-chromium,ext-validate-firefox,web-validate-website who:curt needs:manual-test,release #release
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. This is the one release sign-off, for Chrome and Firefox on macOS.
  - [ ] List Chrome and Firefox on macOS as the supported targets, and every other browser and system as untested ^untested-targets needs:docs who:claude
    Owner 2026-12-31 (asked in session): decided. Update README.md, browser-support/README.md and the ledger in browser-support/VALIDATION.md.
- [-] Record release-gate evidence for Firefox on macOS, Windows and Linux ^gate-firefox after:ext-validate-firefox,web-validate-website,web-validate-firefox-manifest,os-fresh-profile-checks,os-macos-app,os-windows-installer,os-linux-desktop who:curt needs:manual-test,release #release
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. One sign-off for both browsers: ^gate-chrome-edge.
- [-] Record release-gate evidence for Brave and Opera on macOS, Windows and Linux ^gate-brave-opera after:ext-validate-chromium,web-validate-pwa,os-fresh-profile-checks,os-macos-app,os-windows-installer,os-linux-desktop who:curt needs:manual-test,release #release
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [-] Record release-gate evidence for Safari on macOS ^gate-safari after:ext-validate-safari,os-fresh-profile-checks,os-macos-app who:curt needs:manual-test,release #release
  Owner 2026-12-31 (asked in session): release t256 for Chrome and Firefox on macOS only; list every other browser and system as untested. Out of scope for this release.
- [x] Add structured manual validation runbook and evidence ledger for browser and OS release gates ^docs-validation-runbook needs:docs #release who:claude done:2026-12-16
  Added structured manual validation runbook and release-gate evidence ledger in browser-support/VALIDATION.md and linked it from README.md and browser-support/README.md.

## 5. Ecosystem principles and migration

One task per declared deviation or pending audit item in AGENTS.md ("Ecosystem principles"). Remove a deviation from AGENTS.md in the same commit that finishes its task.

- [x] Decide whether "Remember connection" stays session-only or remains a permanent deviation ^remember-connection needs:decide who:curt #principles done:2026-12-16
  PRINCIPLES.md §8.3.3, §10.5. Currently stores the helper's connection URL (a bearer capability) in localStorage (browser-support/web/connection-preference.mjs).
  Owner decided 2026-12-16: switched Remember connection to tab-scoped sessionStorage (scrubbing any legacy localStorage entry), updated resolve.html/resolver.mjs/README.md/protocol-handler-smoke.mjs, and removed the §8.3.3/§10.5 deviation from AGENTS.md.
- [x] Audit cache-write verification in the desktop helper and extensions against PRINCIPLES.md §6.2 ^audit-cache-write needs:python,js,tests #principles who:claude done:2026-12-16
  Carried over from 256t.org's audit-rest for the browser-support scope; update AGENTS.md once verified.
  Audited helper and extensions: added CID+byte verification directly in Resolver.store() with unit test test_cache_write_verifies_cid_and_bytes (51/51 Python tests pass); confirmed extensions do not cache CID bytes.
- [x] Update 256t.org/browser-support and 256t.org/TASKS.md to point to curtcox/t256 ^upstream-256t-org-handoff who:curt needs:decide,ops #external done:2026-12-16
  In repository curtcox/256t.org: decide whether to archive or slim down browser-support/ once this standalone repository is active.
  Owner approved on 2026-12-16: deleted duplicate browser-support/, resolve.html, browser-support.yml, and stale i18n copies from 256t.org; updated 256t.org README.md/AGENTS.md/TASKS.md/DEPLOYMENT.md/i18n to treat curtcox/t256 as system of record and wired 256t.org deploy workflows to fetch resolve.html, resolve.webmanifest, browser-support/web/, and build t256-desktop.zip from curtcox/t256.

## 6. Single source of truth and module boundaries

From the 2026-12-20 architecture review: shared constants and rules are restated in several files and languages, and dispatch is written as long conditional chains. Each fact should live in one declarative place, and copies that must exist in two languages should be checked against each other.

- [x] Add cross-language parity tests for URI grammar, MIME table, language negotiation and defaults ^sst-parity-tests who:claude needs:python,js,tests #architecture done:2026-12-24
  uri.py vs uri.mjs regex and MIME tables, i18n.py vs i18n.mjs negotiate(), and 64 MiB/20 s/port 25600/https://256t.us defaults are restated with no check that they agree; only loader.js drift is checked in CI.
  tests/parity.test.mjs sends the same URIs, language preferences and defaults through both implementations (tests/parity_probe.py): grammar, media types, negotiation, size limit, timeouts, default provider and port. 36 Node and 62 Python tests pass.
- [x] Move protocol constants and defaults into one declarative spec file read by Python and inlined by the JS build ^sst-spec-file after:sst-parity-tests who:claude needs:python,js,tests #architecture done:2026-12-24
  Covers URI grammar, MIME table, languages and aliases, size/time limits, port, default provider and web+tcontent alias (also repeated in build_extensions.py and pwa.mjs). Parity tests then compare against the spec.
  t256_helper/spec.json is read by the helper; build_loader.py generates web/spec.mjs and the classic bundles from it. tests/test_spec.py checks generated files, uri.mjs (kept identical to 256t.org's copy), resolve.html, popup.html and resolve.webmanifest. The extension's own regexes and 20 s timeouts follow in ^sst-extension-parser. 66 Python, 36 Node and WebKit tests pass.
- [x] Replace hand-written t256: regexes in extension scripts with the shared parser ^sst-extension-parser who:claude needs:js,tests #architecture #extension done:2026-12-24
  Looser copies in extensions/shared/background.js:35 and content.js:81-82; uri.js (t256URI) is already bundled into every extension.
  The extension is ES modules that import the shared URI parser, protocol-handler.mjs, a new addresses.mjs and T256Client; build_loader.py bundles them. No t256: pattern, connection check or copy of the loader remains in extensions/. 38 Node, 86 Python and WebKit tests pass; Chromium and Firefox run in CI.
- [x] Define provider types in one registry that drives validation, CLI, retrieval and the settings UI ^sst-provider-registry who:claude needs:python,js,tests #architecture done:2026-12-24
  folder/http/github/git and their required fields are restated in resolver.py:62-64, __main__.py:31,73, providers.py:107,140, settings.mjs:75-76 and settings.html. Registry entries: required field, options, indexable, retrieve function.
  spec.json declares each type's label, location field, options, indexable and importable; providers.py binds the functions, and validate_config, the add command, retrieval and the settings page (form options, defaults, index buttons) read it. tests/test_providers.py covers every type and the browser smoke test adds one. Git's default timeout is now 15 s like the others and the settings page, was 20 s. 70 Python, 36 Node and WebKit tests pass.
- [x] Replace validate_config's conditional chain with a declarative configuration schema ^sst-config-schema after:sst-provider-registry who:claude needs:python,tests #architecture done:2026-12-24
  Keep the standard library only (no third-party runtime dependencies); error messages and the translated catalog keys must stay stable.
  t256_helper/config.py lists (test, message) rules per field; provider fields come from the provider's declared type. Compared with the previous validator on 34,265 generated configurations: none accepted by only one of them, and messages differ only in which of two problems is named first. tests/test_config.py also checks that every message is in the web catalogs. 75 Python tests pass.
- [x] Make the helper's HTTP routes and served assets table-driven ^sst-server-routes who:claude needs:python,tests #architecture done:2026-12-24
  server.py do_GET has four overlapping asset sets with separate MIME/CSP logic and an if-chain repeating admin checks. One table: path, access (public/admin/capability), handler, MIME, CSP; stop reaching into the repository with ASSETS.parents[1].
  assets.py lists every public file with its policy and api.py every management operation; server.py looks both up. 5,325 requests sent to the old and new servers gave the same status, headers and body, except that locale files now carry the helper's content policy like the scripts beside them. tests/test_routes.py checks that each operation needs the settings capability and that every module a served page imports is served. 80 Python and WebKit tests pass.
- [x] Declare provider failure codes, HTTP statuses and their mapping to client error codes in one table ^sst-failure-codes who:claude needs:python,js,tests #architecture done:2026-12-24
  failure_details in resolver.py and the auth_required/missing_provider classification in server.py duplicate code lists; clients and locales should consume the same table.
  spec.json declares provider codes and reasons, HTTP reasons, authentication codes and client codes; failures.py applies them for the server and native host, and problem reports and the extension read the same table. The native host now says provider_unavailable, as the server did, when enabled providers lack the content; it said missing_provider. Problem reports also keep the fixed codes origin_not_granted and helper_error. tests/test_failures.py checks every code used in Python, JavaScript and Swift, and that each reason is translated. 84 Python and 36 Node tests pass.
- [x] Check or generate extension _locales against the web message catalogs ^sst-extension-locales who:claude needs:python,js,tests #architecture #i18n done:2026-12-24
  extensions/shared/_locales/*/messages.json is a third catalog format; assert every language in the web catalogs has an extension locale and shared strings agree.
  Checked, not generated: browsers need their own format and only four strings are shared. tests/test_i18n.py asserts that every language in the spec has a complete locale with its tag and placeholders, that shared text is translated as in the web catalogs, and that each message is used with the same English text. 88 Python tests pass.
- [x] Replace globalThis.t256* coupling between extension scripts with an explicit, tested interface ^sst-extension-interfaces who:claude needs:js,tests #architecture #extension done:2026-12-24
  Three built scripts (background.js, popup.js, page.js) replace five hand-kept injection lists. Only page.js enters websites; it exposes one object, t256Page, declared in page.mjs. tests/extension.test.mjs runs the built scripts and checks that every function the popup and background call exists.
- [x] Approve an AGENTS.md rule that constants and dispatch rules live only in the spec and registries ^sst-agents-rule after:sst-spec-file,sst-provider-registry who:curt needs:decide #architecture done:2026-12-24
  Claude can draft the wording; adding a literal or branch outside the spec/registry would then be a review failure.
  Draft for AGENTS.md: "## Constants and dispatch — A value in t256_helper/spec.json is written only there. Choose between provider types, commands, routes, settings or failure codes through their table (providers.py IMPLEMENTATIONS, __main__.py command(), api.py OPERATIONS, assets.py ASSETS, config.py rules, spec.json failures), not with a new branch. check_structure.py enforces the values and limits complexity; raise its baseline only by hand, with the reason in the commit."
  Approved by the owner on 2026-12-24 as drafted; added to AGENTS.md under Constants and dispatch.

## 7. Structural checks in build and release

Tools in CI and release that would have flagged the section 6 issues, so new duplication, literals and bypassed module boundaries fail the build instead of accumulating.

- [x] Evaluate tools that detect duplication, banned literals, complexity and module-boundary violations ^tools-survey who:claude needs:python,js,docs #tooling done:2026-12-24
  Candidates: jscpd or PMD CPD (clones across Python and JS), semgrep custom rules (literals outside the spec), ruff C901/PLR0912 and eslint complexity (long conditional chains), import-linter and dependency-cruiser (module contracts). Record choice, cost and baseline counts in browser-support/README.md.
  Ran jscpd, ruff, ESLint, semgrep, import-linter and dependency-cruiser on the code before and after section 6. Choice, cost and counts are in browser-support/README.md under Structural checks. semgrep rejected (43 s, rules repeat the literals); PMD CPD not run (needs Java, same job as jscpd).
- [x] Add clone detection to CI with a ratcheting baseline ^tools-duplication after:tools-survey who:claude needs:python,js,tests #tooling done:2026-12-24
  browser-support/check_structure.py runs jscpd (40 tokens, 4 lines) against structure-baseline.json, which may only shrink, in a new CI job. The baseline is empty: the packaging file list and the extension's result code, the last clones, are shared now. A planted copy fails it. 92 Python and 38 Node tests pass.
- [x] Add CI rules forbidding spec constants and provider-type literals outside the spec file and registries ^tools-literal-rules after:tools-survey,sst-spec-file,sst-provider-registry who:claude needs:python,js,tests #tooling done:2026-12-24
  check_structure.py literals reads the forbidden values from spec.json: provider types (except in the providers.py registry), schemes, language codes, port, limits (also written as products), viewer and default provider. Python through ast, JavaScript through an ESLint rule. It finds 87 in the code before section 6 and 1 now, the demo page's own link. Failure codes and media types are names code may use; test_failures.py checks the codes.
- [x] Add complexity limits for Python and JS to CI with a ratcheting baseline ^tools-complexity after:tools-survey who:claude needs:python,js,tests #tooling done:2026-12-24
  check_structure.py complexity allows at most 10 paths per function (ruff C901, ESLint complexity). The two worst were split first: the command line (22) is now one function per command, with the same output, errors and exit codes on 36 commands, and the extension's resource adapter went from 24 to 11. 16 functions remain in the baseline, the worst 17; it may only shrink. 96 Python, 38 Node and WebKit tests pass.
- [x] Enforce module-boundary contracts for the helper and web/extension code in CI ^tools-boundaries after:tools-survey who:claude needs:python,js,tests #tooling done:2026-12-24
  check_structure.py boundaries: import-linter holds the helper to one-way layers, and every module must be given one; it must use only the standard library. dependency-cruiser holds web/, extensions/ and implementations/ to nine contracts, for example that the script put into websites reaches no extension API, settings or reports. Shared t256 globals are counted; five are allowed. Planted violations of each contract were reported.
- [x] Run the structural checks in the release workflow and block releases on regressions ^tools-release-gate after:tools-duplication,tools-literal-rules,tools-complexity,tools-boundaries who:claude needs:shell,tests #tooling #release done:2026-12-24
  Wire into .github/workflows/release.yml and browser-support.yml; checkouts use plain git because the repository uses SHA-256 objects.
  structure.yml is one reusable workflow that browser-support.yml and release.yml both run; publish needs it. A release run started by hand (without a tag, so nothing was published) passed it: https://github.com/curtcox/t256/actions/runs/51704590883

## Diagnostics

- [x] SubEtha releases its diagnostics client (its ^diag-client) ^diag-ready who:subetha #external done:2026-12-27
  SubEtha's client is on its main and live, 2026-12-23
  Finished in subetha as ^diag-client on 2026-12-23 (tasklines audit --fix)
- [x] "Report a problem": send a diagnostic log through SubEtha ^diagnostics needs:tests who:claude after:diag-ready done:2026-12-23
  Owner decisions 2026-12-22. An app sends a log only when the person agrees: they press "Report a problem", or accept the offer made after an error. They see exactly what will be sent first. Tokens, keys and message contents are always removed. Reports are encrypted on the sender's device; only the topic's owner, and agents the owner gives a read-only key, can read them. Everyone can report, signed in or not. An unpaid user can send 5 reports an hour and 20 a day from one device; a report sent in parts counts once.
  Use SubEtha's diagnostics client, with this app's topic in its configuration (none in a fork until its owner sets one), and record this app's own steps and errors. Cover the resolver page, the extensions and the desktop helper. Leave out content and the addresses of pages visited. Test that reporting works signed out, that planted secrets are removed, and that nothing is sent without agreement. Disclose it where the app says what it sends.
  Claimed with --force while ^diag-ready is unticked: SubEtha's client is on its main and live, and ^diag-ready is not ours to tick.
  The resolver page, the helper's settings page (with the helper's own recent failures, by code) and the extension popup. Off until the owner makes a topic with `subetha reports init @you/t256-reports` and builds with it in T256_PROBLEM_REPORTS; none is set or committed. Firefox's package stays off: its manifest declares no data collection, which is the owner's decision. Tests open the sealed report and find no planted content, identifier, provider, connection URL or origin; Python, Node and Chromium suites pass.
- [x] Translate the Firefox protocol handler page like the popup ^translate-firefox who:claude needs:js,tests #extension #i18n done:2026-12-31
  Done 2026-12-31: handler.html and handler.mjs use _locales in English, Brazilian Portuguese and Chinese, through the code the popup uses (api.mjs). Tests cover the texts and all three languages. A native speaker has not read the new translations.
