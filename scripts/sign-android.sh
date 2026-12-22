#!/usr/bin/env bash
# Run only on a trusted release tag. Never print key material or CLI passwords.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
fail() { printf '%s\n' "$1" >&2; exit 1; }
version=$(node -p "require('./package.json').version")
[[ ${GITHUB_REF:-} == "refs/tags/v$version" ||
    ( "$version" == 4.6.2 && ${GITHUB_REF:-} == refs/tags/channels-4.6.2-r1 &&
      ${GITHUB_WORKFLOW_REF:-} == lenluarun/lenlu-dlp/.github/workflows/channel-packages.yml@refs/tags/channels-4.6.2-r1 ) ]] || fail 'Signing requires the matching release tag.'
missing=()
for name in ANDROID_KEYSTORE_B64 ANDROID_STORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD ANDROID_SIGNER_SHA256; do
  [[ -n ${!name:-} ]] || missing+=("$name")
done
if (( ${#missing[@]} )); then fail "Missing signing inputs: ${missing[*]}"; fi
[[ $ANDROID_SIGNER_SHA256 =~ ^[A-Fa-f0-9]{64}$ ]] || fail 'Expected a 64-digit signing certificate SHA-256.'
node scripts/release.mjs check
work=$(mktemp -d "${RUNNER_TEMP:?}/dlp-sign.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
export ANDROID_KEYSTORE="$work/release.jks"
printf %s "$ANDROID_KEYSTORE_B64" | base64 --decode > "$ANDROID_KEYSTORE" || fail 'Invalid encoded keystore.'
unset ANDROID_KEYSTORE_B64
# Check the alias, passwords and pinned leaf certificate before invoking Gradle.
java scripts/VerifyAndroid.java keystore || fail 'Keystore, credentials or signing certificate mismatch.'
tools="${ANDROID_HOME:?}/build-tools/35.0.0"
gradle --no-daemon --no-build-cache -p android :app:assembleRelease :app:bundleRelease
unset ANDROID_STORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD ANDROID_KEYSTORE
apk=android/app/build/outputs/apk/release/app-release.apk
aab=android/app/build/outputs/bundle/release/app-release.aab
"$tools/zipalign" -c 4 "$apk"
certs=$("$tools/apksigner" verify --print-certs "$apk")
digest=$(awk '/^Signer #[0-9]+ certificate SHA-256 digest:/ {print $NF}' <<<"$certs")
[[ ${digest,,} == ${ANDROID_SIGNER_SHA256,,} ]] || fail 'APK signer mismatch.'
badging=$("$tools/aapt" dump badging "$apk")
code=$(awk '/^[[:space:]]*versionCode / {print $2}' android/app/build.gradle)
[[ $badging == "package: name='com.lenlu.dlp' versionCode='$code' versionName='$version'"* &&
   $badging != *application-debuggable* ]] || fail 'Incorrect APK identity, version or debug status.'
jarsigner -verify "$aab" >/dev/null
java scripts/VerifyAndroid.java bundle "$aab" || fail 'Unsigned, damaged or incorrectly signed App Bundle.'
mkdir -p dist
cp "$apk" "dist/Lenlu-DLP-$version-Android.apk"
cp "$aab" "dist/Lenlu-DLP-$version-Android.aab"
