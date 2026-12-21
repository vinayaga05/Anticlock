#!/bin/sh
set -eu

destination="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/GoogleService-Info.plist"
case "$CONFIGURATION" in
  Release) config="$SRCROOT/AnticlockTemp/GoogleService-Info.plist" ;;
  Debug|Staging) config="$SRCROOT/Firebase/$CONFIGURATION/GoogleService-Info.plist" ;;
  *) echo "error: No Firebase config selection for $CONFIGURATION" >&2; exit 1 ;;
esac

if [ ! -f "$config" ]; then
  rm -f "$destination"
  if [ "$CONFIGURATION" = Debug ]; then
    echo "note: Firebase is unconfigured for local Debug builds."
    exit 0
  fi
  echo "error: Add the Firebase configuration at $config." >&2
  exit 1
fi

project_id=$(/usr/libexec/PlistBuddy -c 'Print :PROJECT_ID' "$config")
if [ "$CONFIGURATION" != Release ]; then
  case "$project_id" in
    ""|anticlock-ba9db|gen-lang-client-0632349067)
      echo "error: Use a nonproduction Firebase project for $CONFIGURATION." >&2
      exit 1 ;;
  esac
fi

bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :BUNDLE_ID' "$config")
if [ "$bundle_id" != "$PRODUCT_BUNDLE_IDENTIFIER" ]; then
  echo "error: Firebase config bundle ID must match $PRODUCT_BUNDLE_IDENTIFIER." >&2
  exit 1
fi

mkdir -p "$(dirname "$destination")"
cp "$config" "$destination"
