# LENLU DLP 4.6.1

**The 4.6.1 Windows app and installer are unsigned.** Windows may show an unknown publisher warning. This build is for manual installation only. The signed automatic update check stays enabled and will reject it.

Version 4.6.0 had no installers. If you already use LENLU DLP, keep your current installation until you have a verified 4.6.1 package for your device.

## What changed

- On macOS and supported Linux installations, the updater checks the version inside the staged application before replacing your installation. A mismatch stops the update. Windows checks the installer's publisher and timestamp.
- Update checks distinguish Intel Macs from Apple silicon Macs. The desktop preview checks the signed update details for your platform.
- Android checks the update package details before asking you to install. On iPhone and iPad, update links open only in the App Store or TestFlight.

## Choosing a package

| Device | File to use |
| --- | --- |
| Windows x64 | The Windows installer ending in `Windows-x64.exe` |
| Mac with Apple silicon | The `macOS-arm64` disk image or ZIP |
| Mac with an Intel processor | The `macOS-x64` disk image or ZIP |
| Linux x64 | The Debian package, AppImage or portable archive |
| Android | The APK for compatible direct installations. The AAB is for store distribution. |
| iPhone or iPad | Use the approved Apple distribution link. |

## Before you update

Back up your downloads. On Android, use the same installation channel as before. If Android rejects the upgrade, keep your installed copy and export your media before considering a reinstall.

For a direct download, compare the file's SHA-256 digest with the matching entry in `SHA256SUMS.txt`. A checksum verifies file integrity. Linux packages have no publisher signature. Stop if the digest differs or your device warns that the publisher is unexpected.

First activation requires an internet connection. On Linux, unlock your Secret Service credential store before signing in.

Only download media you have permission to save.
