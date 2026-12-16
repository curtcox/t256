# Windows Per-User Inno Setup Installer

`browser-support/build_windows_installer.py` stages the Windows helper bundle
and renders `t256-helper.iss` for [Inno Setup 6](https://jrsoftware.org/isinfo.php).

## Design properties

- **Per-user only (`PrivilegesRequired=lowest`)** — installs under
  `%LOCALAPPDATA%\Programs\t256 Helper` with zero administrator elevation.
- **No silent handler takeover** — inspects `HKCU\Software\Classes\t256\shell\open\command`;
  if another application owns `t256:`, replacing it is an explicit, unchecked opt-in task.
- **Safe argument forwarding** — delegates registration to `t256_helper/install.py`,
  which registers direct `python.exe ... open "%1"` commands rather than routing
  untrusted URIs through `cmd.exe`.
- **Ownership-aware uninstall** — invokes `run.py uninstall` before removing files so
  provider settings and verified cache under `%LOCALAPPDATA%\t256` remain intact,
  and any subsequent third-party default handler change is respected.

## Local unsigned build (Windows with Inno Setup 6)

```powershell
python browser-support/build_windows_installer.py --output browser-support/dist/windows
```

Pass `--python-runtime path\to\python` to embed a relocatable Python runtime inside
`runtime\` so end users do not need a system Python installation. Pass `--stage-only`
to generate the staged directory and `.iss` script without invoking `iscc`.

## Authenticode signing (`^os-signing-identities`, `^os-windows-installer`)

Once a Windows code-signing certificate is configured, pass `--sign-command` to
sign both the embedded uninstaller and the generated `t256-Helper-Setup-<version>.exe`:

```powershell
python browser-support/build_windows_installer.py `
  --output browser-support/dist/windows `
  --python-runtime path\to\python `
  --sign-command 'signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /sha1 THUMBPRINT $f'
```
