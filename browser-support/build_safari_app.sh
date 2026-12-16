#!/bin/sh
# Build the Safari Web Extension containing Xcode project with SafariWebExtensionHandler.swift.
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
OUTPUT="$SCRIPT_DIR/dist/safari-app"
BUNDLE_ID="org.t256.helper.safari"
APP_NAME="t256 Safari"
DRY_RUN=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --output) OUTPUT="$2"; shift 2 ;;
    --bundle-id) BUNDLE_ID="$2"; shift 2 ;;
    --app-name) APP_NAME="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help)
      echo "Usage: $0 [--output DIR] [--bundle-id ID] [--app-name NAME] [--dry-run]"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

EXT_STAGE="$OUTPUT/extension-packages"
SAFARI_SRC="$EXT_STAGE/safari"
HANDLER_SRC="$SCRIPT_DIR/extensions/safari/SafariWebExtensionHandler.swift"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "Would run: python3 $SCRIPT_DIR/build_extensions.py --output $EXT_STAGE --safari-native-app"
  echo "Would run: xcrun safari-web-extension-converter $SAFARI_SRC --project-location $OUTPUT --app-name \"$APP_NAME\" --bundle-identifier $BUNDLE_ID --macos-only --no-open --force"
  echo "Would install: $HANDLER_SRC"
  exit 0
fi

python3 "$SCRIPT_DIR/build_extensions.py" --output "$EXT_STAGE" --safari-native-app
xcrun safari-web-extension-converter "$SAFARI_SRC" \
  --project-location "$OUTPUT" \
  --app-name "$APP_NAME" \
  --bundle-identifier "$BUNDLE_ID" \
  --macos-only \
  --no-open \
  --force

FOUND=0
for target in "$OUTPUT"/"$APP_NAME"/*Extension/SafariWebExtensionHandler.swift; do
  if [ -f "$target" ]; then
    cp "$HANDLER_SRC" "$target"
    FOUND=1
    echo "Installed SafariWebExtensionHandler.swift into $target"
  fi
done
if [ "$FOUND" -eq 0 ]; then
  echo "Warning: SafariWebExtensionHandler.swift target not found under $OUTPUT/$APP_NAME" >&2
  exit 1
fi
