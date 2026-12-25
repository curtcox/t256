# Manual Browser & OS Validation Runbook

Automated unit tests and Playwright engine checks verify protocol parsing, byte
verification, gateway isolation, and extension scripts, but **do not establish**
installed-browser protocol prompts, address-bar behavior, extension signing,
LaunchServices / registry / `xdg-mime` delivery, or Safari notarization.

Record pass/limitation evidence here as each manual task in
[`../TASKS.md`](../TASKS.md) is exercised. Every target in the coverage matrix
needs a recorded pass or documented limitation before being advertised as
release-ready.

## Test fixtures

Use these canonical test vectors during every manual run:

| Vector | Value | Expected result |
|---|---|---|
| Inline text | `t256:AAAAAAAFaGVsbG8.txt` | Opens/verifies `hello` (5 bytes) with zero network provider requests |
| Mixed-case suffix | `T256:AAAAAAAFaGVsbG8.TXT` | Normalizes scheme/suffix to `t256:AAAAAAAFaGVsbG8.txt` while preserving CID case |
| Web alias | `web+tcontent:AAAAAAAFaGVsbG8.txt` | Arrives at resolver/extension handler as `t256:AAAAAAAFaGVsbG8.txt`; waits for explicit user action |
| Invalid alias (negative) | `web+t256:AAAAAAAFaGVsbG8.txt` | Rejected visibly; never fetches content |
| Noncanonical CID (negative) | `t256:AAAAAAABeB` | Rejected visibly; never launches native host or fetches content |
| Missing hashed CID | `t256:AAAAABAA00000000000000000000000000000000000000000000000000000000000000000000000000000000000000` | Structured provider diagnostics (`provider_unavailable` / `not_found`), no raw paths/secrets |

## Pre-test build commands

```sh
python3 browser-support/build_extensions.py
python3 browser-support/build_extensions.py --firefox-protocol-handler --output browser-support/dist/extensions-firefox-handler
python3 browser-support/build_packages.py
```

For macOS native app and Safari containing-app validation:

```sh
./browser-support/build_macos_app.sh --output browser-support/dist/macos
./browser-support/build_safari_app.sh --output browser-support/dist/safari-app
```

---

## 1. Browser extensions (`^ext-validate-chromium`, `^ext-validate-firefox`, `^ext-validate-safari`)

For each installed browser (fresh profile, default settings):

1. **Install**: Load unpacked `chromium/` (Chrome, Edge, Brave, Opera), signed or
   temporary `firefox/manifest.json` (Firefox), or signed containing app (Safari).
2. **Helper-free link adaptation**: Open an HTTP(S) page with valid + invalid
   `t256:` links, click **Adapt links without helper** and **Keep adapting links
   on this page**. Confirm valid links rewrite to the viewer URL, invalid links
   remain unchanged with error feedback, zero provider requests occur, and
   **Stop adapting new links** halts further rewrites.
3. **Per-site persistence**: Click **Always adapt links on this site**, approve
   the browser's per-origin permission prompt, reload, verify links auto-adapt,
   then click **Disable automatic adaptation on this site** and confirm auto-adaptation stops.
4. **Native host & keyword (Chrome/Edge/Brave/Opera/Firefox)**:
   - Register native host: `python3 browser-support/run.py install --browser <name> --extension-id <id>`.
   - Activate `t256` in the address bar; enter `AAAAAAAFaGVsbG8.txt` and full
     `t256:…` URI; confirm verified gateway tab opens in the requesting browser.
   - Enter `AAAAAAABeB`; confirm guidance is shown and native host is NOT launched.
   - Right-click a `t256:` link → **Open with t256**.
5. **Resources, shadow roots & frames**: Grant origin in helper settings, click
   **Adapt images, media, and links** / **Keep adapting resources**, verify
   images/CSS/media load, open shadow roots adapt, and cross-origin/sandboxed
   frames report skipped-frame count.
6. **Private windows & revoked grants**: Repeat link adaptation and helper
   retrieval in a private/incognito window; revoke the origin in helper settings
   and confirm subsequent resource adaptation fails visibly (`expired_connection`).
7. **Safari specifics (`^ext-validate-safari`)**: Verify BOTH manual connection
   URL mode and containing-app `SafariWebExtensionHandler` messaging. Confirm no
   omnibox API is assumed.

---

## 2. Web protocol handler & PWA (`^web-validate-website`, `^web-validate-pwa`, `^web-validate-firefox-manifest`, `^web-investigate-t256`)

1. **Website registration (`^web-validate-website`, Firefox / Chrome / Edge)**:
   - Serve `resolve.html` over HTTPS (or secure loopback).
   - Click **Enable browser links**. Test **Allow**, **Deny**, private window,
     and **Remove browser link handler** / browser-settings removal.
   - Click a `web+tcontent:AAAAAAAFaGVsbG8.txt` link on another page: confirm it
     arrives as `t256:AAAAAAAFaGVsbG8.txt` and waits for **Resolve and verify**.
   - Test typing/pasting `web+tcontent:…` in the address bar and record result
     **separately** from link clicks.
   - Confirm declining or removing registration leaves manual resolution usable.
   - Confirm **Remember connection for this session** persists across reload in
     the same tab, leaves `localStorage` empty, and clears when the tab closes.
2. **Chromium PWA (`^web-validate-pwa`, Chrome / Edge / Brave / Opera)**:
   - Open `resolve.html` over HTTPS, install via browser install icon or
     **Optional Chromium app install (PWA) → Install resolver app**.
   - Launch a `web+tcontent:` link from outside the browser; confirm OS dispatch
     opens the installed resolver window without auto-fetching.
   - Uninstall via `chrome://apps` (or browser app menu) and verify OS handler
     association is removed cleanly.
   - Probe Edge, Brave, and Opera independently under default settings.
3. **Firefox manifest handler (`^web-validate-firefox-manifest`)**:
   - Load the `--firefox-protocol-handler` build temporarily in Firefox.
   - Click a `web+tcontent:` link; confirm `handler.html` opens with canonical
     `t256:` URI, waits for explicit **Open using helper** or **Open in browser
     viewer**, and rejects `web+t256:` / invalid CIDs.
4. **Exact `web+t256:` investigation (`^web-investigate-t256`)**:
   - In isolated browser profiles, record exact rejection behavior (`SecurityError`
     or API absent) and whether any documented browser flag/policy exists. Never
     silently enable flags.

---

## 3. OS scheme registration & desktop helper (`^os-fresh-profile-checks`, `^os-linux-desktop`)

On each OS (macOS, Windows, Linux) in a fresh user profile:

1. **Install / status / update / uninstall**:
   - Install from a directory containing spaces and non-ASCII characters (for
     example `t256 café`).
   - Run `status`, verify installed; move install directory, confirm `status`
     and settings UI **Desktop registration** detect the move, update cleanly.
   - Verify existing third-party handler ownership refusal without `--replace`.
   - Change the OS default `t256:` handler to another app, then run `uninstall`:
     confirm the new default handler is preserved and provider settings +
     verified cache remain intact.
2. **Dispatch matrix**:
   - Clicked `t256:` link from browser (helper stopped → auto-starts; helper
     running → reuses single instance without launch loop).
   - Browser launch prompt accept vs. deny (deny must NOT open content).
   - Typed and pasted `t256:` URI in address bar (classify search-engine
     fallback as a documented limitation and note keyword/viewer alternatives).
   - Browser closed when OS link is opened; repeated rapid launches; private windows.
3. **Providers**:
   - Inline CID, local folder, mounted network share (including disconnected
     share recovery), HTTP base, Hashbin (`https://256t.us`), and authorized
     GitHub (`--use-gh` / `--token-env`, including expired/SSO credential renewal).
4. **Linux desktop specifics (`^os-linux-desktop`)**:
   - Test GNOME and KDE `xdg-mime` / `.desktop` dispatch.
   - Test XDG desktop portals and Flatpak/Snap-packaged browsers; document
     sandbox limits for mounted shares, launchers, and native messaging hosts.

---

## 4. Release-gate evidence ledger

Update the rows below with concrete evidence before ticking `^gate-chrome-edge`,
`^gate-firefox`, `^gate-brave-opera`, and `^gate-safari` in [`../TASKS.md`](../TASKS.md).

| Target | OS / Version | Browser build | Extension | Web handler / PWA | OS `t256:` handler | Status | Notes / Limitations |
|---|---|---|---|---|---|---|---|
| Chrome (macOS) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Chrome (Windows) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Chrome (Linux) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Edge (macOS / Win / Linux) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Firefox (macOS / Win / Linux) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Brave (macOS / Win / Linux) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Opera (macOS / Win / Linux) | _pending_ | _pending_ | _pending_ | _pending_ | _pending_ | Pending | — |
| Safari (macOS) | _pending_ | _pending_ | _pending_ | N/A (HTTPS fallback) | _pending_ | Pending | — |
