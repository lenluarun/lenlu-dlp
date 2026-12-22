# Windows and Apple distribution

[Signing readiness](https://github.com/lenluarun/lenlu-dlp/actions/workflows/signing-readiness.yml) reports which repository inputs are present. It has no checkout and passes only true or false to the runner. A positive result does not verify a certificate, its validity or the account's permissions.

Use [Actions variables](https://github.com/lenluarun/lenlu-dlp/settings/variables/actions) for public identifiers and [Actions secrets](https://github.com/lenluarun/lenlu-dlp/settings/secrets/actions) for private inputs. Store binary secrets as single-line base64. Encoding offers no confidentiality. Keep keys out of source, logs and issue attachments. Restrict release tag creation and access to signing runners to trusted maintainers.

## Windows Classic

Set `LENLU_SIGNING_THUMBPRINT` to the 40 hex digits identifying the issued publisher certificate. Choose one source for its private key.

* For a managed or hardware-backed key, use the `LENLU_WINDOWS_SIGNING_RUNNER` variable to select a disposable GitHub-hosted Windows x64 runner. SignTool must be able to use the matching identity in the current user's Personal store.
* For an existing publisher certificate whose issuer permits export, store the encrypted PFX in `LENLU_WINDOWS_PFX_BASE64` and its password in `LENLU_WINDOWS_PFX_PASSWORD`. The tag job imports only the leaf, signs and timestamps the app and installer, and removes the imported identity. Do not export keys subject to a hardware requirement.

Use the signed installer from OGD once to move from 4.6.2 to the signed edition. Classic retains its original Inno Setup application ID. It checks for updates at startup and every six hours. The signed OGD manifest must match the Windows platform, version, size and SHA-256. Before staging and again before running setup, Windows checks the current installation, both Authenticode signatures, timestamps, matching certificate thumbprints and installer product metadata. A change of publisher certificate requires another verified manual installation.

On a disposable Windows machine, test a signed upgrade from the preceding signed release with saved preferences and sample media. Confirm **Install & Restart** appears after verification, cancellation leaves files unchanged, and reinstallation and removal preserve the sample media. The unsigned 4.6.2 package is never eligible for automatic execution.

## macOS Intel and Apple silicon

Set `LENLU_DEVELOPER_ID` to the full Developer ID Application identity, including its team suffix. Use either the signing runner labels `LENLU_MACOS_ARM64_SIGNING_RUNNER` and `LENLU_MACOS_X64_SIGNING_RUNNER` with provisioned keychains, or the two secrets `LENLU_MACOS_P12_BASE64` and `LENLU_MACOS_P12_PASSWORD` for temporary import on the stock runners.

For both architectures, use a provisioned `LENLU_NOTARY_PROFILE` variable or the team API credentials below. The release tag job signs the embedded tools, app and DMG. It waits for Apple acceptance, staples the tickets and checks Gatekeeper and the extracted ZIP on each architecture.

## App Store Connect

Create a team API key authorized for the required actions. Set the variables `LENLU_APPLE_KEY_ID` and `LENLU_APPLE_ISSUER_ID`. Store the base64-encoded private .p8 file in the secret `LENLU_APPLE_KEY_BASE64`.

For iPhone and iPad, register **com.lenlu.dlp** in the same account. Set the ten-character team variable `LENLU_APPLE_TEAM`. Supply three secrets.

| Setting | Required content |
| --- | --- |
| `LENLU_IOS_P12_BASE64` | Apple Distribution certificate and private key in an encrypted PKCS#12 file |
| `LENLU_IOS_P12_PASSWORD` | Password for that file |
| `LENLU_IOS_PROFILE_BASE64` | App Store Connect provisioning profile for the team, app ID and certificate |

The device and distribution jobs use Xcode 26.2 and verify the iOS 26.2 SDK before building. Update the SDK pin in both workflows together.

Run [iOS App Store Connect](https://github.com/lenluarun/lenlu-dlp/actions/workflows/ios-distribution.yml) on `main` with the exact version and **validate**. The workflow runs simulator checks, verifies the profile and identity, signs the archive, exports and checks one IPA, then asks Apple to validate it. **Upload** repeats validation and submits to Apple for processing. Neither action publishes an IPA on GitHub.

After processing, test the build on iPhone and iPad. Complete any required TestFlight beta review or App Store review. Confirm the exact version and functional public Apple destination. Only then set `DLP_IOS_URL` and `DLP_IOS_VERSION` in the production OGD Worker. Use an HTTPS apps.apple.com app page or testflight.apple.com/join link. Check the iOS response and [channel health](https://ogd.lenlu.me/api/dlp/updates/health).

## Publishing desktop and Android packages

Check the [release procedure](DEPLOYMENT.md#preparing-the-unpublished-draft). Only a version tag matching the source can produce signed desktop packages. The ten distributions and canonical checksum file must pass the complete inventory checks. The separate 4.6.2 release can serve as a predecessor only when its public ID, source and all eight asset records match the reviewed inventory. Do not reuse those packages as new release assets.
