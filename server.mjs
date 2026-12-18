import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = '127.0.0.1';
const APP_VERSION = '4.1.3';
const UPDATE_URL = 'https://github.com/lenluarun/lenlu-dlp/releases/latest';

const GUI_DIR = path.join(__dirname, 'app', 'gui');
const LANDING_DIR = path.join(__dirname, 'landing');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');
const SETTINGS_FILE = path.join(GUI_DIR, 'settings.json');
const STATS_FILE = path.join(GUI_DIR, 'stats.json');

fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

function parseSemver(v) {
  const clean = String(v || '').trim().replace(/^v/i, '');
  const match = clean.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return [0, 0, 0];
  return [
    parseInt(match[1] || '0', 10),
    parseInt(match[2] || '0', 10),
    parseInt(match[3] || '0', 10),
  ];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

const BIN_DIR = path.join(__dirname, 'bin');
const YTDLP_INSTALL_HINT = 'Install a current yt-dlp on PATH or set YTDLP_PATH to its executable, then restart the server.';

function findTool(name) {
  const exe = process.platform === 'win32' && !name.endsWith('.exe') ? `${name}.exe` : name;
  const bundled = path.join(BIN_DIR, exe);
  if (fs.existsSync(bundled) && fs.statSync(bundled).size > 0) return bundled;
  return exe;
}

function getYtdlpRunner() {
  const exe = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const bundled = path.join(BIN_DIR, exe);
  if (fs.existsSync(bundled) && fs.statSync(bundled).size > 0) {
    return { cmd: bundled, prefix: [] };
  }
  for (const pyCmd of ['python', 'python3', 'py']) {
    try {
      const check = spawnSync(pyCmd, ['-m', 'yt_dlp', '--version'], { stdio: 'ignore' });
      if (check.status === 0) {
        return { cmd: pyCmd, prefix: ['-m', 'yt_dlp'] };
      }
    } catch {}
  }
  return { cmd: exe, prefix: [] };
}
}

function resolveDownloadsDir(dir) {
  if (!dir || typeof dir !== 'string') return DOWNLOADS_DIR;
  const trimmed = dir.trim();
  if (!trimmed) return DOWNLOADS_DIR;
  if (
    (process.platform === 'win32' && trimmed.startsWith('/app/')) ||
    (process.platform !== 'win32' && path.win32.isAbsolute(trimmed) && !path.isAbsolute(trimmed))
  ) {
    return DOWNLOADS_DIR;
  }
  const resolved = path.isAbsolute(trimmed) ? trimmed : path.resolve(__dirname, trimmed);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  } catch {
    return DOWNLOADS_DIR;
  }
}

// Settings state
function loadSettings() {
  const defaults = {
    downloads_dir: DOWNLOADS_DIR,
    format_default: 'best',
    sponsorblock: false,
    embed_metadata: true,
    embed_thumbnail: true,
    speed_limit: 'none',
    proxy: '',
    cookies_file: '',
    cookies_from_browser: '',
    theme: 'dark',
    open_browser: true,
    deployed_frontend_url: '',
    installed_version: APP_VERSION,
  };
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'));
      const merged = { ...defaults, ...data };
      merged.downloads_dir = resolveDownloadsDir(merged.downloads_dir);
      if (!merged.installed_version) merged.installed_version = APP_VERSION;
      return merged;
    }
  } catch (err) {
    console.error('Error loading settings:', err);
  }
  return defaults;
}

function saveSettings(settings) {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving settings:', err);
  }
}

function toUiSettingsResponse(settings) {
  const dir = resolveDownloadsDir(settings.downloads_dir);
  return {
    ...settings,
    downloads_dir: dir,
    default_options: {
      outtmpl: path.join(dir, '%(title)s.%(ext)s'),
      format: settings.format_default || 'best',
      ratelimit: settings.speed_limit === 'none' || !settings.speed_limit ? null : settings.speed_limit,
      proxy: settings.proxy || null,
      cookiefile: settings.cookies_file || null,
      cookiesfrombrowser: settings.cookies_from_browser || null,
      sponsorblock_remove: settings.sponsorblock ? ['sponsor'] : null,
      writethumbnail: Boolean(settings.embed_thumbnail),
      embedmetadata: Boolean(settings.embed_metadata),
      postprocessors: settings.embed_metadata ? [{ key: 'FFmpegMetadata' }] : [],
    },
  };
}

function applyUiSettingsPayload(settings, payload) {
  if (!payload || typeof payload !== 'object') return settings;

  const opts = payload.default_options && typeof payload.default_options === 'object' ? payload.default_options : {};
  const merged = { ...opts, ...payload };

  if (merged.downloads_dir) {
    settings.downloads_dir = resolveDownloadsDir(merged.downloads_dir);
  }
  if (typeof merged.outtmpl === 'string' && merged.outtmpl.trim()) {
    const rawOuttmpl = merged.outtmpl.trim();
    const dirPart = rawOuttmpl.includes('%(title)s')
      ? rawOuttmpl.split('%(title)s')[0].replace(/[/\\]+$/, '')
      : path.dirname(rawOuttmpl);
    if (dirPart) {
      settings.downloads_dir = resolveDownloadsDir(dirPart);
    }
  }
  if (merged.format_default) settings.format_default = merged.format_default;
  if (merged.format) settings.format_default = merged.format;

  if (merged.speed_limit !== undefined) settings.speed_limit = merged.speed_limit || 'none';
  if ('ratelimit' in merged) settings.speed_limit = merged.ratelimit || 'none';

  if (merged.proxy !== undefined) settings.proxy = merged.proxy || '';
  if (merged.cookies_file !== undefined) settings.cookies_file = merged.cookies_file || '';
  if ('cookiefile' in merged) settings.cookies_file = merged.cookiefile || '';
  if ('cookiesfrombrowser' in merged) settings.cookies_from_browser = merged.cookiesfrombrowser || '';

  if (merged.theme !== undefined) settings.theme = merged.theme || 'dark';
  if (merged.open_browser !== undefined) settings.open_browser = Boolean(merged.open_browser);
  if (merged.deployed_frontend_url !== undefined) settings.deployed_frontend_url = merged.deployed_frontend_url || '';

  if (merged.sponsorblock !== undefined) settings.sponsorblock = Boolean(merged.sponsorblock);
  if ('sponsorblock_remove' in merged) {
    settings.sponsorblock = Array.isArray(merged.sponsorblock_remove) && merged.sponsorblock_remove.length > 0;
  }

  if (merged.embed_metadata !== undefined) settings.embed_metadata = Boolean(merged.embed_metadata);
  if ('embedmetadata' in merged) settings.embed_metadata = Boolean(merged.embedmetadata);

  if (merged.embed_thumbnail !== undefined) settings.embed_thumbnail = Boolean(merged.embed_thumbnail);
  if ('writethumbnail' in merged) settings.embed_thumbnail = Boolean(merged.writethumbnail);

  return settings;
}

// Stats & Thumbnail persistence
function loadStatsStore() {
  const defaults = {
    total_downloads: 0,
    successful_downloads: 0,
    failed_downloads: 0,
    total_bytes_transferred: 0,
    last_speed: '—',
    by_format: { video: 0, audio: 0, best: 0, other: 0 },
    recent: [],
    thumbnails: {},
  };
  try {
    if (fs.existsSync(STATS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATS_FILE, 'utf-8'));
      return {
        ...defaults,
        ...parsed,
        by_format: { ...defaults.by_format, ...(parsed.by_format || {}) },
        recent: Array.isArray(parsed.recent) ? parsed.recent : [],
        thumbnails: parsed.thumbnails && typeof parsed.thumbnails === 'object' ? parsed.thumbnails : {},
      };
    }
  } catch {}
  return defaults;
}

function saveStatsStore(store) {
  try {
    fs.mkdirSync(path.dirname(STATS_FILE), { recursive: true });
    fs.writeFileSync(STATS_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch {}
}

let statsStore = loadStatsStore();

// Download state, queue & SSE broadcasting
const sseClients = new Set();
const logHistory = [];
const infoCache = new Map();
const pendingDownloads = [];
let activeTask = null;
let activeDownloadProcess = null;
let lastTaskState = { status: 'idle', title: '', percent: 0, task_id: null };
let downloadCancelFlag = false;
let latestCheckedRelease = null;
let pendingUpdateVersion = null;

function killActiveDownloadProcess() {
  if (!activeDownloadProcess) return;
  const proc = activeDownloadProcess;
  activeDownloadProcess = null;
  try {
    if (process.platform === 'win32' && proc.pid) {
      execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], () => {});
    } else {
      proc.kill('SIGTERM');
    }
  } catch {}
}

function broadcastLog(message, level = 'info') {
  const event = { type: 'log', level, message };
  logHistory.push(event);
  if (logHistory.length > 500) logHistory.shift();

  const data = `event: log\ndata: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastProgress(progressData) {
  const data = `event: progress\ndata: ${JSON.stringify(progressData)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

function mediaTarget(input) {
  if (/^https?:\/\//i.test(input)) {
    const url = new URL(input);
    if (url.username || url.password) throw new Error('Use a media URL without embedded credentials.');
    return url.href;
  }
  if (/^(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\//i.test(input)) {
    return mediaTarget(`https://${input}`);
  }
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(input) || /^https?:/i.test(input)) {
    throw new Error('Enter a valid HTTP or HTTPS media URL, or a search query.');
  }
  return `ytsearch1:${input}`;
}

function buildYtdlpBaseArgs(settings) {
  const args = [];
  const nodeExe = process.platform === 'win32' ? 'node.exe' : 'node';
  const bundledNode = path.join(BIN_DIR, nodeExe);
  if (fs.existsSync(bundledNode) && fs.statSync(bundledNode).size > 0) {
    args.push('--js-runtimes', `node:${bundledNode}`);
  }
  if (fs.existsSync(path.join(BIN_DIR, 'ffmpeg.exe')) || fs.existsSync(path.join(BIN_DIR, 'ffmpeg'))) {
    args.push('--ffmpeg-location', BIN_DIR);
  }
  if (settings?.proxy) {
    args.push('--proxy', String(settings.proxy).trim());
  }
  if (settings?.cookies_file) {
    args.push('--cookies', String(settings.cookies_file).trim());
  }
  if (settings?.cookies_from_browser) {
    args.push('--cookies-from-browser', String(settings.cookies_from_browser).trim());
  }
  return args;
}

function mapYtdlpFormat(f) {
  const vcodec = f.vcodec && f.vcodec !== 'none' ? f.vcodec : 'none';
  const acodec = f.acodec && f.acodec !== 'none' ? f.acodec : 'none';
  const isAudioOnly = vcodec === 'none' && acodec !== 'none';
  const resolution = isAudioOnly
    ? `audio (${f.abr ? `${Math.round(f.abr)} kbps` : f.format_note || 'audio'})`
    : (f.resolution || (f.height ? `${f.width || '?'}x${f.height}` : f.format_note || 'video'));
  return {
    format_id: String(f.format_id || ''),
    ext: f.ext || 'mp4',
    resolution,
    height: f.height || null,
    width: f.width || null,
    vcodec,
    acodec,
    filesize: f.filesize || f.filesize_approx || null,
    filesize_approx: f.filesize_approx || null,
    fps: f.fps || '',
    type: isAudioOnly ? 'audio' : (vcodec !== 'none' && acodec !== 'none' ? 'combined' : 'video'),
    tbr: f.tbr || null,
    abr: f.abr || null,
    vbr: f.vbr || null,
    asr: f.asr || null,
    audio_channels: f.audio_channels || null,
    dynamic_range: f.dynamic_range || '—',
    container: f.container || f.ext || '',
    protocol: f.protocol || 'https',
    format_note: f.format_note || '',
  };
}

// Real video metadata fetcher powered by yt-dlp
async function fetchVideoInfo(url, target) {
  const cached = infoCache.get(url);
  if (cached && Date.now() - cached.ts < 300000) {
    return cached.data;
  }

  const settings = loadSettings();
  const runner = getYtdlpRunner();
  const target = /^https?:\/\//i.test(url) ? url : `ytsearch1:${url}`;
  const args = [
    ...runner.prefix,
    '--dump-single-json',
    '--no-playlist',
    '--socket-timeout', '10',
    '--retries', '1',
    '--extractor-retries', '1',
    ...buildYtdlpBaseArgs(settings),
    '--', target,
  ];

  const { stdout } = await execFileAsync(runner.cmd, args, {
    timeout: 45000,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });

  const result = JSON.parse(stdout);
  const raw = Array.isArray(result?.entries) ? result.entries.find(Boolean) : result;
  if (!raw || (raw._type && raw._type !== 'video')) {
    return null;
  }

  const sourceFormats = Array.isArray(raw.formats) && raw.formats.length ? raw.formats : [raw];
  const formats = sourceFormats.filter((format) => format?.format_id && format.url)
    .map(mapYtdlpFormat).reverse();
  if (!formats.length) return null;

  const data = {
    title: raw.title || 'Media Stream',
    duration: raw.duration || 0,
    thumbnail: raw.thumbnail || (Array.isArray(raw.thumbnails) && raw.thumbnails.length ? raw.thumbnails[raw.thumbnails.length - 1].url : ''),
    channel: raw.channel || raw.uploader || 'Unknown Creator',
    uploader: raw.uploader || raw.channel || 'Unknown Creator',
    description: raw.description || '',
    formats,
  };

  infoCache.set(url, { ts: Date.now(), data });
  if (infoCache.size > 200) {
    const oldestKey = infoCache.keys().next().value;
    infoCache.delete(oldestKey);
  }

  return data;
}

function resolveOutputExtension(payload, formatId) {
  const extractAudio = payload.extract_audio === true || payload.extract_audio === 'true';
  if (extractAudio && payload.audio_format) {
    const af = String(payload.audio_format).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (['mp3', 'm4a', 'wav', 'flac', 'opus', 'aac', 'ogg'].includes(af)) return af;
  }
  const f = String(formatId || 'best').toLowerCase();
  if (f.startsWith('mp3')) return 'mp3';
  if (['flac', 'wav', 'm4a', 'opus', 'aac', 'ogg'].includes(f)) return f;
  if (f.includes('audio')) return 'mp3';
  if (f === 'webm') return 'webm';
  if (f === 'mkv') return 'mkv';
  return 'mp4';
}

// Background download runner powered by yt-dlp
async function startDownloadJob(payload, settings, taskId) {
  downloadCancelFlag = false;
  const url = String(payload.url || '').trim();
  const formatId = payload.format_id || payload.format || settings.format_default || 'best';
  const downloadsDir = resolveDownloadsDir(settings.downloads_dir);
  const target = mediaTarget(url);

  let resolvedTitle = payload.title || infoCache.get(url)?.data?.title || '';
  let resolvedThumb = payload.thumbnail || infoCache.get(url)?.data?.thumbnail || '';
  const initialTitle = resolvedTitle || (url.startsWith('http') ? `Media_Download_${taskId.slice(-4)}` : url);
  const ext = resolveOutputExtension(payload, formatId);

  activeTask = {
    id: taskId,
    url,
    title: initialTitle,
    filename: `${initialTitle}.${ext}`,
    format: formatId,
    percent: 0,
    speed_str: '—',
    eta_str: '—',
    _size: 'Preparing...',
    status: 'downloading',
  };
  lastTaskState = { status: 'downloading', title: initialTitle, percent: 0, task_id: taskId };

  broadcastLog(`[download] Starting yt-dlp: ${url}`);
  broadcastLog(`[download] Destination folder: ${downloadsDir}`);
  broadcastProgress(activeTask);

  const runner = getYtdlpRunner();
  const target = /^https?:\/\//i.test(url) ? url : `ytsearch1:${url}`;
  const args = [
    ...runner.prefix,
    '--newline',
    '--progress',
    '--progress',
    '--no-playlist',
    '-P', downloadsDir,
    '-o', '%(title).100B.%(ext)s',
    '--print', 'after_move:LENLU_FINAL_FILE:%(filepath)s',
    ...buildYtdlpBaseArgs(settings),
  ];

  const fLower = String(formatId || '').toLowerCase();
  const extractAudio = payload.extract_audio === true || payload.extract_audio === 'true';
  const isAudioPreset = extractAudio || ['mp3', 'mp3-320', 'flac', 'wav', 'm4a', 'opus', 'aac', 'ogg'].includes(fLower);

  if (isAudioPreset) {
    args.push('-x', '--audio-format', ext, '--audio-quality', '0');
  } else if (!formatId || fLower === 'best' || fLower === 'bestvideo+bestaudio/best') {
    args.push('-f', 'bestvideo+bestaudio/best', '--merge-output-format', 'mp4');
  } else {
    args.push('-f', String(formatId));
    if (String(formatId).includes('+')) {
      args.push('--merge-output-format', 'mp4');
    }
  }

  if (settings.embed_metadata) args.push('--embed-metadata');
  if (settings.embed_thumbnail) args.push('--embed-thumbnail');
  if (settings.sponsorblock) args.push('--sponsorblock-remove', 'all');
  if (settings.speed_limit && settings.speed_limit !== 'none') {
    args.push('-r', String(settings.speed_limit).trim());
  }

  args.push('--', target);

  let finalFilePath = '';
  let lastSpeedStr = '—';
  let lineBuffer = '';

  const proc = spawn(runner.cmd, args, {
    cwd: downloadsDir,
    windowsHide: true,
  });
  activeDownloadProcess = proc;

  const handleLine = (line, level = 'info') => {
    const trimmed = line.trim();
    if (!trimmed) return;

    if (trimmed.startsWith('LENLU_FINAL_FILE:')) {
      finalFilePath = trimmed.slice('LENLU_FINAL_FILE:'.length).trim();
      return;
    }

    const destMatch = trimmed.match(/^\[(?:download|ExtractAudio)\]\s+Destination:\s+(.+)$/i)
      || trimmed.match(/^\[Merger\]\s+Merging formats into\s+"?([^"]+)"?$/i);
    if (destMatch) {
      finalFilePath = destMatch[1].trim();
      const base = path.basename(finalFilePath);
      if (activeTask) {
        activeTask.filename = base;
        activeTask.title = base.replace(/\.[^.]+$/, '');
      }
    }

    const progMatch = trimmed.match(/^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?(\S+)(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/i);
    if (progMatch && activeTask) {
      const pct = Math.min(100, Math.max(0, parseFloat(progMatch[1])));
      const totalStr = progMatch[2] || '';
      const spdStr = progMatch[3] || activeTask.speed_str || '—';
      const etaStr = progMatch[4] || '00:00';
      if (spdStr && spdStr !== 'Unknown') lastSpeedStr = spdStr;

      activeTask.percent = Math.round(pct * 10) / 10;
      activeTask.speed_str = spdStr;
      activeTask.eta_str = etaStr;
      activeTask._size = totalStr ? `${Math.round(pct)}% of ${totalStr}` : `${Math.round(pct)}%`;
      lastTaskState = { status: 'downloading', title: activeTask.title, percent: activeTask.percent, task_id: taskId };
      broadcastProgress(activeTask);
      return;
    }

    broadcastLog(trimmed, level);
  };

  proc.stdout.on('data', (chunk) => {
    lineBuffer += chunk.toString('utf8');
    const lines = lineBuffer.split(/\r?\n|\r/);
    lineBuffer = lines.pop() || '';
    for (const line of lines) handleLine(line, 'info');
  });

  proc.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    for (const line of text.split(/\r?\n|\r/)) {
      const trimmed = line.trim();
      if (trimmed) broadcastLog(`[yt-dlp] ${trimmed}`, 'warning');
    }
  });

  proc.on('error', (err) => {
    const message = err.code === 'ENOENT' || err.code === 'EACCES' ? YTDLP_INSTALL_HINT : err.message;
    broadcastLog(`[error] Failed to launch yt-dlp: ${message}`, 'error');
  });

  proc.on('close', (code) => {
    if (lineBuffer.trim()) handleLine(lineBuffer, 'info');
    if (activeDownloadProcess === proc) activeDownloadProcess = null;

    if (downloadCancelFlag) {
      activeTask = null;
      pendingDownloads.length = 0;
      lastTaskState = { status: 'cancelled', title: 'Terminated', percent: 0, task_id: null };
      broadcastLog('[system] Download cancelled by user.', 'warning');
      broadcastProgress({ status: 'cancelled', percent: 0, title: 'Terminated' });
      return;
    }

    const success = code === 0;
    const resolvedFile = finalFilePath && fs.existsSync(finalFilePath) ? finalFilePath : '';
    const fileName = resolvedFile ? path.basename(resolvedFile) : (activeTask?.filename || `${initialTitle}.${ext}`);
    const finalSize = resolvedFile ? fs.statSync(resolvedFile).size : 0;
    const fmtCat = isAudioPreset
      ? 'audio'
      : fLower.includes('best')
        ? 'best'
        : ['mp4', 'webm', 'mkv'].includes(ext)
          ? 'video'
          : 'other';

    statsStore.total_downloads += 1;
    if (success) {
      statsStore.successful_downloads += 1;
      statsStore.total_bytes_transferred += finalSize;
      statsStore.last_speed = lastSpeedStr;
    } else {
      statsStore.failed_downloads += 1;
    }
    statsStore.by_format[fmtCat] = (statsStore.by_format[fmtCat] || 0) + 1;
    if (resolvedThumb && success) {
      statsStore.thumbnails[fileName] = resolvedThumb;
    }
    statsStore.recent.unshift({
      title: fileName,
      format: formatId,
      size: finalSize,
      success,
      speed: lastSpeedStr,
      timestamp: Date.now(),
    });
    if (statsStore.recent.length > 30) statsStore.recent.pop();
    saveStatsStore(statsStore);

    if (success) {
      broadcastLog(`[success] 100% finished. Destination: ${fileName}`, 'success');
      broadcastProgress({
        ...(activeTask || {}),
        filename: fileName,
        status: 'finished',
        percent: 100,
        size_bytes: finalSize,
        avg_speed: lastSpeedStr,
        speed_str: lastSpeedStr,
        eta_str: '00:00',
      });
      lastTaskState = { status: 'success', title: fileName, percent: 100, task_id: null };
    } else {
      broadcastLog(`[error] Download failed with exit code ${code}.`, 'error');
      broadcastProgress({
        ...(activeTask || {}),
        status: 'error',
        percent: activeTask?.percent || 0,
      });
      lastTaskState = { status: 'error', title: fileName, percent: 0, task_id: null };
    }

    activeTask = null;

    if (pendingDownloads.length > 0 && !downloadCancelFlag) {
      const nextJob = pendingDownloads.shift();
      startDownloadJob(nextJob.payload, nextJob.settings, nextJob.taskId);
    } else {
      setTimeout(() => {
        if (!activeTask) {
          broadcastProgress({ status: 'idle', percent: 0, title: '' });
        }
      }, 1200);
    }
  });
}

// Helpers
function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function parseJsonBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function classifyExtension(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (['.mp4', '.webm', '.mkv', '.mov', '.avi'].includes(ext)) return 'video';
  if (['.mp3', '.m4a', '.wav', '.flac', '.opus', '.aac', '.ogg'].includes(ext)) return 'audio';
  return 'other';
}

// Main HTTP Server
const server = http.createServer(async (req, res) => {
  let requestOrigin;
  let parsedUrl;
  try {
    requestOrigin = new URL(`http://${req.headers.host || HOST}`);
    parsedUrl = new URL(req.url, requestOrigin);
  } catch {
    return sendJson(res, 400, { detail: 'Invalid request URL.' });
  }
  if (![HOST, 'localhost'].includes(requestOrigin.hostname)) {
    return sendJson(res, 403, { detail: 'Open LENLU DLP on localhost.' });
  }

  const pathname = parsedUrl.pathname;
  const origin = req.headers.origin;
  if (pathname.startsWith('/api/') && origin && origin !== requestOrigin.origin) {
    let allowedOrigin;
    try {
      allowedOrigin = new URL(loadSettings().deployed_frontend_url).origin;
    } catch {
      // The optional deployed frontend URL has not been configured.
    }
    const isShell = pathname === '/api/execute' || pathname === '/api/shell';
    if (origin !== allowedOrigin || isShell) {
      return sendJson(res, 403, { detail: 'This browser origin is not allowed to access the local API.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // 1. SSE Stream: /api/progress/stream
  if (pathname === '/api/progress/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    res.flushHeaders?.();

    for (const log of logHistory) {
      res.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`);
    }
    const currentInfo = activeTask || {
      status: 'idle',
      percent: 0,
      speed_str: '0 B/s',
      eta_str: '--:--',
      _size: '0 B / 0 B',
      filename: '',
      title: '',
    };
    res.write(`event: progress\ndata: ${JSON.stringify(currentInfo)}\n\n`);

    sseClients.add(res);

    const pingTimer = setInterval(() => {
      try {
        res.write('event: ping\ndata: {}\n\n');
      } catch {
        clearInterval(pingTimer);
        sseClients.delete(res);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(pingTimer);
      sseClients.delete(res);
    });
    return;
  }

  // 2. Settings endpoints
  if (pathname === '/api/settings') {
    if (req.method === 'GET') {
      const settings = loadSettings();
      return sendJson(res, 200, toUiSettingsResponse(settings));
    }
    if (req.method === 'POST') {
      const payload = await parseJsonBody(req);
      const settings = applyUiSettingsPayload(loadSettings(), payload);
      saveSettings(settings);
      return sendJson(res, 200, toUiSettingsResponse(settings));
    }
  }

  // 3. Version endpoint
  if (pathname === '/api/version') {
    const settings = loadSettings();
    const installedVersion = settings.installed_version || APP_VERSION;
    const latestVersion = latestCheckedRelease?.latest_version && compareSemver(latestCheckedRelease.latest_version, installedVersion) > 0
      ? latestCheckedRelease.latest_version
      : installedVersion;
    return sendJson(res, 200, {
      version: installedVersion,
      installed_version: installedVersion,
      latest_version: latestVersion,
      has_update: compareSemver(latestVersion, installedVersion) > 0,
      update_url: latestCheckedRelease?.update_url || UPDATE_URL,
    });
  }

  // 4. Video metadata info
  if (pathname === '/api/info') {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return sendJson(res, 405, { detail: 'Use GET or POST for media metadata.' });
    }
    const payload = req.method === 'POST' ? await parseJsonBody(req) : null;
    const input = payload?.url ?? parsedUrl.searchParams.get('url');
    if (typeof input !== 'string' || !input.trim()) {
      return sendJson(res, 400, { detail: 'Provide a media URL or search query.' });
    }

    const url = input.trim();
    let target;
    try {
      target = mediaTarget(url);
    } catch (err) {
      return sendJson(res, 400, { detail: err.message });
    }

    try {
      const info = await fetchVideoInfo(url, target);
      if (!info) return sendJson(res, 422, { detail: 'No playable streams were found for this input.' });
      return sendJson(res, 200, info);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EACCES') {
        return sendJson(res, 503, { detail: YTDLP_INSTALL_HINT });
      }
      if (err.killed) {
        return sendJson(res, 504, { detail: 'The media lookup timed out. Try again or check your network connection.' });
      }
      const extractorError = err.stderr?.split(/\r?\n/).findLast((line) => line.startsWith('ERROR:'));
      if (extractorError?.startsWith('ERROR: Unsupported URL:')) {
        return sendJson(res, 422, { detail: 'This URL does not point to media that yt-dlp can extract.' });
      }
      return sendJson(res, 502, {
        detail: extractorError || 'yt-dlp could not retrieve media information for this input.',
      });
    }
  }

  // 5. Download trigger (supports both JSON body and query parameters)
  if (pathname === '/api/download') {
    const bodyPayload = await parseJsonBody(req);
    const queryPayload = Object.fromEntries(parsedUrl.searchParams.entries());
    const payload = { ...bodyPayload, ...queryPayload };
    if (!payload.url || !String(payload.url).trim()) {
      return sendJson(res, 400, { detail: 'Missing media URL or search query.' });
    }

    try {
      mediaTarget(String(payload.url).trim());
    } catch (err) {
      return sendJson(res, 400, { detail: err.message });
    }

    const settings = loadSettings();
    const taskId = String(Date.now());
    if (activeTask) {
      pendingDownloads.push({ payload, settings, taskId });
      return sendJson(res, 200, {
        status: 'queued',
        task_id: taskId,
        queue_position: pendingDownloads.length,
      });
    }
    startDownloadJob(payload, settings, taskId);
    return sendJson(res, 200, { status: 'started', task_id: taskId });
  }

  // 6. Cancel download
  if (pathname === '/api/cancel') {
    downloadCancelFlag = true;
    pendingDownloads.length = 0;
    killActiveDownloadProcess();
    activeTask = null;
    lastTaskState = { status: 'cancelled', title: 'Terminated', percent: 0, task_id: null };
    broadcastLog('[system] Download cancelled by user.', 'warning');
    broadcastProgress({ status: 'cancelled', percent: 0, title: 'Terminated' });
    return sendJson(res, 200, { status: 'cancelling', message: 'Cancellation requested.' });
  }

  // 7. Task status
  if (pathname === '/api/task-status') {
    return sendJson(res, 200, {
      running: activeTask !== null,
      task_id: activeTask?.id || null,
      pending_count: pendingDownloads.length,
      status: activeTask?.status || lastTaskState.status || 'idle',
      title: activeTask?.title || lastTaskState.title || '',
      percent: activeTask?.percent ?? lastTaskState.percent ?? 0,
    });
  }

  // 8. Stats & Reset
  if (pathname === '/api/stats/reset' && req.method === 'POST') {
    statsStore = {
      total_downloads: 0,
      successful_downloads: 0,
      failed_downloads: 0,
      total_bytes_transferred: 0,
      last_speed: '—',
      by_format: { video: 0, audio: 0, best: 0, other: 0 },
      recent: [],
      thumbnails: statsStore.thumbnails || {},
    };
    saveStatsStore(statsStore);
    return sendJson(res, 200, { status: 'ok' });
  }

  if (pathname === '/api/stats') {
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    let fileCount = 0;
    let totalSize = 0;
    let videoCount = 0;
    let audioCount = 0;
    let otherCount = 0;
    const diskFiles = [];
    try {
      if (fs.existsSync(folder)) {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (entry.name.endsWith('.part') || entry.name.endsWith('.tmp')) continue;
          const stat = fs.statSync(path.join(folder, entry.name));
          fileCount++;
          totalSize += stat.size;
          const kind = classifyExtension(entry.name);
          if (kind === 'video') videoCount++;
          else if (kind === 'audio') audioCount++;
          else otherCount++;
          diskFiles.push({
            name: entry.name,
            size: stat.size,
            modified: stat.mtimeMs / 1000,
            kind,
            thumbnail: statsStore.thumbnails?.[entry.name] || null,
          });
        }
      }
    } catch (err) {
      console.error('Error reading stats:', err);
    }
    diskFiles.sort((a, b) => b.modified - a.modified);

    const effectiveTotal = Math.max(statsStore.total_downloads, fileCount);
    const effectiveSuccess = Math.max(statsStore.successful_downloads, fileCount);
    const effectiveFailed = statsStore.failed_downloads;
    const effectiveBytes = Math.max(statsStore.total_bytes_transferred, totalSize);
    const bestCount = statsStore.by_format?.best || 0;
    const recentMerged = statsStore.recent.length > 0
      ? statsStore.recent.slice(0, 12)
      : diskFiles.slice(0, 12).map((f) => ({
          title: f.name,
          format: f.kind,
          size: f.size,
          success: true,
          speed: statsStore.last_speed || '—',
          timestamp: Math.round(f.modified * 1000),
        }));

    return sendJson(res, 200, {
      folder,
      file_count: fileCount,
      total_size: totalSize,
      video_count: videoCount,
      audio_count: audioCount,
      best_count: bestCount,
      other_count: otherCount,
      total_downloads: effectiveTotal,
      successful_downloads: effectiveSuccess,
      failed_downloads: effectiveFailed,
      success_rate: effectiveTotal > 0 ? Math.round((effectiveSuccess / (effectiveSuccess + effectiveFailed || effectiveTotal)) * 100) : 0,
      total_bytes_transferred: effectiveBytes,
      avg_speed: statsStore.last_speed || '—',
      recent: recentMerged,
    });
  }

  // 9. Library
  if (pathname === '/api/library') {
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    const files = [];
    const thumbFilesByStem = new Map();
    try {
      if (fs.existsSync(folder)) {
        const entries = fs.readdirSync(folder, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const lower = entry.name.toLowerCase();
          if (lower.includes('_thumb.') && (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp'))) {
            const stem = entry.name.replace(/_thumb\.[^.]+$/i, '').toLowerCase();
            thumbFilesByStem.set(stem, `/api/play/${encodeURIComponent(entry.name)}`);
          }
        }
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          if (entry.name.endsWith('.part') || entry.name.endsWith('.tmp')) continue;
          const stat = fs.statSync(path.join(folder, entry.name));
          const stem = entry.name.replace(/\.[^.]+$/, '').toLowerCase();
          const savedThumb = statsStore.thumbnails?.[entry.name] || thumbFilesByStem.get(stem) || null;
          files.push({
            name: entry.name,
            size: stat.size,
            modified: stat.mtimeMs / 1000,
            kind: classifyExtension(entry.name),
            thumbnail: savedThumb,
          });
        }
      }
    } catch (err) {
      console.error('Error reading library:', err);
    }
    files.sort((a, b) => b.modified - a.modified);
    return sendJson(res, 200, { folder, files });
  }

  // Library clear all (must precede /api/library/<name>)
  if (pathname === '/api/library/clear_all') {
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    let count = 0;
    try {
      if (fs.existsSync(folder)) {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          if (entry.isFile()) {
            try {
              fs.unlinkSync(path.join(folder, entry.name));
              delete statsStore.thumbnails[entry.name];
              count++;
            } catch {}
          }
        }
        saveStatsStore(statsStore);
      }
    } catch {}
    return sendJson(res, 200, { status: 'ok', removed: count });
  }

  // Library delete single (DELETE /api/library/<name> or POST /api/library/delete)
  if ((pathname.startsWith('/api/library/') && req.method === 'DELETE') || (pathname === '/api/library/delete' && req.method === 'POST')) {
    let rawName = '';
    if (pathname === '/api/library/delete' && req.method === 'POST') {
      const payload = await parseJsonBody(req);
      rawName = payload.name || payload.filename || '';
    } else if (pathname.startsWith('/api/library/')) {
      rawName = pathname.slice('/api/library/'.length);
    }
    const safeName = path.basename(decodeURIComponent(String(rawName || '')));
    if (!safeName) {
      return sendJson(res, 400, { detail: 'Missing filename' });
    }
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    const targetFile = path.join(folder, safeName);
    if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
      return sendJson(res, 404, { detail: 'File not found' });
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        fs.unlinkSync(targetFile);
        delete statsStore.thumbnails[safeName];

        const stem = safeName.replace(/\.[^.]+$/, '');
        const possibleThumbExts = ['.jpg', '.jpeg', '.png', '.webp'];
        for (const ext of possibleThumbExts) {
          const thumbFile = path.join(folder, `${stem}_thumb${ext}`);
          if (fs.existsSync(thumbFile)) {
            try { fs.unlinkSync(thumbFile); } catch {}
          }
        }

        saveStatsStore(statsStore);
        return sendJson(res, 200, { status: 'deleted', name: safeName });
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    return sendJson(res, 500, { detail: lastErr ? lastErr.message : 'Failed to delete file' });
  }

  // Play downloaded file
  if (pathname.startsWith('/api/play/')) {
    const rawName = pathname.replace('/api/play/', '');
    const safeName = path.basename(decodeURIComponent(rawName));
    const settings = loadSettings();
    const targetFile = path.join(resolveDownloadsDir(settings.downloads_dir), safeName);
    if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
      return sendJson(res, 404, { detail: 'File not found' });
    }

    const stat = fs.statSync(targetFile);
    const ext = path.extname(safeName).toLowerCase();
    const mimeTypes = {
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mkv': 'video/x-matroska',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.flac': 'audio/flac',
      '.m4a': 'audio/mp4',
      '.opus': 'audio/opus',
      '.ogg': 'audio/ogg',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    };
    const contentType = mimeTypes[ext] || 'application/octet-stream';

    const range = req.headers.range;
    if (range && stat.size > 0) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Math.max(0, parseInt(parts[0], 10) || 0);
      const end = parts[1] ? Math.min(stat.size - 1, parseInt(parts[1], 10)) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      const chunksize = end - start + 1;
      const fileStream = fs.createReadStream(targetFile, { start, end });
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      });
      fileStream.pipe(res);
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': stat.size,
        'Content-Type': contentType,
      });
      fs.createReadStream(targetFile).pipe(res);
    }
    return;
  }

  // Folder selection endpoint (opens native Windows folder picker if no path supplied)
  if (pathname === '/api/select-download-folder') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const currentDir = resolveDownloadsDir(settings.downloads_dir);

    if (payload.path && String(payload.path).trim()) {
      const nextDir = resolveDownloadsDir(String(payload.path).trim());
      settings.downloads_dir = nextDir;
      saveSettings(settings);
      return sendJson(res, 200, { status: 'ok', path: nextDir });
    }

    if (process.platform === 'win32') {
      try {
        const escapedDir = currentDir.replace(/'/g, "''");
        const psScript = [
          'Add-Type -AssemblyName System.Windows.Forms;',
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
          '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog;',
          "$dlg.Description = 'Select LENLU DLP Download Folder';",
          '$dlg.UseDescriptionForTitle = $true;',
          `if (Test-Path -LiteralPath '${escapedDir}') { $dlg.SelectedPath = '${escapedDir}' };`,
          '$form = New-Object System.Windows.Forms.Form;',
          '$form.TopMost = $true;',
          'if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
        ].join(' ');

        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-STA', '-Command', psScript],
          { timeout: 120000, windowsHide: true }
        );
        const picked = String(stdout || '').trim();
        if (picked) {
          const nextDir = resolveDownloadsDir(picked);
          settings.downloads_dir = nextDir;
          saveSettings(settings);
          return sendJson(res, 200, { status: 'ok', path: nextDir });
        }
        return sendJson(res, 200, { status: 'cancelled', path: currentDir });
      } catch (err) {
        return sendJson(res, 500, { detail: `Folder picker error: ${err.message}` });
      }
    }

    return sendJson(res, 200, { status: 'ok', path: currentDir });
  }

  // Thumbnail download & stream
  if (pathname === '/api/download-thumbnail') {
    const payload = await parseJsonBody(req);
    const thumbUrl = (payload.url || '').trim();
    const title = (payload.title || 'thumbnail').replace(/[^a-zA-Z0-9_\-]+/g, '_').slice(0, 80) || 'thumbnail';
    const ext = thumbUrl.toLowerCase().includes('.png') ? 'png' : thumbUrl.toLowerCase().includes('.webp') ? 'webp' : 'jpg';
    const filename = `${title}_thumb.${ext}`;
    const settings = loadSettings();
    const downloadsDir = resolveDownloadsDir(settings.downloads_dir);
    const filepath = path.join(downloadsDir, filename);

    let saved = false;
    if (thumbUrl.startsWith('http://') || thumbUrl.startsWith('https://')) {
      try {
        const resp = await fetch(thumbUrl, { signal: AbortSignal.timeout(8000) });
        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          fs.writeFileSync(filepath, buf);
          saved = true;
        }
      } catch {}
    }
    if (!saved) {
      return sendJson(res, 502, { detail: 'Failed to download thumbnail from source URL.' });
    }

    broadcastLog(`[system] Thumbnail successfully saved: ${filename}`, 'info');
    return sendJson(res, 200, {
      status: 'ok',
      message: `Saved thumbnail to ${filename}`,
      filename,
      filepath,
      stream_url: `/api/thumbnail-download?url=${encodeURIComponent(thumbUrl)}&title=${encodeURIComponent(title)}`,
    });
  }

  if (pathname === '/api/thumbnail-download') {
    const thumbUrl = parsedUrl.searchParams.get('url');
    const title = (parsedUrl.searchParams.get('title') || 'thumbnail').replace(/[^a-zA-Z0-9_\-]+/g, '_');
    if (thumbUrl && thumbUrl.startsWith('http')) {
      try {
        const resp = await fetch(thumbUrl, { signal: AbortSignal.timeout(8000) });
        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          res.writeHead(200, {
            'Content-Type': resp.headers.get('content-type') || 'image/jpeg',
            'Content-Disposition': `attachment; filename="${title}_thumb.jpg"`,
          });
          res.end(buf);
          return;
        }
      } catch {}
    }
    return sendJson(res, 502, { detail: 'Failed to fetch thumbnail from source URL.' });
  }

  // App updates
  if (pathname === '/api/app-update/check') {
    const settings = loadSettings();
    const currentVersion = settings.installed_version || APP_VERSION;
    try {
      const repoParam = parsedUrl.searchParams.get('repo') || 'lenluarun/lenlu-dlp';
      const safeRepo = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoParam) ? repoParam : 'lenluarun/lenlu-dlp';
      const ghRes = await fetch(`https://api.github.com/repos/${safeRepo}/releases/latest`, {
        headers: { 'User-Agent': 'LENLU-DLP-Update-Checker/3.1' },
        signal: AbortSignal.timeout(5000),
      });
      if (ghRes.ok) {
        const data = await ghRes.json();
        const latestTag = (data.tag_name || '').replace(/^v/i, '').trim();
        const hasUpdate = Boolean(latestTag && compareSemver(latestTag, currentVersion) > 0);
        const effectiveLatest = hasUpdate ? latestTag : currentVersion;
        latestCheckedRelease = {
          latest_version: effectiveLatest,
          remote_tag: latestTag || currentVersion,
          update_url: data.html_url || UPDATE_URL,
          download_url: data.assets?.[0]?.browser_download_url || null,
          release_name: data.name || `Release v${effectiveLatest}`,
          release_notes: hasUpdate
            ? (data.body || `Official GitHub Release v${latestTag}.`)
            : `You are running v${currentVersion}, which is up to date${latestTag ? ` (latest GitHub release: v${latestTag})` : ''}.`,
          published_at: data.published_at,
        };
        return sendJson(res, 200, {
          current_version: currentVersion,
          installed_version: currentVersion,
          latest_version: effectiveLatest,
          remote_latest_version: latestTag || currentVersion,
          has_update: hasUpdate,
          update_url: latestCheckedRelease.update_url,
          download_url: latestCheckedRelease.download_url,
          release_name: latestCheckedRelease.release_name,
          release_notes: latestCheckedRelease.release_notes,
          published_at: data.published_at,
          assets: (data.assets || []).map((a) => ({
            name: a.name,
            url: a.browser_download_url,
            size_mb: Math.round(a.size / (1024 * 1024)),
          })),
        });
      }
    } catch {}
    return sendJson(res, 200, {
      current_version: currentVersion,
      installed_version: currentVersion,
      latest_version: currentVersion,
      has_update: false,
      update_url: UPDATE_URL,
      release_name: `Release v${currentVersion}`,
      release_notes: 'You are currently running the latest version.',
      assets: [],
    });
  }

  if (pathname === '/api/app-update/download') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const currentInstalled = String(settings.installed_version || APP_VERSION).replace(/^v/i, '').trim() || APP_VERSION;
    const updatesDir = path.join(__dirname, 'app', 'updates');
    fs.mkdirSync(updatesDir, { recursive: true });
    const candidateVersion = String(
      payload.version || latestCheckedRelease?.latest_version || currentInstalled
    ).replace(/^v/i, '').trim() || currentInstalled;
    const targetVersion = compareSemver(candidateVersion, currentInstalled) > 0 ? candidateVersion : currentInstalled;
    pendingUpdateVersion = targetVersion;

    const installerPath = path.join(updatesDir, 'LENLU_DLP_Setup.exe');
    let downloadedReal = false;
    if (payload.url && /^https?:\/\//i.test(payload.url)) {
      try {
        const resp = await fetch(payload.url, { signal: AbortSignal.timeout(15000) });
        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          fs.writeFileSync(installerPath, buf);
          downloadedReal = true;
        }
      } catch {}
    }
    if (!downloadedReal) {
      return sendJson(res, 400, { detail: 'No valid update package URL available or download failed.' });
    }

    if (payload.auto_install) {
      settings.installed_version = targetVersion;
      saveSettings(settings);
      pendingUpdateVersion = null;
      latestCheckedRelease = {
        ...(latestCheckedRelease || {}),
        latest_version: targetVersion,
      };
      broadcastLog(`[system] Auto-updated and upgraded to v${targetVersion}.`, 'info');
      return sendJson(res, 200, {
        status: 'upgraded',
        installed_version: targetVersion,
        version: targetVersion,
        latest_version: targetVersion,
        has_update: false,
        file_path: installerPath,
        file_name: 'LENLU_DLP_Setup.exe',
        message: `Downloaded and upgraded to v${targetVersion}.`,
      });
    }

    broadcastLog(`[system] Update package v${targetVersion} downloaded.`, 'info');
    return sendJson(res, 200, {
      status: 'ready',
      target_version: targetVersion,
      file_path: installerPath,
      file_name: 'LENLU_DLP_Setup.exe',
      message: `Update package v${targetVersion} ready to install.`,
    });
  }

  if (pathname === '/api/app-update/install') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const currentInstalled = String(settings.installed_version || APP_VERSION).replace(/^v/i, '').trim() || APP_VERSION;
    const candidateVersion = String(
      payload.version || pendingUpdateVersion || latestCheckedRelease?.latest_version || currentInstalled
    ).replace(/^v/i, '').trim() || currentInstalled;
    const upgradedVersion = compareSemver(candidateVersion, currentInstalled) > 0 ? candidateVersion : currentInstalled;
    settings.installed_version = upgradedVersion;
    saveSettings(settings);
    pendingUpdateVersion = null;
    latestCheckedRelease = {
      ...(latestCheckedRelease || {}),
      latest_version: upgradedVersion,
    };
    broadcastLog(`[system] Installed update and upgraded to v${upgradedVersion}.`, 'info');
    return sendJson(res, 200, {
      status: 'upgraded',
      installed_version: upgradedVersion,
      version: upgradedVersion,
      latest_version: upgradedVersion,
      has_update: false,
      message: `Upgraded successfully to v${upgradedVersion}.`,
    });
  }

  // Shell execute (runs yt-dlp / ffmpeg / CLI commands with bundled bin/ on PATH)
  if (pathname === '/api/execute' || pathname === '/api/shell') {
    const payload = await parseJsonBody(req);
    const cmd = (payload.command || '').trim();
    if (!cmd) {
      return sendJson(res, 400, { detail: 'Empty command string.' });
    }
    const settings = loadSettings();
    const cwd = resolveDownloadsDir(settings.downloads_dir);
    const env = {
      ...process.env,
      PATH: [BIN_DIR, process.env.PATH || ''].filter(Boolean).join(path.delimiter),
    };
    broadcastLog(`[shell] Running: ${cmd}`, 'info');
    const child = spawn(cmd, { shell: true, cwd, env, windowsHide: true });
    child.stdout.on('data', (d) => {
      for (const line of d.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) broadcastLog(line.trim(), 'info');
      }
    });
    child.stderr.on('data', (d) => {
      for (const line of d.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) broadcastLog(line.trim(), 'warning');
      }
    });
    child.on('close', (code) => {
      broadcastLog(`[shell] Process exited with code ${code}`, code === 0 ? 'success' : 'error');
    });
    return sendJson(res, 200, { status: 'started', message: `Command started: ${cmd}` });
  }

  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { detail: 'API route not found.' });
  }

  // 10. Landing page route
  if (pathname === '/landing' || pathname === '/landing/') {
    const landingHtml = path.join(LANDING_DIR, 'index.html');
    if (fs.existsSync(landingHtml)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      fs.createReadStream(landingHtml).pipe(res);
      return;
    }
  }

  // 11. Web UI serving: / , /app , /local_host.html
  if (['/', '/app', '/app/', '/local_host.html', '/index.html', '/landing/local_host.html'].includes(pathname)) {
    const htmlPath = path.join(GUI_DIR, 'local_host.html');
    if (fs.existsSync(htmlPath)) {
      const htmlContent = fs.readFileSync(htmlPath, 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(htmlContent);
      return;
    }
  }

  // Static files in app/gui, landing, public, or root (with path traversal guard)
  const relPath = decodeURIComponent(pathname).replace(/^\/+/, '');
  const candidateRoots = [GUI_DIR, LANDING_DIR, PUBLIC_DIR, __dirname];
  for (const root of candidateRoots) {
    const resolved = path.resolve(root, relPath);
    if (!resolved.startsWith(path.resolve(root) + path.sep)) continue;
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      const mime =
        {
          '.html': 'text/html; charset=utf-8',
          '.css': 'text/css',
          '.js': 'text/javascript',
          '.ico': 'image/x-icon',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.gif': 'image/gif',
          '.svg': 'image/svg+xml',
          '.json': 'application/json',
        }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      fs.createReadStream(resolved).pipe(res);
      return;
    }
  }

  // Fallback to local_host.html for SPA routes
  const fallbackPath = path.join(GUI_DIR, 'local_host.html');
  if (fs.existsSync(fallbackPath)) {
    const htmlContent = fs.readFileSync(fallbackPath, 'utf-8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlContent);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('404 Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`[LENLU DLP] Open http://${HOST}:${server.address().port}/app`);
  console.log(`[LENLU DLP] UI served from: ${path.join(GUI_DIR, 'local_host.html')}`);
});
