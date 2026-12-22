# Building and checking LENLU DLP

Run commands from the project root. The build jobs create review artifacts for each operating system. They do not publish a release or change the production service. Use Node 24 for the build scripts.

See [Windows and Apple distribution](SIGNING.md) for the signing readiness check, required credentials and TestFlight workflow.

## Rust desktops

Use stable Rust, a native compiler and the platform SDK on the target machine. Windows packaging also needs Inno Setup 6. macOS packaging needs the Xcode command line tools. On Debian or Ubuntu install `libasound2-dev` and `pkg-config` for the native player. Linux needs an X11 or Wayland graphics session, OpenGL, system fonts and preferably an XDG desktop portal. The Rust app draws its own interface and manages media workers directly.

```sh
npm ci
cargo test --locked --release --manifest-path desktop/Cargo.toml
cargo build --locked --release --manifest-path desktop/Cargo.toml
node scripts/desktop.mjs
node scripts/test-bundle.mjs
```

On Windows run `./rebuild.ps1 -Platform Windows` in place of the build and bundling commands. On each Mac architecture run the build natively. The builder verifies yt-dlp and the compressed FFmpeg assets against pinned SHA-256 values. Node is bundled as a JavaScript runtime for yt-dlp. No Node service is started. Check media toolkit licenses before public distribution. The package smoke test creates a two-second clip on loopback and checks metadata, MP4, MP3 and both durations with FFprobe.

Windows produces an installer under `installer/`. On Linux, run `bash scripts/linux.sh` for Debian, AppImage and checksums after building the portable archive. Linux packages and macOS DMG and ZIP files are under `dist/`. For a manual Linux review extract into a dedicated folder called `Lenlu-DLP-linux-x64`, then run `./Lenlu-DLP --check-tools` and `./Lenlu-DLP` there. The macOS review app is ad hoc signed. Use a Developer ID and notarize before general distribution. Sign the Windows installer with the publisher certificate before public distribution.

For the layout regression tests on Linux, run `TEST_CHROME="$(command -v google-chrome)" node tests/interface.mjs` with a local Chrome installation used only for testing. This mobile interface test uses a local simulated host and checks rendered controls, notification settings, stats, the queue and batch navigation at phone, tablet and desktop sizes. Set `SHOTS` to an existing directory to capture screenshots. It complements the native engine tests.

### Classic desktop layout

[Full desktop](validation/desktop-home.png) · [Compact desktop](validation/desktop-compact.png)

These are native egui renders of the workspace in a disposable, empty profile. The application still checks consent and the signed license before showing the workspace. To repeat the render check on Linux with X11 and OpenGL, use the following command.

```sh
LENLU_SHOTS="$PWD/dist/screens" LENLU_WIDTH=1366 cargo test --locked --release --manifest-path desktop/Cargo.toml native_terminal_screens -- --ignored
```

Check widths of 720, 960, 1024, 1280 and 1366. The LENLU GROUPS mark is 48 logical pixels wide, centered beneath the outer panel. It stays visible when scrolling content or opening the command drawer.

## Mobile

Android uses the current system bar, keyboard and cutout insets. iOS anchors the web view to the safe area. Both add a third of the safe top inset as clearance, capped at 16 dp on Android or 16 points on iOS. A zero top inset produces no extra space. Rotate with the keyboard open and verify that the header remains clear of the camera and the bottom controls remain reachable. The HTML layer should never apply the top inset again.

```sh
npm ci
npm test
npm run mobile
cd android
./gradlew :app:assembleDebug :app:assembleDebugAndroidTest
./gradlew :app:connectedDebugAndroidTest
```

Android needs JDK 17, SDK 35 and Gradle 8.11.1. The connected tests need a clean supported device or emulator. They check the consent page and local transfer engine, including byte-for-byte download and MP3 conversion. Test builds use a debug certificate.

For a production APK configure a secure keystore file through `ANDROID_KEYSTORE`, plus `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. The version-tag job decodes `ANDROID_KEYSTORE_B64` into a temporary file. The version-tag workflow also builds the App Bundle and checks both signatures against an independently verified replacement certificate digest in `ANDROID_SIGNER_SHA256` (64 hex digits). Keep signing material outside the source tree. Treat the previously exposed key as compromised. Arrange supported key rotation or a new distribution identity before shipping. Android normally rejects an update with an unrelated signature. Users may need to export their files before reinstalling.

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

### Release checks

Use Node 24. Run `node scripts/release.mjs next minor` to compare the proposed feature release with the latest published stable version. Use `patch` or `major` for other release types. This is a read-only check. `node scripts/release.mjs check` also runs offline and fails on inconsistent app versions, build numbers or tags.

Run `node scripts/measure.mjs` after desktop packaging to check two simultaneous local transfers and real-time decoding. The temporary media is generated locally and discarded after the check.

After verifying publisher signatures, notarization and device tests, put the ten desktop and Android distributions in a clean directory. Run `node scripts/release.mjs checksums DIRECTORY`. This writes a new SHA256SUMS.txt and fails on missing files, empty packages, symlinks and existing output. Keep Apple mobile builds in the approved Apple channel. After publication, run `node scripts/release.mjs feeds DIRECTORY` to verify all six signed channel responses and compare their contents with the local distribution. A digest match alone cannot establish release approval.

### Distribution builds on provisioned hosts

Keep publisher keys in the platform credential store. Start with a clean checkout, Node 24, the platform SDK and the verified release commit. The ordinary review workflow has no publisher credentials. These commands do not publish a release.

- On Windows, open a Windows SDK developer shell. Set `LENLU_SIGNING_THUMBPRINT` to the certificate in the current user's Personal store. Run `./rebuild.ps1 -Platform Windows -Production`. SignTool timestamps the application before packaging and signs the installer afterwards. Both must pass publisher and timestamp verification. The updater requires the installed and proposed publisher certificates to match. Plan manual, verified reinstallation for a certificate change.
- On each Mac, set `LENLU_DEVELOPER_ID` to the full Developer ID Application identity and `LENLU_NOTARY_PROFILE` to a stored notarytool keychain profile. Run the normal Cargo build and then `node scripts/desktop.mjs --production`. Check the signed tools on a clean Mac. The builder signs the nested executables and app with hardened runtime, submits the app, staples it before archiving, and signs, submits and staples the DMG. Test Gatekeeper and media processing on both architectures before promotion.
- For iOS, provision Xcode with the distribution identity and matching profile. Set `LENLU_APPLE_TEAM`, `LENLU_IOS_PROFILE` and `LENLU_EXPORT_OPTIONS` (an absolute path outside the checkout to an App Store Connect export plist with destination export). Run `bash scripts/archive-ios.sh`. Validate the resulting archive with Apple before TestFlight distribution.
- Desktop activation uses the Windows Credential Manager, macOS Keychain or a Linux Secret Service provider. Unlock the credential store before activation or migration. Sign out removes the application's credential and receipt while retaining preferences, downloaded files and the separate OGD installer link.
- Use the title `LENLU DLP v4.6.3` for the proposed tag `v4.6.3`. Leave the historical v4.6.0 tag intact. Once all gates have passed and publication has been authorized, run `node scripts/release.mjs published DIRECTORY` and `node scripts/release.mjs feeds DIRECTORY`. These verify the public asset records and all six channels against local files. A successful check cannot attest to device testing or notarization.

### Package review

Upload the ten verified distributions with the exact `SHA256SUMS.txt` generated by the release script. The published check independently reconstructs its content from the asset digests and compares the uploaded checksum file's size and digest. Keep corresponding source for redistributed components available separately under their license terms. Confirm that the source, patches, build instructions, attribution and redistribution rights cover the actual shipped versions, including FFmpeg, the desktop yt-dlp executable, the mobile frameworks and their dependencies, before approving distribution.

The desktop build includes a runtime crate inventory, font notices, the Node.js license for the installed version and media tool licenses. When changing dependencies, review any missing license text against the crate's source revision. The additional notices in `desktop/notices` cover workspace files omitted by some upstream crate archives. Review unmaintained transitive dependencies separately from reported vulnerabilities. The 4.6.1 lockfile includes paste via optional graphics dependencies, ttf-parser through the font stack, and zbus_names, zvariant and zvariant_derive through desktop services including the Linux credential store.

For an opt-in external audio check on a packaged Linux build, run

```sh
LENLU_TEST_BIN="$PWD/dist/resources/app/bin" cargo test --locked --release --manifest-path desktop/Cargo.toml public_domain_audio -- --ignored
```

This checks metadata, original bytes and MP3 conversion against a [public-domain NASA recording](https://commons.wikimedia.org/wiki/File:Phrase_de_Neil_Armstrong.oga). If the source changes, review the file history and license before updating the digest. Managed desktops can supply an absolute `SSL_CERT_FILE` path to an approved CA bundle for media requests. Certificate verification remains enabled.

### Staging the 4.6.1 correction

The [v4.6.0 record](https://github.com/lenluarun/lenlu-dlp/releases/tag/v4.6.0) was listed as stable with no distribution files. Its [tag build](https://github.com/lenluarun/lenlu-dlp/actions/runs/50427916791) failed at Android signing. The desktop review builds, debug APK and unsigned iOS archive do not qualify for distribution. Retain the historical tag and warning. The correction targets 4.6.1 with build 461. Confirm the release commit and version with the owner. The optional `next` command uses the latest stable record and cannot reserve tags.

For a metadata-only review of a published stable version from v4.6.0 onward, run **DLP release inventory** from the default branch with `review_tag` set to the exact tag and `draft_id` blank. For a current candidate draft, supply only its numeric `draft_id`. A manual run fetches one JSON record. It never downloads distribution files, signs, publishes or changes a release. A failed inventory lists the missing records. A successful inventory still requires independent signature, provenance and installation checks.

1. Verify the signing identities and the previous installations before tagging. For Android distinguish the Play upload certificate from the app signing certificate. This workflow supports one certificate for its APK and AAB. If Play holds another app signing key, do not offer the upload-signed APK as a Play upgrade. Use the supported Play Console key upgrade or upload-key reset for the affected identity. Check the old and replacement fingerprints independently and test signed upgrades on each supported API family. Never import exposed credentials. Review Play restrictions on package installation permission and the target SDK before submission.
2. Set the five Android inputs using Actions secrets. The tag job checks the replacement keystore, password, alias and independently pinned certificate before building. It verifies the APK identity, alignment and signer and checks every signed bundle entry. The Windows and Mac tag jobs require the provisioned credentials described above. Ordinary branch builds remain for review. For iOS compare the archive privacy report for the app, embedded Python runtime and frameworks with the App Store Connect declarations. Verify app-container file timestamps, account data and installation identifiers, SDK redistribution rights and any required corresponding source.
3. After approval of the exact commit on `main`, use the approved tag push to produce all six required jobs in one successful attempt. Save an **unpublished draft** against that existing tag with the title `LENLU DLP v4.6.3` and the [candidate release notes](RELEASE-4.6.3.md). Use the draft workflow below to stage and validate all ten distributions and SHA256SUMS.txt on Actions runners. The separate DLP release inventory workflow can check the draft by numeric release ID.
4. Review the device results, upgrade compatibility and rollback plan. Confirm the Apple destination with the owner. Obtain final publication approval separately. After publication, run `node scripts/release.mjs published` and `node scripts/release.mjs feeds` to verify the public inventory and all six signed update channels using metadata alone. Each downloadable channel must match its published file's size and SHA-256 digest.
5. GitHub permits direct publication in its UI. The release event workflow rechecks newly published current-version releases. On a failed inventory it can mark the unchanged new release as a prerelease and fails the check. It does not delete tags, publish packages or inspect private signing keys. If GitHub denies write access or a release changes during verification, review the failed check manually. The OGD catalogue independently rejects partial inventories.

### Preparing the unpublished draft

For v4.6.1 only, the approved Windows exception produces an unsigned executable and installer on the standard hosted runner. Both must report `NotSigned`, pass installation and media tests, and be identified as unsigned in the notes. Automatic updates still require matching timestamped signatures.

For the v4.6.1 draft, if Mac or Android signing inputs are absent, those platforms must pass their review builds and tests and explicitly report that they withheld the distribution. No ad hoc, unsigned mobile or debug files are staged. Failed jobs and failed signing still block staging. The draft checksum list covers only the staged files. A partial draft cannot pass the full ten-file inventory and must remain unpublished. Never replace a partial checksum list automatically. Resolve conflicts with the owner before completing the draft.

Run `node scripts/release.mjs next patch` before tagging. It should report channels-4.6.2-r1 as the previous release and 4.6.3 as the proposed version. Never move the old tag or use the empty v4.6.0 record as a rollback package. The v4.5.2 record lists two Windows files named for 4.1.3. Neither filename establishes the installed version, publisher or provenance. Retain a tested previous installation and backed-up media. Review the recovery plan for every platform before approval.

For release tag pushes, the optional Actions variables `LENLU_WINDOWS_SIGNING_RUNNER`, `LENLU_MACOS_ARM64_SIGNING_RUNNER` and `LENLU_MACOS_X64_SIGNING_RUNNER` select isolated, disposable GitHub-hosted runners with the corresponding signing provider available. Use a single runner label per variable. Restrict access to approved code and release identities. Never bake private keys into an image. Pull requests, branch pushes and manual package builds use the standard runners. Except for the v4.6.1 draft handling above, missing signing identities block staging. Required signing inputs are listed below.

1. Run [Prepare LENLU DLP release draft](../.github/workflows/prepare-draft.yml) from trusted `main` only after approval. Provide the numeric `draft_id`, `tag` (`v4.6.3`), full reviewed `source_sha` and tag push `package_run` ID. Keep `stage` disabled for a read-only review of the tag, packaging run and file hashes. This job binds the review to the requested ID without reading private draft metadata.
2. Review the file sizes and SHA-256 values. Once staging is authorized, repeat with `stage` enabled. The staging job uses its existing write permission to read the private draft. It repeats the package checks, verifies the draft is newer than stable and matches the reviewed candidate, then rechecks the resulting plan and existing inventory before adding missing files. An inaccessible or mismatched draft stops staging. The packaging, signature, artifact and inventory checks below apply to both workflows. Neither workflow can create a release, edit its notes, change its publication state or change a tag.
3. Keep the draft unpublished throughout staging. GitHub cannot atomically lock a draft and upload an asset. Each upload is preceded by another state check. A conflict or publication stops further uploads. Inspect any partial result before repeating the read-only check. Verify the completed draft with **DLP release inventory** using its ID and no review tag.

### Repairing an existing stable release

[Verify and attach LENLU DLP packages](../.github/workflows/attach-release.yml) is a manual repair tool for the latest existing, mutable, published stable release. Keep using the draft process above for new versions. The repair workflow cannot create a release, restore a prerelease, edit metadata, move a tag or launch a build.

1. Review the full source commit and the successful **LENLU DLP packages** tag push. All six jobs and their required validations must succeed together in one attempt. A partial rerun, branch build, manually dispatched build or collection of runs cannot supply the files. The v4.6.0 run failed and predates these checks. Replaying it or substituting packages from 4.6.1 cannot repair that release.
2. For review, use the workflow on `main` with the exact `tag` (vX.Y.Z), reviewed 40-character `source_sha` and numeric `package_run` ID. Leave `attach` off. Verification reads the latest release and resolves the tag to a commit, checks its ancestry and version, and compares the packaging and verification scripts with the reviewed workflow checkout. The branch in the release's target field is insufficient evidence.
3. Review the results and obtain approval before enabling `attach`. This option makes new files publicly accessible on the existing release. A separate job with write permission repeats verification and requires the same release ID, run attempt, artifact IDs, digests and existing asset inventory as the read-only job in that dispatch. It never replaces or deletes a file.

Only Actions runners retrieve archives. Each tag job stages the exact expected filenames and a `package-record.json` with the source, run, attempt, target, sizes and SHA-256 values. The verifier checks the repository and workflow, job and step outcomes, GitHub's archive digest, exact ZIP membership and the record against the actual bytes. It never runs downloaded code. These records bind files to the reviewed build. Publisher identity is verified by the native signing steps, independently of the checksums.

| Platform | Requirements for a tag build |
| --- | --- |
| Windows x64 | Set the `LENLU_SIGNING_THUMBPRINT` variable. SignTool and a matching trusted private key must be available to the disposable Windows runner. Both application and installer need timestamped Authenticode signatures. |
| macOS Intel and Apple silicon | Both runners need the `LENLU_DEVELOPER_ID` variable and matching private key, plus a notary profile or App Store Connect credentials. Both app and disk image require notarization. |
| Android | Use the five secrets `ANDROID_KEYSTORE_B64`, `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` and `ANDROID_SIGNER_SHA256` with the replacement identity. Only verified release APK and AAB files qualify. |
| Linux x64 | Validate the portable archive, Debian package and AppImage. SHA-256 checks provide integrity only. There is no Linux publisher signature. |
| iOS | The device build and simulator tests must pass. The unsigned archive stays out of the release. Apple distribution is separate. |

Stock hosted runners lack the Windows and Apple publisher keys. The tag job supports [temporary imports](SIGNING.md) from configured encrypted secrets. Missing credentials block the affected release files. Validation failures stop attachment. Debug APKs, screenshots, test reports, unsigned iOS archives and the internal records stay out of the release.

The OGD inventory requires exactly ten distributions and a sorted `SHA256SUMS.txt`. Identical uploaded files are kept. An unexpected name, duplicate, incomplete upload or conflicting digest blocks the operation. The verifier checks the inventory before each append and validates the response and final inventory. GitHub uploads are individually visible and cannot form one atomic transaction. The checksum file is appended last if missing. After interruption, review the existing files and repeat verification. Resolve conflicts separately with the owner.

Run the offline tests from the repository root with Python 3.11+ and Node 24 using `python3 -m unittest discover -s tests -p 'test_release_assets.py'`. They use generated fixtures and a simulated GitHub service.

### Independent verification of the withdrawn 4.6.1 candidate

The withdrawn record contains packages from a different attempt. Preserve it for audit. The [candidate review](../.github/workflows/candidate-review.yml) has read-only access to repository contents and build artifacts. It verifies the pinned tag, source history, run attempt, jobs, package records and exact checksum file from the [package review](https://github.com/lenluarun/lenlu-dlp/actions/runs/50647224730). It never signs, replaces draft assets or changes the update service.

The test installs the signed APK on a fresh Android emulator, checks that the terms page appears, reinstalls the same APK, checks the version and removes it. This covers same-version replacement. A previous production installation with a compatible certificate and real media is still required for an upgrade test.

The temporary review ZIP contains the signed APK and AAB, the unsigned Windows installer, three Linux packages, review notes and checksums. It excludes Apple builds. All six files are for review only. The ZIP is withheld if any byte, expected build attempt, certificate check or emulator check fails. An expired original artifact requires a new build and review.
