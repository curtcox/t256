# Safari Web Extension and Containing-App Messaging

Safari supports two complementary ways to connect the t256 Web Extension to verified content.
Unlike Chromium and Firefox, Safari does **not** use Python native-messaging host manifests and
does **not** expose an `omnibox` address-bar keyword API.

## 1. Manual connection URL (default, no containing-app messaging required)

Running `python3 browser-support/build_extensions.py` builds `browser-support/dist/extensions/safari`
without `nativeMessaging` or `omnibox`:

- **Browser viewer & link adaptation** work immediately with no desktop helper.
- **Page resources & private/local providers** work by granting the site's exact origin in the
  desktop helper's settings page and pasting its loopback connection URL into the popup.

This fallback always remains available even when containing-app messaging is enabled.

## 2. Containing-app messaging (opt-in)

When distributing a signed macOS app bundle, build the Safari extension source with
`nativeMessaging` enabled and convert it into an Xcode project with
[`SafariWebExtensionHandler.swift`](SafariWebExtensionHandler.swift):

```sh
./browser-support/build_safari_app.sh --output browser-support/dist/safari-app
```

How messages flow:

1. The popup sends `{ action: "open" | "settings" | "connection", uri?, origin? }` via
   `browser.runtime.sendNativeMessage('org.t256.helper', payload)`.
2. Safari routes the message to `SafariWebExtensionHandler.beginRequest(with:)` inside the
   containing macOS app extension target.
3. The Swift handler reads `runtime.json` from the shared App Group container
   (`group.org.t256.helper/t256/runtime.json`) or `~/Library/Application Support/t256/runtime.json`,
   verifies the origin is loopback `http://127.0.0.1:<port>`, and forwards the request over loopback
   HTTP to `/api/config`, `/api/open`, or `/api/grant`.
4. If the desktop helper is not running or its runtime token expired, the handler returns a typed
   error (`helper_unavailable` or `expired_connection`) without leaking bearer tokens, leaving the
   manual connection URL field usable.

## Xcode entitlements and signing prerequisites

- Enable **Outgoing Connections (Client)** (`com.apple.security.network.client`) in the Safari Web
  Extension target so `URLSession` can reach the loopback helper on `127.0.0.1`.
- For App Sandbox builds, enable the **App Group** `group.org.t256.helper` on both the containing
  app (or helper launcher via `T256_HOME`) and the Safari Web Extension target so both share
  `runtime.json`.
- Signing and notarization for distribution are tracked in `TASKS.md` (`^os-signing-identities`,
  `^os-macos-app`, `^ext-validate-safari`).
