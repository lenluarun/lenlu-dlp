# Cloudflare update service

The OGD Worker hosts the installer commands, activation endpoints and update feed at `https://ogd.lenlu.me`. A static copy of the optional `landing/` directory cannot provide these APIs.

The update feed uses existing Worker requests and the edge cache. It needs no new KV or R2 resources. The Worker caches successful manifests for ten minutes and streams binary downloads without buffering an entire installer. Free plan and upstream limits still apply. The existing OGD database and email service handle activation separately.

Clients check `/api/dlp/updates/{platform}` at launch and every six hours while active. Use `win`, `linux`, `macarm`, `macintel`, `android` or `ios`. The client checks the Ed25519 signature, message type, target platform and numeric version before accepting an update. Desktop and Android also compare the package size and SHA-256 digest. Mobile operating systems retain control of installation. An unavailable feed leaves the current app in place.

## Rollout

- Configure the existing OGD issuer, mail and database bindings. Verify that the issuer matches the embedded public key. Keep the private key only on the service.
- Set `DLP_IOS_URL` and `DLP_IOS_VERSION` after the app has an approved App Store or TestFlight destination.
- Deploy the reviewed service with the generated OGD installers. Test both shell commands with a test account. The production service must recognize the standalone DLP product.
- Use a stable version tag in the form `vX.Y.Z` with unique distribution files named `Lenlu-DLP-X.Y.Z-<suffix>`. Supported suffixes are `Windows-x64.exe`, `Linux-x64.tar.gz`, `macOS-arm64.zip`, `macOS-x64.zip` and `Android.apk`. The channel skips drafts, prereleases and missing or unverifiable assets.
- Test each client with a newer release. Check that a modified package is rejected and that the existing installation and downloaded media remain intact.

No review build publishes a package, deploys a Worker or sends email to production users.
