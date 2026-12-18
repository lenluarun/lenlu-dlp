# LENLU DLP

LENLU DLP is a local-first media downloader with a desktop wrapper, a Node.js backend, and a responsive browser interface powered by yt-dlp.

**Current version: 4.1.3**

## What It Does

- Fetches media metadata and available streams.
- Downloads video, audio, subtitles, and merged formats.
- Supports batch downloads and a local download queue.
- Provides a searchable format matrix with codec, resolution, bitrate, and size details.
- Includes a local media library and built-in player.
- Stores downloads in a user-selected folder with a native folder-picker dialog (tkinter).
- Tracks session progress and statistics.
- Offers desktop and browser modes with responsive mobile navigation.
- Built-in in-app update notifications via GitHub Releases.
- Reliable process termination and thumbnail download handling.

## Windows Installer

The packaged application is built with PyInstaller and distributed through Inno Setup. The installer includes the Python runtime and application dependencies, so end users do not need to install Python separately.

The installer creates desktop and Start Menu shortcuts, stores packaged settings under `%APPDATA%\LENLU DLP`, and starts a local server on `127.0.0.1`.

FFmpeg is required for stream merging and audio conversion. Install it separately and add it to `PATH` unless it is bundled into the release package.

## Run From Source

Install Node.js 22 or later and a current [yt-dlp release](https://github.com/yt-dlp/yt-dlp/releases/latest). Put `yt-dlp` on `PATH`, place it in the project's `bin/` folder, or set `YTDLP_PATH` to its executable. If you install yt-dlp with pip, use `python -m pip install -U "yt-dlp[default]"` to include its YouTube JavaScript components. FFmpeg on `PATH` is needed for merging and conversion.

```sh
git clone https://github.com/lenluarun/lenlu-dlp.git
cd lenlu-dlp
node server.mjs
```

Open [http://127.0.0.1:3000/app](http://127.0.0.1:3000/app), paste a supported media URL or a search query, and select **FETCH_INFO**. The browser uses the Node server on the same address to fetch metadata and available streams. A regular GitHub repository link does not identify a media item.

`npm start` runs the same server. `npm run build` checks the Node entry point. The browser interface is served directly from the repository. Set the `PORT` environment variable to change the port.

```powershell
python app/backend/run_gui.py
```

Then open `http://127.0.0.1:3000/app` in your browser, or let the app open it automatically.

## Configuration

Settings include the download directory, default format, speed limit, proxy, cookies file, theme, automatic browser opening, and optional deployed frontend URL.

The Node server reads settings from `app/gui/settings.json`. For a separately hosted frontend, set `deployed_frontend_url` to its full HTTPS URL in that file before connecting it to the local server.

## Build

```powershell
python build/build_app.py
```

The build script invokes PyInstaller via the current Python interpreter with all required `--collect-all` and `--hidden-import` flags (including `tkinter` for the native folder picker). The executable is written to `dist/main_app.exe`.

Compile `installer/setup.iss` with Inno Setup 6.x to produce the Windows installer:

```
iscc installer/setup.iss
```

## Publishing

The app exposes `/api/version` and checks GitHub Releases for newer versions. Publish the installer as a release asset named `LENLU_DLP_Setup.exe`.

Windows shows `Unknown publisher` until the executable and installer are signed with a trusted Authenticode certificate. Use an OV or EV certificate and timestamp signatures with `signtool` for public distribution.

The static landing page is in `landing/`. For Cloudflare Pages, use `landing` as the root directory, leave the build command empty, and set `.` as the output directory. Store installer binaries in GitHub Releases or Cloudflare R2. See [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

## Changelog

### v4.1.3

- Serve the web app and media metadata API from the same Node.js server.
- Display the streams returned by yt-dlp and report unsupported links, missing executables, and timeouts in the UI.
- Default to a local download directory and require an explicitly configured origin for a separately hosted frontend.

### v1.1.5
- Fixed process termination on download cancel.
- Added native tkinter folder-picker dialog with fallback handling.
- Improved thumbnail layout and download reliability.
- Added in-app update manager with GitHub Releases check.
- Refreshed landing page and interface.

### v1.1.0
- Initial PyInstaller-based Windows build with Inno Setup installer.
- FastAPI backend with yt-dlp integration.
- Desktop wrapper via pywebview.

## License

Distributed under the MIT License.

---

<p>
  <a href="https://lenlu-groups-digital-products.lenlu-arun-9783.chatgpt.site/projects/lenlu-dlp/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="landing/brand/lenlu-groups-lockup-mono.svg">
      <img src="landing/brand/lenlu-groups-lockup.svg" width="160" height="56" alt="">
    </picture><br>
    A digital product by Lenlu Groups
  </a>
</p>
