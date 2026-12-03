class StreamFormat {
  const StreamFormat({
    required this.formatId,
    required this.ext,
    required this.resolution,
    required this.filesizeStr,
    required this.vcodec,
    required this.acodec,
    required this.fps,
    required this.type,
    required this.note,
  });

  final String formatId;
  final String ext;
  final String resolution;
  final String filesizeStr;
  final String vcodec;
  final String acodec;
  final String fps;
  final String type; // video | audio | combined
  final String note;

  factory StreamFormat.fromJson(Map<String, dynamic> json) {
    final vcodec = (json['vcodec'] ?? 'none').toString();
    final acodec = (json['acodec'] ?? 'none').toString();
    final hasV = vcodec != 'none' && vcodec.isNotEmpty;
    final hasA = acodec != 'none' && acodec.isNotEmpty;
    final inferredType = (json['type'] ??
            (hasV && hasA
                ? 'combined'
                : hasV
                    ? 'video'
                    : 'audio'))
        .toString()
        .toLowerCase();

    final sizeBytes = json['filesize'] ?? json['filesize_approx'];
    final filesizeStr = json['filesize_str']?.toString() ??
        (sizeBytes is num ? formatBytes(sizeBytes.toInt()) : '—');

    return StreamFormat(
      formatId: (json['format_id'] ?? '').toString(),
      ext: (json['ext'] ?? 'mp4').toString(),
      resolution: (json['resolution'] ??
              (json['height'] != null ? '${json['height']}p' : 'audio'))
          .toString(),
      filesizeStr: filesizeStr,
      vcodec: vcodec,
      acodec: acodec,
      fps: json['fps'] != null ? '${json['fps']}' : '—',
      type: inferredType,
      note: (json['format_note'] ?? '').toString(),
    );
  }

  String get displayLabel {
    final parts = <String>[
      formatId,
      ext.toUpperCase(),
      resolution,
      if (filesizeStr != '—') filesizeStr,
      if (note.isNotEmpty) note,
    ];
    return parts.join(' · ');
  }
}

class VideoInfo {
  const VideoInfo({
    required this.url,
    required this.title,
    required this.uploader,
    required this.durationStr,
    required this.thumbnail,
    required this.formats,
  });

  final String url;
  final String title;
  final String uploader;
  final String durationStr;
  final String thumbnail;
  final List<StreamFormat> formats;

  factory VideoInfo.fromJson(Map<String, dynamic> json, String fallbackUrl) {
    final rawFormats = (json['formats'] as List<dynamic>? ?? []);
    final formats = rawFormats
        .whereType<Map<String, dynamic>>()
        .map(StreamFormat.fromJson)
        .toList();
    return VideoInfo(
      url: (json['webpage_url'] ?? json['url'] ?? fallbackUrl).toString(),
      title: (json['title'] ?? 'Untitled Media').toString(),
      uploader: (json['uploader'] ?? json['channel'] ?? 'Unknown').toString(),
      durationStr: (json['duration_string'] ??
              _formatDuration(json['duration']))
          .toString(),
      thumbnail: (json['thumbnail'] ?? '').toString(),
      formats: formats,
    );
  }

  static String _formatDuration(dynamic seconds) {
    if (seconds is! num) return '--:--';
    final s = seconds.toInt();
    final h = s ~/ 3600;
    final m = (s % 3600) ~/ 60;
    final sec = s % 60;
    if (h > 0) {
      return '$h:${m.toString().padLeft(2, '0')}:${sec.toString().padLeft(2, '0')}';
    }
    return '${m.toString().padLeft(2, '0')}:${sec.toString().padLeft(2, '0')}';
  }
}

class LibraryFile {
  const LibraryFile({
    required this.name,
    required this.size,
    required this.modified,
    required this.kind,
    this.thumbnail,
  });

  final String name;
  final int size;
  final double modified;
  final String kind; // video | audio | other
  final String? thumbnail;

  bool get isAudio => kind == 'audio';
  bool get isVideo => kind == 'video';

  factory LibraryFile.fromJson(Map<String, dynamic> json) {
    return LibraryFile(
      name: (json['name'] ?? '').toString(),
      size: (json['size'] as num?)?.toInt() ?? 0,
      modified: (json['modified'] as num?)?.toDouble() ?? 0,
      kind: (json['kind'] ?? 'video').toString(),
      thumbnail: json['thumbnail']?.toString(),
    );
  }
}

class DownloadProgress {
  const DownloadProgress({
    this.status = 'idle',
    this.percent = 0,
    this.speedStr = '0 B/s',
    this.etaStr = '--:--',
    this.sizeStr = '0 B / 0 B',
    this.title = '',
    this.filename = '',
  });

  final String status;
  final double percent;
  final String speedStr;
  final String etaStr;
  final String sizeStr;
  final String title;
  final String filename;

  bool get isActive =>
      status == 'downloading' ||
      status == 'processing' ||
      status == 'starting';

  factory DownloadProgress.fromJson(Map<String, dynamic> json) {
    return DownloadProgress(
      status: (json['status'] ?? 'idle').toString(),
      percent: ((json['percent'] as num?)?.toDouble() ?? 0).clamp(0, 100),
      speedStr: (json['speed_str'] ?? '0 B/s').toString(),
      etaStr: (json['eta_str'] ?? '--:--').toString(),
      sizeStr: (json['_size'] ?? json['size_str'] ?? '0 B / 0 B').toString(),
      title: (json['title'] ?? '').toString(),
      filename: (json['filename'] ?? '').toString(),
    );
  }
}

class LogEntry {
  const LogEntry({
    required this.message,
    required this.level,
    required this.timestamp,
  });

  final String message;
  final String level; // info | success | warning | error
  final String timestamp;

  factory LogEntry.fromJson(Map<String, dynamic> json) {
    return LogEntry(
      message: (json['message'] ?? json['msg'] ?? '').toString(),
      level: (json['level'] ?? 'info').toString(),
      timestamp: (json['timestamp'] ?? '').toString(),
    );
  }
}

class QueueItem {
  QueueItem({
    required this.id,
    required this.url,
    required this.format,
    this.status = 'pending', // pending | running | done | error
  });

  final String id;
  final String url;
  final String format;
  String status;

  Map<String, dynamic> toJson() => {
        'id': id,
        'url': url,
        'format': format,
        'status': status,
      };

  factory QueueItem.fromJson(Map<String, dynamic> json) => QueueItem(
        id: (json['id'] ?? '').toString(),
        url: (json['url'] ?? '').toString(),
        format: (json['format'] ?? 'best').toString(),
        status: (json['status'] ?? 'pending').toString(),
      );
}

class BatchItem {
  BatchItem({
    required this.url,
    this.status = 'pending',
  });

  final String url;
  String status;
}

class AppSettings {
  const AppSettings({
    this.downloadsDir = '',
    this.defaultFormat = 'bestvideo+bestaudio/best',
    this.rateLimit = 'none',
    this.proxy = '',
    this.cookiesFile = '',
    this.cookiesBrowser = '',
    this.deployedUrl = '',
    this.autoOpenBrowser = true,
    this.sponsorBlock = false,
    this.embedMetadata = true,
    this.writeThumbnail = true,
    this.theme = 'dark',
  });

  final String downloadsDir;
  final String defaultFormat;
  final String rateLimit;
  final String proxy;
  final String cookiesFile;
  final String cookiesBrowser;
  final String deployedUrl;
  final bool autoOpenBrowser;
  final bool sponsorBlock;
  final bool embedMetadata;
  final bool writeThumbnail;
  final String theme;

  AppSettings copyWith({
    String? downloadsDir,
    String? defaultFormat,
    String? rateLimit,
    String? proxy,
    String? cookiesFile,
    String? cookiesBrowser,
    String? deployedUrl,
    bool? autoOpenBrowser,
    bool? sponsorBlock,
    bool? embedMetadata,
    bool? writeThumbnail,
    String? theme,
  }) {
    return AppSettings(
      downloadsDir: downloadsDir ?? this.downloadsDir,
      defaultFormat: defaultFormat ?? this.defaultFormat,
      rateLimit: rateLimit ?? this.rateLimit,
      proxy: proxy ?? this.proxy,
      cookiesFile: cookiesFile ?? this.cookiesFile,
      cookiesBrowser: cookiesBrowser ?? this.cookiesBrowser,
      deployedUrl: deployedUrl ?? this.deployedUrl,
      autoOpenBrowser: autoOpenBrowser ?? this.autoOpenBrowser,
      sponsorBlock: sponsorBlock ?? this.sponsorBlock,
      embedMetadata: embedMetadata ?? this.embedMetadata,
      writeThumbnail: writeThumbnail ?? this.writeThumbnail,
      theme: theme ?? this.theme,
    );
  }

  factory AppSettings.fromJson(Map<String, dynamic> json) {
    return AppSettings(
      downloadsDir: (json['downloads_dir'] ?? '').toString(),
      defaultFormat:
          (json['default_format'] ?? 'bestvideo+bestaudio/best').toString(),
      rateLimit: (json['ratelimit'] ?? json['rate_limit'] ?? 'none').toString(),
      proxy: (json['proxy'] ?? '').toString(),
      cookiesFile: (json['cookies_file'] ?? '').toString(),
      cookiesBrowser: (json['cookies_from_browser'] ?? '').toString(),
      deployedUrl: (json['deployed_frontend_url'] ?? '').toString(),
      autoOpenBrowser: json['auto_open_browser'] != false,
      sponsorBlock: json['sponsorblock'] == true,
      embedMetadata: json['embed_metadata'] != false,
      writeThumbnail: json['write_thumbnail'] != false,
      theme: (json['theme'] ?? 'dark').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'downloads_dir': downloadsDir,
        'default_format': defaultFormat,
        'ratelimit': rateLimit,
        'proxy': proxy,
        'cookies_file': cookiesFile,
        'cookies_from_browser': cookiesBrowser,
        'deployed_frontend_url': deployedUrl,
        'auto_open_browser': autoOpenBrowser,
        'sponsorblock': sponsorBlock,
        'embed_metadata': embedMetadata,
        'write_thumbnail': writeThumbnail,
        'theme': theme,
      };
}

class RecentDownload {
  const RecentDownload({
    required this.title,
    required this.format,
    required this.size,
    required this.success,
    required this.speed,
  });

  final String title;
  final String format;
  final int size;
  final bool success;
  final String speed;

  factory RecentDownload.fromJson(Map<String, dynamic> json) {
    return RecentDownload(
      title: (json['title'] ?? '').toString(),
      format: (json['format'] ?? 'video').toString(),
      size: (json['size'] as num?)?.toInt() ?? 0,
      success: json['success'] != false,
      speed: (json['speed'] ?? '—').toString(),
    );
  }
}

class AppStats {
  const AppStats({
    this.folder = '',
    this.totalDownloads = 0,
    this.successfulDownloads = 0,
    this.failedDownloads = 0,
    this.successRate = 0,
    this.totalBytesTransferred = 0,
    this.avgSpeed = '—',
    this.videoCount = 0,
    this.audioCount = 0,
    this.bestCount = 0,
    this.otherCount = 0,
    this.recent = const [],
  });

  final String folder;
  final int totalDownloads;
  final int successfulDownloads;
  final int failedDownloads;
  final int successRate;
  final int totalBytesTransferred;
  final String avgSpeed;
  final int videoCount;
  final int audioCount;
  final int bestCount;
  final int otherCount;
  final List<RecentDownload> recent;

  factory AppStats.fromJson(Map<String, dynamic> json) {
    final rawRecent = (json['recent'] as List<dynamic>? ?? []);
    return AppStats(
      folder: (json['folder'] ?? '').toString(),
      totalDownloads: (json['total_downloads'] as num?)?.toInt() ?? 0,
      successfulDownloads:
          (json['successful_downloads'] as num?)?.toInt() ?? 0,
      failedDownloads: (json['failed_downloads'] as num?)?.toInt() ?? 0,
      successRate: (json['success_rate'] as num?)?.toInt() ?? 0,
      totalBytesTransferred:
          (json['total_bytes_transferred'] as num?)?.toInt() ?? 0,
      avgSpeed: (json['avg_speed'] ?? '—').toString(),
      videoCount: (json['video_count'] as num?)?.toInt() ?? 0,
      audioCount: (json['audio_count'] as num?)?.toInt() ?? 0,
      bestCount: (json['best_count'] as num?)?.toInt() ?? 0,
      otherCount: (json['other_count'] as num?)?.toInt() ?? 0,
      recent: rawRecent
          .whereType<Map<String, dynamic>>()
          .map(RecentDownload.fromJson)
          .toList(),
    );
  }
}

class VersionInfo {
  const VersionInfo({
    this.version = '4.5.1',
    this.latestVersion = '4.5.1',
    this.hasUpdate = false,
    this.updateUrl = 'https://github.com/lenluarun/lenlu-dlp/releases',
    this.notes = '',
  });

  final String version;
  final String latestVersion;
  final bool hasUpdate;
  final String updateUrl;
  final String notes;

  factory VersionInfo.fromJson(Map<String, dynamic> json) {
    return VersionInfo(
      version: (json['installed_version'] ?? json['version'] ?? '4.5.1')
          .toString(),
      latestVersion:
          (json['latest_version'] ?? json['version'] ?? '4.5.1').toString(),
      hasUpdate: json['has_update'] == true,
      updateUrl: (json['update_url'] ??
              'https://github.com/lenluarun/lenlu-dlp/releases')
          .toString(),
      notes: (json['release_notes'] ?? json['notes'] ?? '').toString(),
    );
  }
}

String formatBytes(int bytes) {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  var value = bytes.toDouble();
  var idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return '${value.toStringAsFixed(idx == 0 ? 0 : 1)} ${units[idx]}';
}
