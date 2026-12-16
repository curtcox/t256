#!/bin/sh
# Build native Swift macOS t256 Helper.app, optional DMG, and optional Developer ID signing/notarization.
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"
MACOS_SRC="$SCRIPT_DIR/macos"

OUTPUT="$SCRIPT_DIR/dist/macos"
BUNDLE_ID="org.t256.helper"
VERSION="0.1.0"
PYTHON_RUNTIME=""
SIGN_IDENTITY=""
NOTARY_PROFILE=""
CREATE_DMG=1
DRY_RUN=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --output) OUTPUT="$2"; shift 2 ;;
    --bundle-id) BUNDLE_ID="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --python-runtime) PYTHON_RUNTIME="$2"; shift 2 ;;
    --sign-identity) SIGN_IDENTITY="$2"; shift 2 ;;
    --notary-profile) NOTARY_PROFILE="$2"; shift 2 ;;
    --no-dmg) CREATE_DMG=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      echo "Usage: $0 [--output DIR] [--bundle-id ID] [--version VER] [--python-runtime DIR] [--sign-identity ID] [--notary-profile PROFILE] [--no-dmg] [--dry-run]"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

APP_DIR="$OUTPUT/t256 Helper.app"
DMG_PATH="$OUTPUT/t256-Helper.dmg"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "Would compile: $MACOS_SRC/T256HelperApp.swift -> $APP_DIR/Contents/MacOS/t256-helper"
  echo "Would bundle runtime assets into: $APP_DIR/Contents/Resources/app"
  if [ -n "$PYTHON_RUNTIME" ]; then echo "Would embed Python runtime from: $PYTHON_RUNTIME"; fi
  if [ -n "$SIGN_IDENTITY" ]; then
    echo "Would sign with Developer ID ($SIGN_IDENTITY) and Hardened Runtime"
  else
    echo "Would ad-hoc sign ($APP_DIR)"
  fi
  if [ "$CREATE_DMG" -eq 1 ]; then echo "Would create DMG: $DMG_PATH"; fi
  if [ -n "$NOTARY_PROFILE" ]; then echo "Would notarize and staple with profile: $NOTARY_PROFILE"; fi
  exit 0
fi

rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"

swiftc -O -framework AppKit "$MACOS_SRC/T256HelperApp.swift" -o "$APP_DIR/Contents/MacOS/t256-helper"

python3 - "$REPO_ROOT" "$APP_DIR/Contents/Resources/app" "$MACOS_SRC/Info.plist.in" "$APP_DIR/Contents/Info.plist" "$BUNDLE_ID" "$VERSION" <<'PY'
import shutil, sys
from pathlib import Path

repo_root = Path(sys.argv[1])
app_dst = Path(sys.argv[2])
plist_in = Path(sys.argv[3])
plist_out = Path(sys.argv[4])
bundle_id, version = sys.argv[5], sys.argv[6]

sys.path.insert(0, str(repo_root / "browser-support"))
from build_packages import collect_runtime_files

for path in collect_runtime_files(repo_root):
    rel = path.relative_to(repo_root)
    dest = app_dst / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, dest)

plist = plist_in.read_text(encoding="utf-8").replace("@BUNDLE_ID@", bundle_id).replace("@VERSION@", version)
plist_out.write_text(plist, encoding="utf-8")
PY

if [ -n "$PYTHON_RUNTIME" ]; then
  cp -R "$PYTHON_RUNTIME" "$APP_DIR/Contents/Resources/runtime"
fi

if [ -n "$SIGN_IDENTITY" ]; then
  codesign --force --deep --options runtime --timestamp --entitlements "$MACOS_SRC/entitlements.plist" --sign "$SIGN_IDENTITY" "$APP_DIR"
else
  codesign --force --deep --sign - "$APP_DIR"
fi

codesign --verify --deep --strict "$APP_DIR"
"$APP_DIR/Contents/MacOS/t256-helper" --smoke-test
echo "Built $APP_DIR"

if [ "$CREATE_DMG" -eq 1 ]; then
  DMG_STAGE="$OUTPUT/.dmg-stage"
  rm -rf "$DMG_STAGE" "$DMG_PATH"
  mkdir -p "$DMG_STAGE"
  cp -R "$APP_DIR" "$DMG_STAGE/"
  ln -s /Applications "$DMG_STAGE/Applications"
  hdiutil create -volname "t256 Helper" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_PATH" >/dev/null
  rm -rf "$DMG_STAGE"
  if [ -n "$SIGN_IDENTITY" ]; then
    codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG_PATH"
  fi
  echo "Created $DMG_PATH"
  if [ -n "$NOTARY_PROFILE" ]; then
    xcrun notarytool submit "$DMG_PATH" --keychain-profile "$NOTARY_PROFILE" --wait
    xcrun stapler staple "$DMG_PATH"
    echo "Notarized and stapled $DMG_PATH"
  fi
fi
