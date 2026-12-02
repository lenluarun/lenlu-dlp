import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = '0.0.0.0';
const APP_VERSION = '3.1.0';
const UPDATE_URL = 'https://github.com/lenluarun/lenlu-dlp/releases/latest';

const MOBILE_DIR = path.join(__dirname, 'app', 'mobile');
const WINDOWS_DIR = path.join(__dirname, 'app', 'windows');
const CONFIG_DIR = path.join(__dirname, 'app', 'config');
const PUBLIC_DIR = path.join(__dirname, 'public');
const LANDING_DIR = path.join(__dirname, 'landing');
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');
const BIN_DIR = path.join(__dirname, 'bin');
const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');
const COOKIES_FILE = path.join(CONFIG_DIR, 'cookies.txt');

fs.mkdirSync(CONFIG_DIR, { recursive: true });

fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
fs.mkdirSync(BIN_DIR, { recursive: true });

function resolveYtDlpBinary() {
  const localBin = path.join(BIN_DIR, 'yt-dlp');
  if (fs.existsSync(localBin)) {
    try {
      const mode = fs.statSync(localBin).mode & 0o777;
      if ((mode & 0o111) === 0) fs.chmodSync(localBin, 0o755);
    } catch {}
    return localBin;
  }
  return 'yt-dlp';
}

function resolveDownloadsDir(dir) {
  if (!dir || typeof dir !== 'string') return DOWNLOADS_DIR;
  const trimmed = dir.trim();
  if (!trimmed || /^[a-zA-Z]:\\/.test(trimmed) || trimmed.includes('\\')) {
    return DOWNLOADS_DIR;
  }
  const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(__dirname, trimmed);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  } catch {
    return DOWNLOADS_DIR;
  }
}

function loadSettings() {
  const defaults = {
    downloads_dir: DOWNLOADS_DIR,
    format_default: 'bestvideo+bestaudio/best',
    sponsorblock: false,
    embed_metadata: true,
    embed_thumbnail: true,
    embed_subtitles: false,
    sub_langs: 'en.*',
    speed_limit: 'none',
    proxy: '',
    cookies_file: fs.existsSync(COOKIES_FILE) ? COOKIES_FILE : '',
    cookies_from_browser: '',
    theme: 'dark',
    open_browser: true,
    deployed_frontend_url: '',
    island_enabled: true,
    island_style: 'dark',
    island_position: 'top',
    island_auto_expand: true,
    auto_check_updates: true,
    auto_clipboard_detect: false,
    stop_on_close: true,
    installed_version: APP_VERSION,
    dismissed_update_version: '',
  };
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'));
      const merged = { ...defaults, ...data };
      merged.downloads_dir = resolveDownloadsDir(merged.downloads_dir);
      if (!merged.cookies_file && fs.existsSync(COOKIES_FILE)) {
        merged.cookies_file = COOKIES_FILE;
      }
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
  const cookiesSaved = Boolean(settings.cookies_file && fs.existsSync(settings.cookies_file));
  return {
    ...settings,
    downloads_dir: dir,
    has_cookies: cookiesSaved,
    default_options: {
      outtmpl: path.join(dir, '%(title)s.%(ext)s'),
      format: settings.format_default || 'bestvideo+bestaudio/best',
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
    if (dirPart) settings.downloads_dir = resolveDownloadsDir(dirPart);
  }
  if (merged.format_default) settings.format_default = merged.format_default;
  if (merged.format) settings.format_default = merged.format;
  if (merged.speed_limit !== undefined) settings.speed_limit = merged.speed_limit || 'none';
  if ('ratelimit' in merged) settings.speed_limit = merged.ratelimit || 'none';
  if (merged.proxy !== undefined) settings.proxy = merged.proxy || '';
  if (merged.cookies_file !== undefined) settings.cookies_file = merged.cookies_file || '';
  if ('cookiefile' in merged) settings.cookies_file = merged.cookiefile || '';
  if ('cookiesfrombrowser' in merged) settings.cookies_from_browser = merged.cookiesfrombrowser || '';
  if (merged.theme !== undefined) settings.theme = merged.theme === 'light' ? 'light' : 'dark';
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
  if (merged.embed_subtitles !== undefined) settings.embed_subtitles = Boolean(merged.embed_subtitles);
  if (merged.sub_langs !== undefined) settings.sub_langs = String(merged.sub_langs || 'en.*');
  if (merged.island_enabled !== undefined) settings.island_enabled = Boolean(merged.island_enabled);
  if (merged.island_style !== undefined) settings.island_style = String(merged.island_style);
  if (merged.island_position !== undefined) settings.island_position = String(merged.island_position);
  if (merged.island_auto_expand !== undefined) settings.island_auto_expand = Boolean(merged.island_auto_expand);
  if (merged.auto_check_updates !== undefined) settings.auto_check_updates = Boolean(merged.auto_check_updates);
  if (merged.auto_clipboard_detect !== undefined) settings.auto_clipboard_detect = Boolean(merged.auto_clipboard_detect);
  if (merged.stop_on_close !== undefined) settings.stop_on_close = Boolean(merged.stop_on_close);
  if (merged.installed_version !== undefined) settings.installed_version = String(merged.installed_version).replace(/^v/i, '');
  if (merged.dismissed_update_version !== undefined) settings.dismissed_update_version = String(merged.dismissed_update_version).replace(/^v/i, '');

  return settings;
}

function compareSemver(remote, current) {
  const parse = (v) =>
    String(v || '0')
      .replace(/^v/i, '')
      .split('.')
      .map((part) => parseInt(part.replace(/[^0-9]/g, ''), 10) || 0);
  const r = parse(remote);
  const c = parse(current);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] || 0;
    const cv = c[i] || 0;
    if (rv !== cv) return rv > cv ? 1 : -1;
  }
  return 0;
}

// Download state, queue & SSE broadcasting
const sseClients = new Set();
const logHistory = [];
const infoCache = new Map();
const pendingDownloads = [];
let activeTask = null;
let activeChild = null;
let lastTaskState = { status: 'idle', title: '', percent: 0, task_id: null };
let downloadCancelFlag = false;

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

function normalizeYtDlpFormat(f) {
  const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none');
  const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
  let type = 'other';
  if (hasVideo && hasAudio) type = 'combined';
  else if (hasVideo) type = 'video_only';
  else if (hasAudio) type = 'audio';
  else if ((f.ext || '').toLowerCase() === 'mhtml') type = 'storyboard';
  else if (f.resolution && f.resolution !== 'audio only') type = 'combined';

  const resolution = f.resolution
    || (f.width && f.height ? `${f.width}x${f.height}` : f.height ? `${f.height}p` : type === 'audio' ? `audio${f.abr ? ` (${Math.round(f.abr)} kbps)` : ''}` : f.format || f.format_id);

  return {
    format_id: String(f.format_id || ''),
    ext: f.ext || 'mp4',
    resolution,
    height: f.height || null,
    width: f.width || null,
    vcodec: f.vcodec || 'none',
    acodec: f.acodec || 'none',
    filesize: f.filesize || f.filesize_approx || null,
    filesize_approx: f.filesize_approx || null,
    fps: f.fps || null,
    type,
    tbr: f.tbr ? Math.round(f.tbr) : null,
    abr: f.abr ? Math.round(f.abr) : null,
    vbr: f.vbr ? Math.round(f.vbr) : null,
    asr: f.asr || null,
    audio_channels: f.audio_channels || null,
    dynamic_range: f.dynamic_range || 'SDR',
    container: f.container || f.ext || '',
    protocol: f.protocol || 'https',
    format_note: f.format_note || f.format || '',
  };
}

async function probeDirectStreamWithFfprobe(url) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      url,
    ], { timeout: 12000 });
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

async function fetchVideoInfo(rawInput, settings) {
  const input = String(rawInput || '').trim();
  if (!input) throw new Error('Enter a media URL or search keywords.');

  const isUrl = /^https?:\/\//i.test(input);
  const cacheKey = `${input}::${settings.cookies_file || ''}`;
  const cached = infoCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 180000) {
    return cached.data;
  }

  const ytDlpBin = resolveYtDlpBinary();

  if (!isUrl) {
    // Real live ytsearch query via yt-dlp
    const args = ['--flat-playlist', '--dump-single-json', '--no-warnings', `ytsearch8:${input}`];
    if (settings.proxy) args.push('--proxy', settings.proxy);
    const { stdout, stderr } = await execFileAsync(ytDlpBin, args, { timeout: 25000, maxBuffer: 15 * 1024 * 1024 });
    const parsed = JSON.parse(stdout || '{}');
    if (!parsed || !Array.isArray(parsed.entries) || parsed.entries.length === 0) {
      throw new Error(stderr?.trim() || 'No live search results returned.');
    }
    const entries = parsed.entries.map((e) => ({
      id: e.id || '',
      title: e.title || 'Untitled',
      url: e.url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : ''),
      duration: e.duration || 0,
      channel: e.channel || e.uploader || '',
      thumbnail: (e.thumbnails && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : e.thumbnail) || '',
      view_count: e.view_count || null,
    }));
    const result = { is_search: true, query: input, entries };
    infoCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  }

  const args = ['--dump-single-json', '--no-playlist', '--no-warnings'];
  if (settings.cookies_file && fs.existsSync(settings.cookies_file)) {
    args.push('--cookies', settings.cookies_file);
  }
  if (settings.proxy) {
    args.push('--proxy', settings.proxy);
  }
  args.push(input);

  let rawJson;
  try {
    const { stdout } = await execFileAsync(ytDlpBin, args, { timeout: 30000, maxBuffer: 25 * 1024 * 1024 });
    rawJson = JSON.parse(stdout);
  } catch (err) {
    const msg = String(err.stderr || err.message || 'Metadata lookup failed').trim();
    const needsCookies = /sign in to confirm|cookies|logged-in|bot/i.test(msg);
    const wrapped = new Error(msg.replace(/^ERROR:\s*/i, ''));
    wrapped.needsCookies = needsCookies;
    throw wrapped;
  }

  if (!rawJson || typeof rawJson !== 'object') {
    throw new Error('yt-dlp returned empty metadata.');
  }

  let formats = Array.isArray(rawJson.formats)
    ? rawJson.formats.map(normalizeYtDlpFormat).filter((f) => f.format_id && f.type !== 'storyboard')
    : [];

  let duration = rawJson.duration || 0;

  // Enrich direct HTTP media URLs via real ffprobe when yt-dlp leaves codec/size fields blank
  if (rawJson.direct && formats.length <= 1) {
    const probe = await probeDirectStreamWithFfprobe(input);
    if (probe && probe.format) {
      const vStream = (probe.streams || []).find((s) => s.codec_type === 'video');
      const aStream = (probe.streams || []).find((s) => s.codec_type === 'audio');
      if (!duration && probe.format.duration) {
        duration = Math.round(parseFloat(probe.format.duration));
      }
      const realSize = probe.format.size ? parseInt(probe.format.size, 10) : null;
      const realBr = probe.format.bit_rate ? Math.round(parseInt(probe.format.bit_rate, 10) / 1000) : null;
      const baseExt = path.extname(new URL(input).pathname).replace('.', '').toLowerCase() || rawJson.ext || 'mp4';

      const probedFormat = {
        format_id: formats[0]?.format_id || baseExt,
        ext: baseExt,
        resolution: vStream ? `${vStream.width}x${vStream.height}` : 'audio',
        height: vStream?.height || null,
        width: vStream?.width || null,
        vcodec: vStream?.codec_name || 'none',
        acodec: aStream?.codec_name || 'none',
        filesize: realSize,
        filesize_approx: null,
        fps: vStream?.r_frame_rate ? Math.round(evalFps(vStream.r_frame_rate)) : null,
        type: vStream && aStream ? 'combined' : vStream ? 'video_only' : 'audio',
        tbr: realBr,
        abr: aStream?.bit_rate ? Math.round(parseInt(aStream.bit_rate, 10) / 1000) : null,
        vbr: vStream?.bit_rate ? Math.round(parseInt(vStream.bit_rate, 10) / 1000) : null,
        asr: aStream?.sample_rate ? parseInt(aStream.sample_rate, 10) : null,
        audio_channels: aStream?.channels || null,
        dynamic_range: vStream?.color_transfer?.includes('smpte') ? 'HDR' : 'SDR',
        container: baseExt,
        protocol: 'https',
        format_note: probe.format.format_long_name || 'Direct Media Stream',
      };
      formats = [probedFormat];
    }
  }

  // Sort formats: combined high-res -> video_only high-res -> audio highest bitrate
  formats.sort((a, b) => {
    const rank = { combined: 0, video_only: 1, audio: 2, other: 3 };
    if (rank[a.type] !== rank[b.type]) return rank[a.type] - rank[b.type];
    if ((b.height || 0) !== (a.height || 0)) return (b.height || 0) - (a.height || 0);
    return (b.tbr || b.abr || 0) - (a.tbr || a.abr || 0);
  });

  const subtitleLangs = rawJson.subtitles ? Object.keys(rawJson.subtitles) : [];
  const chapters = Array.isArray(rawJson.chapters)
    ? rawJson.chapters.map((c) => ({ title: c.title, start_time: c.start_time, end_time: c.end_time }))
    : [];

  const data = {
    is_search: false,
    id: rawJson.id || '',
    webpage_url: rawJson.webpage_url || input,
    title: rawJson.title || 'Media Stream',
    duration,
    thumbnail: rawJson.thumbnail || '',
    channel: rawJson.channel || rawJson.uploader || '',
    uploader: rawJson.uploader || rawJson.channel || '',
    view_count: rawJson.view_count || null,
    upload_date: rawJson.upload_date || '',
    description: rawJson.description || '',
    subtitles: subtitleLangs,
    chapters,
    formats,
  };

  infoCache.set(cacheKey, { ts: Date.now(), data });
  if (infoCache.size > 120) {
    const oldestKey = infoCache.keys().next().value;
    infoCache.delete(oldestKey);
  }
  return data;
}

function evalFps(rateStr) {
  if (!rateStr || typeof rateStr !== 'string') return 0;
  const parts = rateStr.split('/');
  if (parts.length === 2 && Number(parts[1]) > 0) {
    return Number(parts[0]) / Number(parts[1]);
  }
  return Number(rateStr) || 0;
}

function startDownloadJob(payload, settings, taskId) {
  downloadCancelFlag = false;
  const url = String(payload.url || '').trim();
  const formatId = String(payload.format_id || payload.format || settings.format_default || 'bestvideo+bestaudio/best').trim();
  const downloadsDir = resolveDownloadsDir(payload.folder || settings.downloads_dir);
  const displayTitle = (payload.title || url).slice(0, 90);

  const ytDlpBin = resolveYtDlpBinary();
  const args = [
    '--newline',
    '--progress',
    '--no-playlist',
    '--no-warnings',
    '--ffmpeg-location', '/usr/bin',
    '-o', path.join(downloadsDir, '%(title).120B [%(format_id)s].%(ext)s'),
  ];

  // Map friendly audio shortcut format IDs to real yt-dlp extraction flags
  const audioShortcut = {
    'mp3-320': { af: 'mp3', aq: '0' },
    'mp3': { af: 'mp3', aq: '0' },
    'flac': { af: 'flac', aq: '0' },
    'wav': { af: 'wav', aq: '0' },
    'm4a': { af: 'm4a', aq: '0' },
    'opus': { af: 'opus', aq: '0' },
  }[formatId.toLowerCase()];

  if (payload.extract_audio === true || payload.extract_audio === 'true' || audioShortcut) {
    const af = payload.audio_format || audioShortcut?.af || 'mp3';
    args.push('-x', '--audio-format', af, '--audio-quality', audioShortcut?.aq || '0');
  } else if (formatId === 'best') {
    args.push('-f', 'bestvideo+bestaudio/best', '--merge-output-format', 'mp4');
  } else {
    args.push('-f', formatId, '--merge-output-format', 'mp4');
  }

  if (payload.trim_start || payload.trim_end) {
    const startT = (payload.trim_start || '0').trim();
    const endT = (payload.trim_end || 'inf').trim();
    args.push('--download-sections', `*${startT}-${endT}`);
  }

  if (payload.embed_subtitles || settings.embed_subtitles) {
    args.push('--write-subs', '--embed-subs', '--sub-langs', payload.sub_langs || settings.sub_langs || 'en.*');
  }

  if (settings.embed_metadata !== false) args.push('--embed-metadata');
  if (settings.embed_thumbnail !== false) args.push('--embed-thumbnail');
  if (settings.sponsorblock) args.push('--sponsorblock-remove', 'sponsor');
  if (settings.speed_limit && settings.speed_limit !== 'none') args.push('--limit-rate', settings.speed_limit);
  if (settings.proxy) args.push('--proxy', settings.proxy);
  if (settings.cookies_file && fs.existsSync(settings.cookies_file)) {
    args.push('--cookies', settings.cookies_file);
  }

  args.push(url);

  activeTask = {
    id: taskId,
    url,
    title: displayTitle,
    filename: '',
    format: formatId,
    percent: 0,
    speed_str: 'Starting...',
    eta_str: '--:--',
    _size: 'Connecting',
    status: 'downloading',
  };
  lastTaskState = { status: 'downloading', title: displayTitle, percent: 0, task_id: taskId };

  broadcastLog(`[yt-dlp] Starting real download: ${url}`, 'info');
  broadcastLog(`[yt-dlp] Format: ${formatId} | Target: ${downloadsDir}`, 'info');
  broadcastProgress(activeTask);

  const child = spawn(ytDlpBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  activeChild = child;

  let errBuffer = '';
  let lastSavedFile = '';

  const handleLine = (rawLine, isErr = false) => {
    const line = rawLine.trim();
    if (!line) return;
    if (isErr) errBuffer += `${line}\n`;

    const destMatch = line.match(/^\[(?:download|Merger|ExtractAudio)\]\s+(?:Destination:|Merging formats into|Destination)\s+"?(.+?)"?$/i);
    if (destMatch) {
      lastSavedFile = path.basename(destMatch[1]);
      if (activeTask) activeTask.filename = lastSavedFile;
    }

    const progMatch = line.match(/^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?(\S+)(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/i);
    if (progMatch && activeTask) {
      const pct = Math.min(100, Math.round(parseFloat(progMatch[1])));
      activeTask.percent = pct;
      activeTask._size = progMatch[2] || activeTask._size;
      activeTask.speed_str = progMatch[3] || 'Active';
      activeTask.eta_str = progMatch[4] || '--:--';
      lastTaskState = { status: 'downloading', title: activeTask.title, percent: pct, task_id: taskId };
      broadcastProgress(activeTask);
      return;
    }

    broadcastLog(line, isErr && /error:/i.test(line) ? 'error' : 'info');
  };

  let outRem = '';
  child.stdout.on('data', (chunk) => {
    const txt = outRem + chunk.toString();
    const lines = txt.split(/\r?\n|\r/);
    outRem = lines.pop() || '';
    for (const l of lines) handleLine(l, false);
  });

  let errRem = '';
  child.stderr.on('data', (chunk) => {
    const txt = errRem + chunk.toString();
    const lines = txt.split(/\r?\n|\r/);
    errRem = lines.pop() || '';
    for (const l of lines) handleLine(l, true);
  });

  child.on('close', (code) => {
    activeChild = null;
    if (outRem) handleLine(outRem, false);
    if (errRem) handleLine(errRem, true);

    if (downloadCancelFlag) {
      activeTask = null;
      pendingDownloads.length = 0;
      lastTaskState = { status: 'cancelled', title: 'Cancelled', percent: 0, task_id: null };
      broadcastLog('[system] Download cancelled.', 'warning');
      broadcastProgress({ status: 'cancelled', percent: 0, title: 'Cancelled' });
      return;
    }

    if (code === 0) {
      const doneTitle = lastSavedFile || activeTask?.title || 'Downloaded File';
      broadcastLog(`[success] Download complete: ${doneTitle}`, 'success');
      broadcastProgress({
        ...(activeTask || {}),
        status: 'finished',
        title: doneTitle,
        percent: 100,
        speed_str: '0 B/s',
        eta_str: '00:00',
      });
      activeTask = null;
      lastTaskState = { status: 'success', title: doneTitle, percent: 100, task_id: null };
    } else {
      const cleanErr = errBuffer.split('\n').filter(Boolean).pop() || `yt-dlp exited with code ${code}`;
      broadcastLog(`[error] ${cleanErr}`, 'error');
      broadcastProgress({
        status: 'error',
        title: cleanErr.slice(0, 90),
        percent: 0,
        message: cleanErr,
      });
      activeTask = null;
      lastTaskState = { status: 'error', title: cleanErr, percent: 0, task_id: null };
    }

    if (pendingDownloads.length > 0 && !downloadCancelFlag) {
      const nextJob = pendingDownloads.shift();
      startDownloadJob(nextJob.payload, nextJob.settings, nextJob.taskId);
    } else {
      setTimeout(() => {
        if (!activeTask) broadcastProgress({ status: 'idle', percent: 0, title: '' });
      }, 1400);
    }
  });
}

// Helpers
function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': '*',
  });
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
  if (['.mp4', '.webm', '.mkv', '.mov', '.avi', '.gif'].includes(ext)) return 'video';
  if (['.mp3', '.m4a', '.wav', '.flac', '.opus', '.aac', '.ogg'].includes(ext)) return 'audio';
  return 'other';
}

async function inspectSystemRequirements() {
  const checks = [];
  const ytDlpBin = resolveYtDlpBinary();

  try {
    const { stdout } = await execFileAsync(ytDlpBin, ['--version'], { timeout: 5000 });
    const ver = stdout.trim().split('\n')[0] || 'installed';
    checks.push({
      id: 'yt-dlp',
      name: 'yt-dlp Media Engine',
      installed: true,
      version: ver,
      detail: `${ytDlpBin} (${ver})`,
    });
  } catch {
    checks.push({ id: 'yt-dlp', name: 'yt-dlp Media Engine', installed: false, version: 'missing', detail: 'yt-dlp binary not found' });
  }

  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    const verLine = stdout.split('\n')[0] || 'ffmpeg installed';
    checks.push({
      id: 'ffmpeg',
      name: 'FFmpeg Media Engine',
      installed: true,
      version: verLine.replace('ffmpeg version ', '').split(' ')[0],
      detail: verLine,
    });
  } catch {
    checks.push({ id: 'ffmpeg', name: 'FFmpeg Media Engine', installed: false, version: 'missing', detail: 'FFmpeg not found' });
  }

  try {
    const { stdout } = await execFileAsync('ffprobe', ['-version'], { timeout: 3000 });
    const verLine = stdout.split('\n')[0] || 'ffprobe installed';
    checks.push({
      id: 'ffprobe',
      name: 'FFprobe Stream Analyzer',
      installed: true,
      version: verLine.replace('ffprobe version ', '').split(' ')[0],
      detail: verLine,
    });
  } catch {
    checks.push({ id: 'ffprobe', name: 'FFprobe Stream Analyzer', installed: false, version: 'missing', detail: 'FFprobe not found' });
  }

  checks.push({
    id: 'nodejs',
    name: 'Node.js Runtime',
    installed: true,
    version: process.version,
    detail: `Node ${process.version} (${process.platform}/${process.arch})`,
  });

  checks.push({
    id: 'pwa',
    name: 'PWA Service Worker & Manifest',
    installed: fs.existsSync(path.join(MOBILE_DIR, 'sw.js')) && fs.existsSync(path.join(MOBILE_DIR, 'manifest.webmanifest')),
    version: APP_VERSION,
    detail: 'Standalone mobile shell ready',
  });

  return checks;
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  // 1. SSE Stream: /api/progress/stream
  if (pathname === '/api/progress/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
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

  // Cookies.txt upload / clear
  if (pathname === '/api/settings/cookies') {
    const settings = loadSettings();
    if (req.method === 'GET') {
      const hasCookies = Boolean(settings.cookies_file && fs.existsSync(settings.cookies_file));
      return sendJson(res, 200, { has_cookies: hasCookies, path: hasCookies ? settings.cookies_file : '' });
    }
    if (req.method === 'POST') {
      const payload = await parseJsonBody(req);
      const raw = String(payload.cookies || '').trim();
      if (!raw) {
        if (fs.existsSync(COOKIES_FILE)) fs.unlinkSync(COOKIES_FILE);
        settings.cookies_file = '';
        saveSettings(settings);
        return sendJson(res, 200, { status: 'cleared', has_cookies: false });
      }
      fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
      fs.writeFileSync(COOKIES_FILE, `${raw}\n`, 'utf-8');
      settings.cookies_file = COOKIES_FILE;
      saveSettings(settings);
      broadcastLog('[auth] Netscape cookies.txt updated for yt-dlp.', 'success');
      return sendJson(res, 200, { status: 'saved', has_cookies: true, path: COOKIES_FILE });
    }
  }

  // 3. System requirements & yt-dlp / FFmpeg verification
  if (pathname === '/api/system/requirements') {
    const checks = await inspectSystemRequirements();
    return sendJson(res, 200, {
      ready: checks.every((c) => c.installed),
      checks,
    });
  }

  if (pathname === '/api/system/install-requirements' && req.method === 'POST') {
    broadcastLog('[system] Checking & updating yt-dlp and verifying FFmpeg dependencies...', 'info');
    const localYt = path.join(BIN_DIR, 'yt-dlp');
    let needsDownload = !fs.existsSync(localYt);
    if (!needsDownload) {
      try {
        fs.chmodSync(localYt, 0o755);
        await execFileAsync(localYt, ['--version'], { timeout: 5000 });
      } catch {
        needsDownload = true;
      }
    }
    if (needsDownload) {
      try {
        const resp = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp', { signal: AbortSignal.timeout(20000) });
        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          fs.writeFileSync(localYt, buf, { mode: 0o755 });
          fs.chmodSync(localYt, 0o755);
          broadcastLog('[deps] Downloaded latest yt-dlp binary into /bin/yt-dlp', 'success');
        }
      } catch (e) {
        broadcastLog(`[deps] Could not fetch yt-dlp update: ${e.message}`, 'warning');
      }
    }
    const checks = await inspectSystemRequirements();
    for (const item of checks) {
      broadcastLog(`[deps] ${item.name}: ${item.installed ? 'READY' : 'MISSING'} (${item.version})`, item.installed ? 'info' : 'warning');
    }
    return sendJson(res, 200, {
      status: 'ok',
      ready: checks.every((c) => c.installed),
      checks,
    });
  }

  // 4. Folder Browser & Creation (Real OS directories)
  if (pathname === '/api/folders') {
    const reqPath = (parsedUrl.searchParams.get('path') || '').trim();
    const settings = loadSettings();
    const baseDir = reqPath ? path.resolve(reqPath) : resolveDownloadsDir(settings.downloads_dir);
    try {
      const stat = fs.statSync(baseDir);
      const targetDir = stat.isDirectory() ? baseDir : path.dirname(baseDir);
      const entries = fs.readdirSync(targetDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => ({ name: d.name, path: path.join(targetDir, d.name) }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const parentDir = path.dirname(targetDir);
      return sendJson(res, 200, {
        current: targetDir,
        parent: parentDir !== targetDir ? parentDir : null,
        quick: [
          { label: 'App Downloads', path: DOWNLOADS_DIR },
          { label: 'Workspace', path: __dirname },
          { label: 'Home', path: os.homedir() },
        ],
        folders: entries,
      });
    } catch (err) {
      return sendJson(res, 400, { detail: err.message });
    }
  }

  if (pathname === '/api/folders/create' && req.method === 'POST') {
    const payload = await parseJsonBody(req);
    const parent = path.resolve(String(payload.parent || DOWNLOADS_DIR));
    const folderName = String(payload.name || '').replace(/[\/\\:*?"<>|]/g, '_').trim();
    if (!folderName) return sendJson(res, 400, { detail: 'Folder name required.' });
    const fullPath = path.join(parent, folderName);
    try {
      fs.mkdirSync(fullPath, { recursive: true });
      return sendJson(res, 200, { status: 'created', path: fullPath });
    } catch (err) {
      return sendJson(res, 500, { detail: err.message });
    }
  }

  if (pathname === '/api/select-download-folder') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    if (payload.path) {
      settings.downloads_dir = resolveDownloadsDir(payload.path);
      saveSettings(settings);
      broadcastLog(`[storage] Output folder set to: ${settings.downloads_dir}`, 'info');
    }
    return sendJson(res, 200, { status: 'ok', path: resolveDownloadsDir(settings.downloads_dir) });
  }

  // 5. Real FFmpeg Media Conversion (optional vault tool)
  if (pathname === '/api/ffmpeg/process' && req.method === 'POST') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    const sourceFile = path.basename(String(payload.sourceFile || ''));
    const operation = String(payload.operation || 'extract_audio');
    const targetFormat = String(payload.targetFormat || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '');

    if (!sourceFile) return sendJson(res, 400, { detail: 'Select a file from your Vault first.' });
    const inputPath = path.join(folder, sourceFile);
    if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isFile()) {
      return sendJson(res, 404, { detail: `File not found: ${sourceFile}` });
    }

    const baseName = path.basename(sourceFile, path.extname(sourceFile));
    const outExt = targetFormat || 'mp3';
    const outputName = `${baseName}_${operation}.${outExt}`;
    const outputPath = path.join(folder, outputName);
    const args = ['-y', '-i', inputPath];

    if (['mp3', 'wav', 'flac', 'm4a', 'opus'].includes(outExt)) {
      args.push('-vn');
      if (outExt === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', '320k');
      else if (outExt === 'm4a') args.push('-c:a', 'aac', '-b:a', '256k');
      else if (outExt === 'flac') args.push('-c:a', 'flac');
      else if (outExt === 'wav') args.push('-c:a', 'pcm_s16le');
      else if (outExt === 'opus') args.push('-c:a', 'libopus');
    } else if (outExt === 'mp4') {
      args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart');
    }
    args.push(outputPath);

    try {
      await execFileAsync('ffmpeg', args, { timeout: 60000 });
      const stat = fs.statSync(outputPath);
      broadcastLog(`[ffmpeg] Exported ${outputName} (${stat.size} bytes)`, 'success');
      return sendJson(res, 200, { status: 'ok', output_file: outputName, size: stat.size });
    } catch (err) {
      return sendJson(res, 500, { detail: err.message });
    }
  }

  // 6. Version endpoint
  if (pathname === '/api/version') {
    const settings = loadSettings();
    const effectiveVersion = settings.installed_version || APP_VERSION;
    return sendJson(res, 200, {
      version: effectiveVersion,
      latest_version: effectiveVersion,
      update_url: UPDATE_URL,
    });
  }

  // 7. Live Video / Audio Info + Real Format Extraction (via yt-dlp + ffprobe)
  if (pathname === '/api/info') {
    const payload = await parseJsonBody(req);
    const url = (payload.url || parsedUrl.searchParams.get('url') || '').trim();
    if (!url) return sendJson(res, 400, { detail: 'Missing media URL or search keywords.' });
    try {
      const settings = loadSettings();
      const info = await fetchVideoInfo(url, settings);
      return sendJson(res, 200, info);
    } catch (err) {
      return sendJson(res, 400, {
        detail: String(err.message || err),
        needs_cookies: Boolean(err.needsCookies),
      });
    }
  }

  // 8. Real Download trigger
  if (pathname === '/api/download') {
    const bodyPayload = await parseJsonBody(req);
    const queryPayload = Object.fromEntries(parsedUrl.searchParams.entries());
    const payload = { ...bodyPayload, ...queryPayload };
    if (!payload.url || !String(payload.url).trim()) {
      return sendJson(res, 400, { detail: 'Missing media URL.' });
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

  // 9. Cancel active download & clear queue
  if (pathname === '/api/cancel') {
    downloadCancelFlag = true;
    pendingDownloads.length = 0;
    if (activeChild) {
      try {
        activeChild.kill('SIGTERM');
      } catch {}
    }
    lastTaskState = { status: 'cancelled', title: 'Cancelled', percent: 0, task_id: null };
    return sendJson(res, 200, { status: 'cancelling', message: 'Cancellation requested.' });
  }

  // 10. Task status & Queue inspection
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

  if (pathname === '/api/queue') {
    return sendJson(res, 200, {
      active: activeTask,
      pending: pendingDownloads.map((item, index) => ({
        index: index + 1,
        task_id: item.taskId,
        url: item.payload?.url || '',
        format: item.payload?.format_id || item.payload?.format || 'bestvideo+bestaudio/best',
        title: item.payload?.title || item.payload?.url || 'Queued URL',
      })),
    });
  }

  if (pathname === '/api/queue/clear' && req.method === 'POST') {
    pendingDownloads.length = 0;
    return sendJson(res, 200, { status: 'cleared', pending_count: 0 });
  }

  // 11. Real Vault Stats & Library (zero fake items)
  if (pathname === '/api/stats') {
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    let fileCount = 0;
    let totalSize = 0;
    let videoCount = 0;
    let audioCount = 0;
    let otherCount = 0;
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
        }
      }
    } catch {}
    return sendJson(res, 200, {
      folder,
      file_count: fileCount,
      total_size: totalSize,
      video_count: videoCount,
      audio_count: audioCount,
      other_count: otherCount,
    });
  }

  if (pathname === '/api/library') {
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    const files = [];
    try {
      if (fs.existsSync(folder)) {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (entry.name.endsWith('.part') || entry.name.endsWith('.tmp')) continue;
          const stat = fs.statSync(path.join(folder, entry.name));
          files.push({
            name: entry.name,
            size: stat.size,
            modified: stat.mtimeMs / 1000,
          });
        }
      }
    } catch {}
    files.sort((a, b) => b.modified - a.modified);
    return sendJson(res, 200, { folder, files });
  }

  if (pathname.startsWith('/api/library/probe/')) {
    const rawName = pathname.replace('/api/library/probe/', '');
    const safeName = path.basename(decodeURIComponent(rawName));
    const settings = loadSettings();
    const targetFile = path.join(resolveDownloadsDir(settings.downloads_dir), safeName);
    if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
      return sendJson(res, 404, { detail: 'File not found' });
    }
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        targetFile,
      ], { timeout: 6000 });
      const info = JSON.parse(stdout || '{}');
      return sendJson(res, 200, { file: safeName, probe: info });
    } catch (err) {
      return sendJson(res, 500, { detail: err.message });
    }
  }

  if (pathname === '/api/library/rename' && req.method === 'POST') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    const oldName = path.basename(String(payload.oldName || ''));
    const newName = path.basename(String(payload.newName || '')).replace(/[\/\\:*?"<>|]/g, '_').trim();
    if (!oldName || !newName) return sendJson(res, 400, { detail: 'Both filenames required.' });
    const oldPath = path.join(folder, oldName);
    const newPath = path.join(folder, newName);
    if (!fs.existsSync(oldPath)) return sendJson(res, 404, { detail: 'File not found.' });
    fs.renameSync(oldPath, newPath);
    return sendJson(res, 200, { status: 'renamed', name: newName });
  }

  if (pathname.startsWith('/api/library/') && req.method === 'DELETE') {
    const rawName = pathname.replace('/api/library/', '');
    const safeName = path.basename(decodeURIComponent(rawName));
    const settings = loadSettings();
    const targetFile = path.join(resolveDownloadsDir(settings.downloads_dir), safeName);
    try {
      if (fs.existsSync(targetFile) && fs.statSync(targetFile).isFile()) {
        fs.unlinkSync(targetFile);
        return sendJson(res, 200, { status: 'deleted', name: safeName });
      }
      return sendJson(res, 404, { detail: 'File not found' });
    } catch (err) {
      return sendJson(res, 500, { detail: err.message });
    }
  }

  if (pathname === '/api/library/clear_all') {
    const settings = loadSettings();
    const folder = resolveDownloadsDir(settings.downloads_dir);
    let count = 0;
    try {
      if (fs.existsSync(folder)) {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          if (entry.isFile()) {
            fs.unlinkSync(path.join(folder, entry.name));
            count++;
          }
        }
      }
    } catch {}
    return sendJson(res, 200, { status: 'ok', removed: count });
  }

  // Play or download real file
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
      '.gif': 'image/gif',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.apk': 'application/vnd.android.package-archive',
    };
    const contentType = mimeTypes[ext] || 'application/octet-stream';
    const isDownload = parsedUrl.searchParams.get('download') === '1';
    const extraHeaders = isDownload ? { 'Content-Disposition': `attachment; filename="${safeName}"` } : {};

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
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
        ...extraHeaders,
      });
      fs.createReadStream(targetFile, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': stat.size,
        'Content-Type': contentType,
        ...extraHeaders,
      });
      fs.createReadStream(targetFile).pipe(res);
    }
    return;
  }

  // Real Thumbnail fetch & save (fails honestly if unreachable)
  if (pathname === '/api/download-thumbnail') {
    const payload = await parseJsonBody(req);
    const thumbUrl = (payload.url || '').trim();
    if (!thumbUrl.startsWith('http://') && !thumbUrl.startsWith('https://')) {
      return sendJson(res, 400, { detail: 'No valid cover URL available.' });
    }
    const title = (payload.title || 'cover').replace(/[^a-zA-Z0-9_\-]+/g, '_').slice(0, 80) || 'cover';
    const ext = thumbUrl.toLowerCase().includes('.png') ? 'png' : thumbUrl.toLowerCase().includes('.webp') ? 'webp' : 'jpg';
    const filename = `${title}_cover.${ext}`;
    const settings = loadSettings();
    const downloadsDir = resolveDownloadsDir(settings.downloads_dir);
    const filepath = path.join(downloadsDir, filename);

    try {
      const resp = await fetch(thumbUrl, { signal: AbortSignal.timeout(10000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(filepath, buf);
      broadcastLog(`[cover] Saved ${filename} (${buf.length} bytes)`, 'success');
      return sendJson(res, 200, { status: 'ok', filename, filepath });
    } catch (err) {
      return sendJson(res, 502, { detail: `Failed to fetch thumbnail: ${err.message}` });
    }
  }

  // Real GitHub Releases Auto-Update Checker (NO simulated/fake releases)
  if (pathname === '/api/app-update/check') {
    const settings = loadSettings();
    const installedVer = (settings.installed_version || APP_VERSION).replace(/^v/i, '');
    const dismissedVer = (settings.dismissed_update_version || '').replace(/^v/i, '');
    const repoParam = parsedUrl.searchParams.get('repo') || 'lenluarun/lenlu-dlp';
    const platform = parsedUrl.searchParams.get('platform') || 'android';
    const manual = parsedUrl.searchParams.get('manual') === '1';
    const safeRepo = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoParam) ? repoParam : 'lenluarun/lenlu-dlp';

    try {
      const ghRes = await fetch(`https://api.github.com/repos/${safeRepo}/releases/latest`, {
        headers: { 'User-Agent': `LENLU-DLP-Updater/${installedVer}` },
        signal: AbortSignal.timeout(6000),
      });
      if (ghRes.ok) {
        const data = await ghRes.json();
        const latestTag = (data.tag_name || '').replace(/^v/i, '');
        const assets = (data.assets || []).map((a) => ({
          name: a.name,
          url: a.browser_download_url,
          size_mb: Math.max(1, Math.round(a.size / (1024 * 1024))),
        }));
        const preferredAsset = platform === 'android'
          ? (assets.find((a) => a.name.toLowerCase().endsWith('.apk')) || assets[0])
          : (assets.find((a) => a.name.toLowerCase().endsWith('.exe')) || assets[0]);

        const isNewer = Boolean(latestTag && compareSemver(latestTag, installedVer) > 0);
        const effectiveLatest = isNewer ? latestTag : installedVer;
        const isDismissed = Boolean(!manual && dismissedVer && compareSemver(dismissedVer, effectiveLatest) >= 0);

        return sendJson(res, 200, {
          installed_version: installedVer,
          current_version: installedVer,
          latest_version: effectiveLatest,
          github_tag: latestTag || installedVer,
          has_update: isNewer,
          up_to_date: !isNewer,
          dismissed: isDismissed,
          update_url: data.html_url || UPDATE_URL,
          download_url: preferredAsset?.url || null,
          asset_name: preferredAsset?.name || '',
          release_name: data.name || `Release v${effectiveLatest}`,
          release_notes: data.body || '',
          published_at: data.published_at,
          assets,
        });
      }
    } catch {}

    return sendJson(res, 200, {
      installed_version: installedVer,
      current_version: installedVer,
      latest_version: installedVer,
      github_tag: installedVer,
      has_update: false,
      up_to_date: true,
      dismissed: false,
      update_url: UPDATE_URL,
      release_name: `Release v${installedVer}`,
      release_notes: 'Running current installed version.',
      assets: [],
    });
  }

  if (pathname === '/api/app-update/dismiss' && req.method === 'POST') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const ver = String(payload.version || '').replace(/^v/i, '');
    if (ver) {
      settings.dismissed_update_version = ver;
      saveSettings(settings);
    }
    return sendJson(res, 200, { status: 'dismissed', version: ver });
  }

  if (pathname === '/api/app-update/download') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const downloadsDir = resolveDownloadsDir(settings.downloads_dir);
    const downloadUrl = (payload.url || '').trim();
    const fileName = path.basename(payload.filename || 'LENLU_DLP_Release.apk');
    const targetPath = path.join(downloadsDir, fileName);
    const targetVersion = String(payload.version || '').replace(/^v/i, '');

    if (!downloadUrl || (!downloadUrl.startsWith('https://') && !downloadUrl.startsWith('http://'))) {
      return sendJson(res, 404, { detail: 'No downloadable APK asset URL found on that GitHub release.' });
    }

    broadcastLog(`[updater] Downloading ${fileName} from GitHub Releases...`, 'info');
    try {
      const resp = await fetch(downloadUrl, { signal: AbortSignal.timeout(30000) });
      if (!resp.ok) {
        return sendJson(res, resp.status, { detail: `GitHub asset returned HTTP ${resp.status}.` });
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length === 0) {
        return sendJson(res, 502, { detail: 'Downloaded release asset was empty.' });
      }
      fs.writeFileSync(targetPath, buf);
      if (targetVersion && compareSemver(targetVersion, settings.installed_version || APP_VERSION) > 0) {
        settings.installed_version = targetVersion;
        settings.dismissed_update_version = '';
        saveSettings(settings);
      }
      broadcastLog(`[updater] Saved ${fileName} (${buf.length} bytes)`, 'success');
      return sendJson(res, 200, {
        status: 'ready',
        installed_version: settings.installed_version || APP_VERSION,
        file_path: targetPath,
        file_name: fileName,
        stream_url: `/api/play/${encodeURIComponent(fileName)}?download=1`,
        message: `Downloaded ${fileName} from GitHub Releases.`,
      });
    } catch (err) {
      return sendJson(res, 502, { detail: `Release download failed: ${err.message}` });
    }
  }

  if (pathname === '/api/app-update/install') {
    const payload = await parseJsonBody(req);
    const settings = loadSettings();
    const targetVersion = String(payload.version || '').replace(/^v/i, '');
    if (targetVersion && compareSemver(targetVersion, settings.installed_version || APP_VERSION) > 0) {
      settings.installed_version = targetVersion;
      settings.dismissed_update_version = '';
      saveSettings(settings);
    }
    return sendJson(res, 200, {
      status: 'launched',
      installed_version: settings.installed_version || APP_VERSION,
      message: 'Update version recorded.',
    });
  }

  // Real Command runner (yt-dlp / ffmpeg safe subcommands)
  if (pathname === '/api/execute' || pathname === '/api/shell') {
    const payload = await parseJsonBody(req);
    const cmd = (payload.command || '').trim();
    if (!cmd) return sendJson(res, 400, { detail: 'Empty command string.' });
    broadcastLog(`[console] > ${cmd}`, 'info');
    if (cmd.startsWith('yt-dlp ') || cmd === 'yt-dlp --version') {
      const parts = cmd.split(/\s+/).slice(1);
      try {
        const { stdout, stderr } = await execFileAsync(resolveYtDlpBinary(), parts, { timeout: 20000 });
        if (stdout) broadcastLog(stdout.trim(), 'info');
        if (stderr) broadcastLog(stderr.trim(), 'warning');
      } catch (e) {
        broadcastLog(String(e.stderr || e.message), 'error');
      }
    } else if (cmd.startsWith('ffmpeg ') || cmd === 'ffmpeg -version') {
      const parts = cmd.split(/\s+/).slice(1);
      try {
        const { stdout, stderr } = await execFileAsync('ffmpeg', parts, { timeout: 20000 });
        if (stdout) broadcastLog(stdout.trim(), 'info');
        if (stderr) broadcastLog(stderr.trim().slice(0, 400), 'info');
      } catch (e) {
        broadcastLog(String(e.stderr || e.message), 'error');
      }
    } else {
      broadcastLog('[console] Supported commands: yt-dlp <args>, ffmpeg <args>', 'warning');
    }
    return sendJson(res, 200, { status: 'executed' });
  }

  // PWA Manifest & Service Worker (from app/mobile/)
  if (pathname === '/manifest.webmanifest' || pathname === '/manifest.json') {
    const manifestPath = path.join(MOBILE_DIR, 'manifest.webmanifest');
    if (fs.existsSync(manifestPath)) {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      fs.createReadStream(manifestPath).pipe(res);
      return;
    }
  }

  if (pathname === '/sw.js') {
    const swPath = path.join(MOBILE_DIR, 'sw.js');
    if (fs.existsSync(swPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Service-Worker-Allowed': '/',
      });
      fs.createReadStream(swPath).pipe(res);
      return;
    }
  }

  // Separated Entry Routes: Mobile (/app/mobile/index.html) & Windows (/app/windows/index.html)
  const mobileHtmlPath = path.join(MOBILE_DIR, 'index.html');
  const windowsHtmlPath = path.join(WINDOWS_DIR, 'index.html');

  if (
    pathname === '/windows' ||
    pathname === '/windows/' ||
    pathname === '/desktop' ||
    pathname === '/local_host.html'
  ) {
    if (fs.existsSync(windowsHtmlPath)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, must-revalidate',
      });
      res.end(fs.readFileSync(windowsHtmlPath, 'utf-8'));
      return;
    }
  }

  if (
    pathname === '/' ||
    pathname === '/app' ||
    pathname === '/index.html'
  ) {
    const vp = (parsedUrl.searchParams.get('vp') || '').toLowerCase();
    const ua = String(req.headers['user-agent'] || '');
    const chMobile = req.headers['sec-ch-ua-mobile'] === '?1';
    const isMobileUa = chMobile || /android|iphone|ipad|ipod|mobile/i.test(ua);
    const preferMobile = vp === 'mobile' ? true : vp === 'windows' ? false : isMobileUa;
    const chosenHtml = preferMobile ? mobileHtmlPath : windowsHtmlPath;
    if (fs.existsSync(chosenHtml)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, must-revalidate',
      });
      res.end(fs.readFileSync(chosenHtml, 'utf-8'));
      return;
    }
  }

  if (
    pathname === '/mobile' ||
    pathname === '/mobile/' ||
    pathname === '/android' ||
    pathname === '/android.html'
  ) {
    if (fs.existsSync(mobileHtmlPath)) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, must-revalidate',
      });
      res.end(fs.readFileSync(mobileHtmlPath, 'utf-8'));
      return;
    }
  }

  // Static files across app/mobile, app/windows, public, landing, and root
  const relPath = pathname.replace(/^\/+/, '');
  const candidateRoots = [MOBILE_DIR, WINDOWS_DIR, PUBLIC_DIR, LANDING_DIR, __dirname];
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
          '.svg': 'image/svg+xml',
          '.json': 'application/json',
          '.webmanifest': 'application/manifest+json',
        }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      fs.createReadStream(resolved).pipe(res);
      return;
    }
  }

  // SPA fallback to Mobile shell
  if (fs.existsSync(mobileHtmlPath)) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, must-revalidate',
    });
    res.end(fs.readFileSync(mobileHtmlPath, 'utf-8'));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('404 Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`[LENLU DLP] Mobile (/mobile) & Windows (/windows) Studio listening on http://${HOST}:${PORT}`);
});
