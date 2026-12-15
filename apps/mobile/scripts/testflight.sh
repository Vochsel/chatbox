#!/bin/bash
# Builds the iPhone app on this Mac and uploads it to TestFlight: `pnpm testflight`.
#
#   pnpm testflight            build and upload
#   pnpm testflight --no-upload   build and sign only
#
# Settings come from apps/mobile/.env.release (copy .env.release.example).
# Signs and uploads with the Apple account Xcode is signed in to (Xcode →
# Settings → Accounts), or with an App Store Connect API key when ASC_KEY_PATH,
# ASC_KEY_ID and ASC_ISSUER_ID are set. App Store Connect picks the build
# number, so there is nothing to bump by hand.
#
# Short on memory or disk? XCODEBUILD_FLAGS="-jobs 4" runs fewer compilers at
# once, and CHATBOX_BUILD_DIR picks where the build goes (about 4 GB).
set -euo pipefail

cd "$(dirname "$0")/.."
UPLOAD=1
[[ "${1:-}" == "--no-upload" ]] && UPLOAD=0

if [[ -f .env.release ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env.release
  set +a
fi

missing=()
for name in APPLE_TEAM_ID CHATBOX_BUNDLE_ID EXPO_PUBLIC_API_URL EAS_PROJECT_ID; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done
if (( ${#missing[@]} )); then
  echo "✗ Set ${missing[*]} in apps/mobile/.env.release (see .env.release.example)."
  exit 1
fi
if [[ "$EXPO_PUBLIC_API_URL" != https://* ]]; then
  echo "✗ EXPO_PUBLIC_API_URL must be an https:// address: phones can't reach $EXPO_PUBLIC_API_URL."
  exit 1
fi

AUTH=()
if [[ -n "${ASC_KEY_PATH:-}" ]]; then
  AUTH=(-authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
fi

WORK="${CHATBOX_BUILD_DIR:-$(mktemp -d)}"
mkdir -p "$WORK"
LOG="$WORK/build.log"
ARCHIVE="$WORK/Chatbox.xcarchive"

echo "› Making the iOS project ($CHATBOX_BUNDLE_ID, server $EXPO_PUBLIC_API_URL)"
CI=1 npx expo prebuild --platform ios --clean >"$LOG" 2>&1 || { tail -30 "$LOG"; exit 1; }

echo "› Building (log: $LOG)"
if ! xcodebuild \
  -workspace ios/Chatbox.xcworkspace \
  -scheme Chatbox \
  -configuration Release \
  -destination "generic/platform=iOS" \
  -archivePath "$ARCHIVE" \
  -derivedDataPath "$WORK/DerivedData" \
  -allowProvisioningUpdates \
  ${AUTH[@]+"${AUTH[@]}"} \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
  CODE_SIGN_STYLE=Automatic \
  COMPILER_INDEX_STORE_ENABLE=NO \
  ${XCODEBUILD_FLAGS:-} \
  archive >>"$LOG" 2>&1; then
  grep -E "error:" "$LOG" | sort -u | head -20
  echo "✗ Build failed. Full log: $LOG"
  exit 1
fi
echo "✓ Archived: $ARCHIVE"
(( UPLOAD )) || exit 0

echo "› Uploading to App Store Connect"
cat >"$WORK/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><true/>
</dict>
</plist>
PLIST
if ! xcodebuild \
  -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" \
  -exportPath "$WORK/out" \
  -allowProvisioningUpdates \
  ${AUTH[@]+"${AUTH[@]}"} >>"$LOG" 2>&1; then
  grep -iE "error" "$LOG" | tail -15
  echo "✗ Upload failed. Full log: $LOG"
  exit 1
fi
echo "✓ Uploaded. Apple takes 5–15 minutes to process it, then it shows in TestFlight."
