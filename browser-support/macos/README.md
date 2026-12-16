# macOS Native App Bundle & DMG Packaging

`browser-support/build_macos_app.sh` builds a native Swift/AppKit `t256 Helper.app`
bundle that registers the `t256:` URL scheme with LaunchServices, bundles the
helper runtime under `Contents/Resources/app/`, and optionally embeds a
relocatable Python runtime under `Contents/Resources/runtime/`.

## Local ad-hoc build (no Apple Developer certificate required)

```sh
./browser-support/build_macos_app.sh --output browser-support/dist/macos
```

This compiles `T256HelperApp.swift`, populates `t256 Helper.app`, ad-hoc signs
it (`codesign --sign -`), verifies the bundle with `--smoke-test`, and packages
`t256-Helper.dmg`.

Pass `--python-runtime /path/to/relocatable-python` to embed Python directly
inside the `.app`, and `--no-dmg` to skip disk-image creation during fast tests.

## Developer ID signing and notarization (`^os-signing-identities`, `^os-macos-app`)

Once an Apple Developer ID Application certificate and `notarytool` keychain
profile are configured:

```sh
./browser-support/build_macos_app.sh \
  --output browser-support/dist/macos \
  --python-runtime /path/to/relocatable-python \
  --sign-identity "Developer ID Application: YOUR NAME (TEAMID)" \
  --notary-profile "t256-notary"
```

When `--sign-identity` is supplied, the script signs embedded binaries and the
`.app` with `--options runtime --timestamp` using `entitlements.plist`, builds
and signs `t256-Helper.dmg`, and when `--notary-profile` is also provided,
submits the DMG via `xcrun notarytool submit --wait` and staples the ticket via
`xcrun stapler staple`.

For the companion Safari Web Extension containing app, see
[`../extensions/safari/README.md`](../extensions/safari/README.md) and
[`../build_safari_app.sh`](../build_safari_app.sh).
