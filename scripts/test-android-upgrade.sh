#!/usr/bin/env bash
# Only the isolated release emulator can be modified.
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && $(adb get-serialno) == emulator-* ]]
[[ $(adb shell getprop ro.boot.qemu | tr -d '\r') == 1 || $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]]
pkg=com.lenlu.dlp
old="$RUNNER_TEMP/previous.apk"
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 \
  https://github.com/lenluarun/lenlu-dlp/releases/download/channels-4.6.2-r1/Lenlu-DLP-4.6.2-Android.apk -o "$old"
echo "a87b668342928d4cd33aa0ecc0864a6914db316de3042919175f9ab987b10cd3  $old" | sha256sum -c -
screen() {
    for tick in {1..20}; do
        sleep 1
        adb shell uiautomator dump /sdcard/window.xml >/dev/null || continue
        if adb exec-out cat /sdcard/window.xml | grep -Ei "$1" >/dev/null; then
            adb shell pidof "$pkg" >/dev/null
            return 0
        fi
    done
    echo "Expected screen missing: $1" >&2
    adb logcat -d -b crash -t 30
    return 1
}
launch() {
    adb shell am start -W -n "$pkg/.MainActivity" | grep -F 'Status: ok'
    screen 'Before you start|software terms'
}
adb install "$old"
launch
adb install -r dist/Lenlu-DLP-4.6.3-Android.apk
adb shell dumpsys package "$pkg" | grep -F 'versionName=4.6.3'
launch
adb shell input keyevent KEYCODE_BACK
screen 'Move LENLU DLP to the background'
adb shell input keyevent KEYCODE_BACK
screen 'Before you start|software terms'
adb shell input keyevent KEYCODE_HOME
launch
adb shell am force-stop "$pkg"
launch
adb uninstall "$pkg"
