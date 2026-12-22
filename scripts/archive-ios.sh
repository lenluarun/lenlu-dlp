#!/usr/bin/env bash
# Run on the provisioned signing Mac. Export locally without uploading.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${LENLU_APPLE_TEAM:?Apple distribution team required}"
: "${LENLU_IOS_PROFILE:?App Store provisioning profile name required}"
: "${LENLU_EXPORT_OPTIONS:?Path to App Store Connect export options required}"
[[ $(uname -s) == Darwin && $LENLU_APPLE_TEAM =~ ^[A-Z0-9]{10}$ ]]
[[ $LENLU_EXPORT_OPTIONS == /* ]]
options=$(realpath "$LENLU_EXPORT_OPTIONS")
[[ "$options" != "$PWD/"* ]]
plutil -lint ios/PrivacyInfo.xcprivacy
[[ $(plutil -extract method raw "$options") == app-store-connect ]]
[[ $(plutil -extract destination raw "$options" 2>/dev/null || echo export) == export ]]
node scripts/release.mjs check
node scripts/mobile.mjs --ios
version=$(node -p "require('./package.json').version")
out="$PWD/dist/ios-$version"
mkdir -p "$out"
[[ ! -e "$out/export" && ! -e "$out/Lenlu-DLP.xcarchive" ]] || { echo 'Use a fresh archive directory.' >&2; exit 1; }
archive="$out/Lenlu-DLP.xcarchive"
cd ios
xcodegen generate
xcodebuild -project LenluDLP.xcodeproj -scheme LenluDLP -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" DEVELOPMENT_TEAM="$LENLU_APPLE_TEAM" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY='Apple Distribution' \
  -derivedDataPath DerivedData LENLU_APP_PROFILE="$LENLU_IOS_PROFILE" archive
app="$archive/Products/Applications/LenluDLP.app"
verify_app() {
  local bundle=$1
  codesign --verify --strict --deep "$bundle"
  codesign -dv --verbose=4 "$bundle" 2>&1 | grep -Fx "TeamIdentifier=$LENLU_APPLE_TEAM" >/dev/null
  [[ $(plutil -extract CFBundleShortVersionString raw "$bundle/Info.plist") == "$version" ]]
  [[ $(plutil -extract CFBundleVersion raw "$bundle/Info.plist") == "$(awk '/CURRENT_PROJECT_VERSION:/ {print $2}' project.yml)" ]]
  [[ $(plutil -extract CFBundleIdentifier raw "$bundle/Info.plist") == com.lenlu.dlp ]]
  [[ -s "$bundle/embedded.mobileprovision" ]]
  codesign -dv --verbose=4 "$bundle" 2>&1 | grep -F 'Authority=Apple Distribution:' >/dev/null
  local ent="$out/verified-entitlements.plist"
  codesign -d --entitlements - "$bundle" > "$ent"
  [[ $(plutil -extract application-identifier raw "$ent") == "$LENLU_APPLE_TEAM.com.lenlu.dlp" ]]
  [[ $(plutil -extract get-task-allow raw "$ent" 2>/dev/null || echo false) == false ]]
  rm -f "$ent"
  plutil -lint "$bundle/PrivacyInfo.xcprivacy"
}
verify_app "$app"
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/export" -exportOptionsPlist "$options"
shopt -s nullglob
ipas=("$out/export/"*.ipa)
[[ ${#ipas[@]} == 1 ]]
stage=$(mktemp -d "$out/verify.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
ditto -x -k "${ipas[0]}" "$stage"
verify_app "$stage/Payload/LenluDLP.app"
