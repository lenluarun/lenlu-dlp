# LENLU DLP Classic for Windows x64

Classic opens the original desktop terminal in a private Microsoft Edge app window. Install Edge before running Classic. The installer uses its own Windows entry, folder and shortcuts. To use the portable version, extract the whole ZIP to a writable folder and run `Lenlu-DLP.exe` alongside `resources`. The 4.6.2 packages are unsigned. The [OGD installer](https://ogd.lenlu.me/dlp) checks the setup file against the published size and SHA-256 before asking you to type **INSTALL**. Windows cannot verify the publisher. Keep Windows security protections enabled.

## Signing in

Close any running LENLU DLP desktop instance. Classic shares the current Rust app's per-user license, preferences and download directory. Uninstalling Classic preserves your library. Back up your media and preferences before testing.

Accept the software terms. When an OGD CLI license is present under the same Windows profile, Classic checks it automatically. Otherwise sign in with your OGD username or email and password, create an account or reset the password with the emailed code. A separate renewal key can be entered from the license screen. Use **Ctrl+Shift+L** or **License** in Notifications to return to that screen. Signing out preserves the CLI credential and prevents automatic reactivation with the same credential.

Rust validates the signed, device-bound license and stores the application credential in Windows Credential Manager. Media actions require a current verification. Classic checks its own signed update feed on activation and every six hours while open. Choose **View manual update** in Settings to open the release page. The Windows automatic installer requires a trusted publisher signature.

## Building

The [Windows workflow](../.github/workflows/windows-classic.yml) runs on a disposable Windows x64 runner. A manual run builds and checks the installer and portable ZIP. It cannot publish. For a local build, start with a clean working tree and empty build output, Node 24, the MSVC Rust toolchain, Microsoft Edge and Inno Setup 6.

```powershell
npm ci
cargo test --release --locked --manifest-path desktop/Cargo.toml --features classic-windows
cargo build --release --locked --manifest-path desktop/Cargo.toml --features classic-windows
node scripts/desktop.mjs --classic-windows
node scripts/windows-classic.mjs
node tests/windows-classic.mjs
node scripts/test-bundle.mjs
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" /DClassic installer\setup.iss
```

The installer under `installer/` is renamed with the Classic suffix by the workflow. Keep local builds separate from standard Windows packages.

## Preview scope

Only a push of the dedicated `classic-4.6.1-preview.1` tag can create the one-time prerelease. Its Windows test job must pass. The read-only staging job verifies the original 4.6.1 tag, job results, archive proofs and approved checksum list. It keeps the signed Android APK and AAB and the three Linux files byte-for-byte. The new checksums cover those five packages and the two Classic downloads.

The publishing job rejects an existing tag release, creates a new draft for this preview and compares every uploaded size and SHA-256 digest with staging before publication. A failed upload leaves that draft for inspection. The historical 4.1.3 Windows downloads, withdrawn v4.6.1 draft and production update policy stay unchanged. Apple distribution requires separate signing.
