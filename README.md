<img src="mobile/web/logo.png" width="80" alt="LENLU DLP">

# LENLU DLP 4.6.3 (release candidate)

[Release notes](docs/RELEASE-4.6.3.md) · [Signing and distribution](docs/SIGNING.md) · Current public version **4.6.2**

[Download the signed Android APK](https://github.com/lenluarun/lenlu-dlp/releases/download/channels-4.6.2-r1/Lenlu-DLP-4.6.2-Android.apk) or [view all seven packages and checksums](https://github.com/lenluarun/lenlu-dlp/releases/tag/channels-4.6.2-r1). Install the APK over 4.6.1 without uninstalling. Apple distribution is pending signing and provisioning.

Fetch media information, choose a format and save a file on your own device. Use the app only for copyright-free material when its source permits downloading.

Windows Classic uses the original terminal layout in a private Edge window with a Rust host. Linux uses the native Rust interface. Android loads its bundled media engine on the first media request. The packages work without a separately configured server, Termux or a terminal session.

See the [4.6.2 verification report](docs/validation/4.6.2.md) for file sizes, checksums, interface screenshots and test results.

## Desktop installation

Review the [OGD installer](https://ogd.lenlu.me/dlp) before running these commands in an interactive terminal. Windows Classic requires Edge. The public 4.6.2 installer is unsigned. OGD checks the exact size and SHA-256, then asks you to type **INSTALL** before opening the wizard. Leave Windows security protections enabled.

**Windows x64, PowerShell**

```powershell
irm https://ogd.lenlu.me/dlp | iex
```

**Linux x64**

```sh
curl -fsSL https://ogd.lenlu.me/dlp.sh | bash
```

1. Read the software terms. Sign in or create an OGD account and verify the email code.
2. Choose **Install + activate** and select a version. OGD checks the package before installation.
3. Open LENLU DLP online for the first time. Accept the app terms and let the app check your license.
4. Paste a link or enter a search phrase and choose **Fetch info**. Choose a format, confirm the save folder and download. For a batch, enter one link per line.

Open the account screen or press **Ctrl+Shift+L** (**⌘+Shift+L** on a Mac) to review your DLP license. You can check the current expiry, review the terms, paste an OGD renewal key or recheck the license. On a fresh installation, use **Activate with my OGD account** if the installer did not already link this computer.

The desktop app supports separate video and audio streams, MP3, WAV, FLAC and subtitles. Saved files default to the LENLU DLP folder under Downloads. Updates are checked automatically and verified before you select **Install and restart**. Keep the installed folder name intact so in-place updates can recognize it.

## Android and iOS

Install the signed Android APK or use the approved Apple distribution link. Open the app, read the terms, then sign in or register. Verify the six-digit email code. Enter the separate OGD license key sent to an active account, or an owner-issued renewal key. Mobile license checks require an internet connection.

Tap **Fetch info**, select a format and tap **Download**. In **Library**, tap **Share** to save or export a copy. Export files you want to keep before uninstalling. Android uses the bundled FFmpeg tools. iOS uses FFmpegKit in the app for merging and audio conversion. The iOS player accepts formats supported by Apple. Select MP4 or export a file to a compatible player if necessary.

## Using the classic terminal

The phone navigation bar opens Home, Formats, Batch, Library and Settings. Tap the logo menu for Queue, Stats, the process log and the command console. On desktop, select a workspace from the navigation bar. Use Settings to select a theme or wallpaper. A file with a specific stream ID is downloaded in its original format. Choose an audio preset to convert it.

Open the bell or go to **Settings → Notifications**. Choose alerts for completed downloads, errors, updates and license reminders separately. For alerts outside the app, turn on **System notifications**, allow the system request, then use **Test notification**. Licensing requirements still apply when reminders are disabled. Keep the app open for media jobs and update checks.

To access permitted media that needs a sign-in, you can import your own Netscape-format cookies.txt in mobile Settings. Keep the file private and use **Remove** when finished. Browser cookie extraction is desktop-only. SponsorBlock is optional on all platforms. When enabled, yt-dlp checks the SponsorBlock service for matching YouTube segments. Stream-copy cuts may align to nearby keyframes. Android also supports exporting copies to a folder you select using the system picker.

## Activation and updates

LENLU DLP uses its own 10-day OGD license. Changing devices or reinstalling keeps the account expiry. A previously activated desktop can use a signed receipt offline through the 30-hour grace period after expiry. Contact [OGD support](mailto:lenlugroups@gmail.com) for renewal.

The apps check Cloudflare for signed updates on launch and every six hours while running. Android prefetches updates on unmetered networks and requires system confirmation. Windows Classic 4.6.2 requires a manual upgrade through OGD. The signed Classic build stages verified updates and offers **Install & Restart**. Linux in-app updates require a writable, per-user installation. Update checks do not send media URLs or files to OGD.

See [build and testing instructions](docs/DEPLOYMENT.md), [update service configuration](docs/CLOUDFLARE.md), [software terms](desktop/terms.txt) and [third-party notices](desktop/THIRD-PARTY.txt). Previously released MIT source retains its original permissions.

<img src="landing/brand/lenlu-groups-lockup.svg" width="160" alt="Lenlu Groups">

Developed by LENLU GROUPS · [@lenlugroups](https://www.instagram.com/lenlugroups/)
