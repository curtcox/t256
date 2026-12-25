#!/usr/bin/env python3
"""Build unpacked Chromium, Firefox, and Safari Web Extension sources."""

import argparse
import json
from pathlib import Path
import shutil
import zipfile
from build_loader import uri_bundle
import problem_reports
from t256_helper.spec import SPEC


def build(destination, firefox_protocol_handler=False, safari_native_app=False):
    problem_reports.apply()
    source = Path(__file__).parent / "extensions/shared"
    firefox_extras = Path(__file__).parent / "extensions/firefox"
    for browser in ("chromium", "firefox", "safari"):
        target = Path(destination) / browser
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(source, target, dirs_exist_ok=True)
        (target / "uri.js").write_text(uri_bundle(), encoding="utf-8")
        # The popup translates helper messages with the helper pages' catalogs.
        shutil.copy2(source.parents[1] / "web/i18n.mjs", target / "i18n.mjs")
        shutil.copytree(source.parents[1] / "web/locales", target / "locales", dirs_exist_ok=True)
        for name in ("spec.mjs", "problem-reports.mjs", "problem-reports-config.mjs"):
            shutil.copy2(source.parents[1] / "web" / name, target / name)
        shutil.copytree(source.parents[1] / "web/vendor", target / "vendor", dirs_exist_ok=True)
        if browser == "firefox":
            # The manifest below tells Firefox that this extension sends no data. Reports
            # stay off there until its owner decides to declare technicalAndInteraction.
            (target / "problem-reports-config.mjs").write_text(problem_reports.OFF, encoding="utf-8")
        manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
        if browser == "firefox":
            manifest["background"] = {"scripts": ["uri.js", "background.js"]}
            manifest["browser_specific_settings"] = {"gecko": {"id": "t256@256t.org", "strict_min_version": "128.0", "data_collection_permissions": {"required": ["none"]}}}
            if firefox_protocol_handler:
                # Opt-in only so the extension does not compete with website or OS registrations by default.
                shutil.copytree(firefox_extras, target, dirs_exist_ok=True)
                manifest["protocol_handlers"] = [{
                    "protocol": SPEC["uri"]["browser_scheme"],
                    "name": "t256 extension viewer",
                    "uriTemplate": "handler.html#uri=%s",
                }]
        if browser == "safari":
            if not safari_native_app:
                # Manual connection URL mode by default; --safari-native-app retains
                # nativeMessaging for Xcode containing-app builds with SafariWebExtensionHandler.swift.
                manifest["permissions"].remove("nativeMessaging")
            manifest.pop("omnibox")
        (target / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        with zipfile.ZipFile(Path(destination) / (browser + ".zip"), "w", zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(target.rglob("*")):
                if path.is_file(): archive.write(path, path.relative_to(target).as_posix())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "dist/extensions")
    parser.add_argument("--firefox-protocol-handler", action="store_true", help="Include Firefox-only manifest protocol_handlers entry for web+tcontent:")
    parser.add_argument("--safari-native-app", action="store_true", help="Keep nativeMessaging in Safari manifest for containing-app SafariWebExtensionHandler builds")
    args = parser.parse_args()
    build(args.output, firefox_protocol_handler=args.firefox_protocol_handler, safari_native_app=args.safari_native_app)
