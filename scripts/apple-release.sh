#!/bin/bash
# The build has already resolved its dependencies. Never echo signing input.
set +x
set -euo pipefail
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
p12=${LENLU_P12_BASE64:-}
pass=${LENLU_P12_PASSWORD:-}
profile=${LENLU_IOS_PROFILE_BASE64:-}
key=${LENLU_APPLE_KEY_BASE64:-}
unset LENLU_P12_BASE64 LENLU_P12_PASSWORD LENLU_IOS_PROFILE_BASE64 LENLU_APPLE_KEY_BASE64
cd "$(dirname "$0")/.."
[[ ${GITHUB_REPOSITORY:-} == lenluarun/lenlu-dlp && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] ||
  fail 'Only disposable LENLU DLP release runners may import credentials.'
version=$(node -p "require('./package.json').version")
case "${1:-}" in
  macos)
    [[ ${GITHUB_REF:-} == "refs/tags/v$version" && ${GITHUB_EVENT_NAME:-} == push ]] ||
      fail 'macOS signing requires the matching version tag.'
    [[ -n ${LENLU_DEVELOPER_ID:-} ]] || fail 'Missing Developer ID Application identity.'
    ;;
  ios)
    [[ ${GITHUB_REF:-} == refs/heads/main && ${GITHUB_EVENT_NAME:-} == workflow_dispatch &&
       ${RELEASE_VERSION:-} == "$version" && ( ${IOS_ACTION:-} == validate || ${IOS_ACTION:-} == upload ) ]] ||
      fail 'iOS distribution requires the current main version and an explicit action.'
    [[ -n $profile && -n $p12 && -n $pass && ${LENLU_APPLE_TEAM:-} =~ ^[A-Z0-9]{10}$ ]] ||
      fail 'Missing Apple Distribution identity, profile or team.'
    ;;
  *) fail 'Select macos or ios.' ;;
esac
if [[ $1 == ios || -z ${LENLU_NOTARY_PROFILE:-} ]]; then
  [[ -n $key && ${LENLU_APPLE_KEY_ID:-} =~ ^[A-Z0-9]{10}$ &&
     ${LENLU_APPLE_ISSUER_ID:-} =~ ^[A-Fa-f0-9]{8}(-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}$ ]] ||
    fail 'App Store Connect team API credentials required.'
fi
[[ $(uname -s) == Darwin && -d ${RUNNER_TEMP:-} ]] || fail 'A disposable Mac is required.'
work=$(mktemp -d "$RUNNER_TEMP/lenlu-signing.XXXXXXXX")
keychain="$work/release.keychain-db"
installed=''
previous=()
cleanup() {
  set +e
  if [[ -n "$installed" ]]; then rm -f -- "$installed"; fi
  if [[ -f "$keychain" ]]; then
    security list-keychains -d user -s "${previous[@]}"
    security delete-keychain "$keychain"
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
if [[ -n $p12 || -n $pass ]]; then
  [[ -n $p12 && -n $pass ]] || fail 'Incomplete certificate inputs.'
  while IFS= read -r path; do
    [[ -z $path ]] || previous+=("$path")
  done < <(security list-keychains -d user | sed -E 's/^[[:space:]]*"//; s/"[[:space:]]*$//')
  [[ ${#previous[@]} -gt 0 ]] || fail 'Cannot restore the signing keychain list.'
  printf '%s' "$p12" | base64 -D > "$work/cert.p12"
  kcpass=$(openssl rand -hex 32)
  security create-keychain -p "$kcpass" "$keychain"
  security set-keychain-settings -lut 3600 "$keychain"
  security unlock-keychain -p "$kcpass" "$keychain"
  security import "$work/cert.p12" -k "$keychain" -P "$pass" -T /usr/bin/codesign >/dev/null
  rm -f "$work/cert.p12"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kcpass" "$keychain" >/dev/null
  security list-keychains -d user -s "$keychain" "${previous[@]}"
  unset kcpass p12 pass
fi
security find-identity -v -p codesigning > "$work/identities"
write_api_key() {
  export API_PRIVATE_KEYS_DIR="$work"
  export LENLU_NOTARY_KEY="$work/AuthKey_$LENLU_APPLE_KEY_ID.p8"
  printf '%s' "$key" | base64 -D > "$LENLU_NOTARY_KEY"
  unset key
}
if [[ $1 == macos ]]; then
  grep -Fq "\"$LENLU_DEVELOPER_ID\"" "$work/identities" || fail 'Developer ID key unavailable or invalid.'
  if [[ -z ${LENLU_NOTARY_PROFILE:-} ]]; then write_api_key; fi
  node scripts/package-macos.mjs
  exit 0
fi

printf '%s' "$profile" | base64 -D > "$work/app.mobileprovision"
unset profile
security cms -D -i "$work/app.mobileprovision" -o "$work/profile.plist"
uuid=$(python3 scripts/ios_profile.py "$work" "$LENLU_APPLE_TEAM")
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
[[ ! -e "$profiles/$uuid.mobileprovision" ]] || fail 'Refusing to replace a provisioning profile.'
installed="$profiles/$uuid.mobileprovision"
cp "$work/app.mobileprovision" "$installed"
export LENLU_IOS_PROFILE="$uuid" LENLU_EXPORT_OPTIONS="$work/ExportOptions.plist"
bash scripts/archive-ios.sh
shopt -s nullglob
ipas=("dist/ios-$version/export/"*.ipa)
[[ ${#ipas[@]} == 1 ]] || fail 'Expected one verified IPA.'
write_api_key
args=(-f "${ipas[0]}" -t ios --apiKey "$LENLU_APPLE_KEY_ID" --apiIssuer "$LENLU_APPLE_ISSUER_ID")
xcrun altool --validate-app "${args[@]}"
if [[ "$IOS_ACTION" == upload ]]; then
  xcrun altool --upload-app "${args[@]}"
  echo 'Uploaded for Apple processing. Confirm processing and tester availability in App Store Connect.' >> "$GITHUB_STEP_SUMMARY"
else
  echo 'Apple validation passed. No upload requested.' >> "$GITHUB_STEP_SUMMARY"
fi
