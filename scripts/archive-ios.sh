#!/usr/bin/env bash
# Run on the provisioned signing Mac. Export locally without uploading.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${LENLU_APPLE_TEAM:?Apple distribution team required}"
: "${LENLU_IOS_PROFILE:?App Store provisioning profile name required}"
: "${LENLU_EXPORT_OPTIONS:?Path to App Store Connect export options required}"
[[ $(uname -s) == Darwin && $LENLU_APPLE_TEAM =~ ^[A-Z0-9]{10}$ ]]
options=$(realpath "$LENLU_EXPORT_OPTIONS")
[[ $(plutil -extract method raw "$options") == app-store-connect ]]
[[ $(plutil -extract destination raw "$options" 2>/dev/null || echo export) == export ]]
node scripts/release.mjs check
node scripts/mobile.mjs --ios
version=$(node -p "require('./package.json').version")
out="$PWD/dist/ios-$version"
mkdir -p "$out"
archive="$out/Lenlu-DLP.xcarchive"
cd ios
xcodegen generate
xcodebuild -project LenluDLP.xcodeproj -scheme LenluDLP -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" DEVELOPMENT_TEAM="$LENLU_APPLE_TEAM" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY='Apple Distribution' \
  PROVISIONING_PROFILE_SPECIFIER="$LENLU_IOS_PROFILE" archive
app="$archive/Products/Applications/LenluDLP.app"
codesign --verify --strict --deep "$app"
[[ $(plutil -extract CFBundleShortVersionString raw "$app/Info.plist") == "$version" ]]
[[ -s "$app/embedded.mobileprovision" ]]
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/export" -exportOptionsPlist "$options"
