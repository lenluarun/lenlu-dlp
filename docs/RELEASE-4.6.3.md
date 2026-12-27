# LENLU DLP 4.6.3

**Release candidate.** The public download is still [4.6.2](https://github.com/lenluarun/lenlu-dlp/releases/tag/channels-4.6.2-r1). Do not distribute review builds.

## Batch review

The desktop and mobile app now show how many items will run and how many lines repeat. Turn on **Skip duplicate lines** to keep only the first copy of each entry in its original position. This ignores empty lines and surrounding spaces. Distinct capitalization and query parameters are preserved. The original list stays editable and the option is off by default.

## Windows Classic

Classic keeps the original interface and the same installer identity. A signed installation checks OGD on launch and every six hours. It downloads the stable installer in the background, verifies the publisher, and offers **Install & Restart** when ready. Finish any running jobs first.

The unsigned 4.6.2 app and portable copies require a one-time manual installation through [OGD](https://ogd.lenlu.me/dlp) after a signed version becomes available. Keep your media and settings in place. Do not uninstall first or bypass Windows security warnings.

## Apple

The macOS Intel and Apple silicon distributions require Developer ID signing, notarization, stapling and Gatekeeper checks. iPhone and iPad use App Store Connect for distribution. An Apple processing or upload receipt alone does not make a build available to users.
