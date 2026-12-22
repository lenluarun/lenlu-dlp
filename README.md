<img src="mobile/web/logo.png" width="80" alt="LENLU DLP">

# LENLU DLP 4.6.2

This is a development candidate. Version 4.6.0 has no installers. Wait for a verified release before installing or upgrading.

Fetch media information, choose a format and save a file on your own device. Use the app only for copyright-free material when its source permits downloading.

The Windows, macOS and Linux apps use a native Rust interface and ship with their media tools. Android starts its bundled runtime automatically. iOS runs its extractor in the app. The packages work without a separately configured server, Termux or a terminal session.

## Desktop installation

These commands become available after the OGD service and the corresponding stable packages are published. They download and run an installer from OGD. Use a regular interactive terminal.

**Windows x64, PowerShell**

```powershell
irm https://ogd.lenlu.me/dlp | iex
```

**macOS, Apple silicon or Intel, and Linux x64**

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

The apps check Cloudflare for signed updates on launch and every six hours while running. Android prefetches updates on unmetered networks and requires system confirmation. Apple controls installation through the App Store or TestFlight. Update checks do not send media URLs or files to OGD.

See [build and testing instructions](docs/DEPLOYMENT.md), [update service configuration](docs/CLOUDFLARE.md), [software terms](desktop/terms.txt) and [third-party notices](desktop/THIRD-PARTY.txt). Previously released MIT source retains its original permissions.

<img src="landing/brand/lenlu-groups-lockup.svg" width="160" alt="Lenlu Groups">

Developed by LENLU GROUPS · [@lenlugroups](https://www.instagram.com/lenlugroups/)
