# Building and checking LENLU DLP

Run commands from the project root. The build jobs create review artifacts for each operating system. They do not publish a release or change the production service. Use Node 24 for the build scripts.

## Rust desktops

Use stable Rust, a native compiler and the platform SDK on the target machine. Windows packaging also needs Inno Setup 6. macOS packaging needs the Xcode command line tools. Linux needs a graphics session, sandboxed browser support, GTK, NSS and the normal desktop system libraries. The interface runs in a bundled renderer, connected to the Rust process on a random loopback port with a per-launch session secret. The Rust host performs license checks on media commands. Avoid disabling the browser sandbox.

```sh
npm ci
cargo test --locked --release --manifest-path desktop/Cargo.toml
cargo build --locked --release --manifest-path desktop/Cargo.toml
node scripts/desktop.mjs
node scripts/test-bundle.mjs
```

On Windows run `./rebuild.ps1 -Platform Windows` in place of the build and bundling commands. On each Mac architecture run the build natively. The builder verifies yt-dlp and the compressed FFmpeg assets against pinned SHA-256 values. Node is bundled as a JavaScript runtime for yt-dlp. No Node service is started. The renderer is downloaded by the pinned Playwright version. Check its redistribution terms and the media toolkit licenses before public distribution. The package smoke test creates a two-second clip on loopback and checks metadata, MP4, MP3 and both durations with FFprobe.

Windows produces an installer under `installer/`. Linux and macOS archives are under `dist/`. For a manual Linux review extract into a dedicated folder called `Lenlu-DLP-linux-x64`, then run `./Lenlu-DLP --check-tools` and `./Lenlu-DLP` there. The macOS review app is ad hoc signed. Use a Developer ID and notarize before general distribution. Sign the Windows installer with the publisher certificate before public distribution.

For the layout regression tests on Linux, run `TEST_CHROME="$PWD/dist/resources/app/renderer/chrome" node tests/interface.mjs` after bundling. This test uses a local simulated host and checks rendered controls, notification settings, stats, the queue and batch navigation at phone, tablet and desktop sizes. Set `SHOTS` to an existing directory to capture screenshots. It complements the native engine tests.

## Mobile

```sh
npm ci
npm test
npm run mobile
cd android
./gradlew :app:assembleDebug :app:assembleDebugAndroidTest
./gradlew :app:connectedDebugAndroidTest
```

Android needs JDK 17, SDK 35 and Gradle 8.11.1. The connected tests need a clean supported device or emulator. They check the consent page and local transfer engine, including byte-for-byte download and MP3 conversion. Test builds use a debug certificate.

For a production APK configure a secure keystore file through `ANDROID_KEYSTORE`, plus `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. The version-tag job decodes `ANDROID_KEYSTORE_B64` into a temporary file. Keep signing material outside the source tree. Treat the previously exposed key as compromised. Arrange supported key rotation or a new distribution identity before shipping. Android normally rejects an update with an unrelated signature. Users may need to export their files before reinstalling.

For iOS use Xcode and XcodeGen on a Mac. From the project root run the following after installing the npm dependencies.

```sh
node scripts/mobile.mjs --ios
cd ios
xcodegen generate
xcodebuild -project LenluDLP.xcodeproj -scheme LenluDLP -configuration Release -destination 'generic/platform=iOS' -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO build
```

The device build verifies compilation and framework embedding. It includes a pinned YTDLP package for extraction and FFmpegKit Full for in-process conversion. Confirm framework licenses, privacy declarations and signing before distribution. On a device, check Apple playback and share sheets, storage limits, split stream merging, MP3 export, notification permissions, and the signed update link. Check the six themes with the keyboard open and tap the logo to open the full navigation drawer. The unsigned archive cannot be installed on a phone. Configure a development team, signing certificate and provisioning profile, then archive and distribute through Apple. Check the target device and applicable distribution policies before release.

## Production checks

1. Set the same semantic version in package.json, the Cargo package and lockfile, mobile UI, Android and Apple project metadata, and packaging scripts. Increase the Android version code and Apple build numbers.
2. Verify the OGD license issuer, email delivery and update service as described in [Cloudflare configuration](CLOUDFLARE.md). Check activation, renewal and revocation with test accounts.
3. Verify each distribution signature and package digest. Test an upgrade from the previous version with a saved download. Never publish a debug APK or an unsigned Apple bundle.
4. Check the device-specific update channel after publishing. Preserve the previous package for recovery.

The optional browser preview runs with `npm start` at `http://127.0.0.1:3000/app`. Development needs yt-dlp on PATH or in `YTDLP_PATH`, plus FFmpeg. The desktop and mobile packages are independent of this preview.
