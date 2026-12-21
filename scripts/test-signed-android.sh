#!/usr/bin/env bash
# This is a fresh emulator, never a user's phone or a production profile.
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && $(adb get-serialno) == emulator-* ]]
[[ $(adb shell getprop ro.boot.qemu | tr -d '\r') == 1 || $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]]
dir="$RUNNER_TEMP/review"
package=com.lenlu.dlp
apk="$dir/Lenlu-DLP-4.6.1-Android.apk"
test -f "$apk"
first_launch() {
    adb shell am start -W -n "$package/.MainActivity" | grep -F 'Status: ok'
    for tick in {1..20}; do
        sleep 1
        adb shell uiautomator dump /sdcard/window.xml >/dev/null || continue
        if adb exec-out cat /sdcard/window.xml | grep -Ei 'Before you start|software terms' >/dev/null; then
            adb shell pidof "$package" >/dev/null
            return 0
        fi
    done
    echo "Signed app did not reach the initial terms screen." >&2
    return 1
}
adb install "$apk"
first_launch
adb exec-out screencap -p > "$RUNNER_TEMP/android-first-launch.png"
adb shell am force-stop "$package"
adb install -r "$apk"
first_launch
adb shell dumpsys package "$package" | grep -F 'versionName=4.6.1'
adb uninstall "$package"
