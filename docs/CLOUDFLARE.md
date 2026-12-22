# Cloudflare update service

The OGD Worker hosts the installer commands, activation endpoints and update feed at `https://ogd.lenlu.me`. A static copy of the optional `landing/` directory cannot provide these APIs.

The update feed uses existing Worker requests and the edge cache. It needs no new KV or R2 resources. The Worker caches successful manifests for ten minutes and streams binary downloads without buffering an entire installer. Free plan and upstream limits still apply. The existing OGD database and email service handle activation separately.

Clients check `/api/dlp/updates/{platform}` at launch and every six hours while active. Use `win`, `linux`, `macarm`, `macintel`, `android` or `ios`. The client checks the Ed25519 signature, message type, target platform and numeric version before accepting an update. Desktop and Android also compare the package size and SHA-256 digest. Mobile operating systems retain control of installation. An unavailable feed leaves the current app in place.

## Platform release 4.6.2

The OGD Worker also recognizes the independently pinned [platform release](https://github.com/lenluarun/lenlu-dlp/releases/tag/channels-4.6.2-r1). Its seven assets and checksum file are checked against GitHub release and asset IDs, the commit, names, lengths and hashes. It provides Android and Linux updates. Windows Classic receives a signed version notice at /api/dlp/updates/winclassic. OGD requires explicit consent for the unsigned Classic installer. The automatic Windows updater cannot use that installer.

The health endpoint reports all platforms. Expect an overall 503 until every channel is available. Check the individual platform values and the separate manual Windows Classic status.

## Rollout

- Configure the existing OGD issuer, mail and database bindings. Verify that the issuer matches the embedded public key. Keep the private key only on the service.
- Set `DLP_IOS_URL` and `DLP_IOS_VERSION` after the app has an approved App Store or TestFlight destination.
- Deploy the reviewed service with the generated OGD installers. Test both shell commands with a test account. The production service must recognize the standalone DLP product.
- Use a stable version tag in the form `vX.Y.Z` with unique distribution files named `Lenlu-DLP-X.Y.Z-<suffix>`. Supported suffixes are `Windows-x64.exe`, `Linux-x64.tar.gz`, `macOS-arm64.zip`, `macOS-x64.zip` and `Android.apk`. The channel skips drafts, prereleases and missing or unverifiable assets.
- Test each client with a newer release. Check that a modified package is rejected and that the existing installation and downloaded media remain intact.

No review build publishes a package, deploys a Worker or sends email to production users.
