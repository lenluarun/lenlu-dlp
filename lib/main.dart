import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'models/media_models.dart';
import 'theme/lenlu_theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const MyApp());
}

class MyApp extends StatefulWidget {
  const MyApp({super.key});

  @override
  State<MyApp> createState() => _MyAppState();
}

class _MyAppState extends State<MyApp> {
  LenluThemeId _currentTheme = LenluThemeId.dark;

  void _changeTheme(LenluThemeId themeId) {
    setState(() {
      _currentTheme = themeId;
    });
  }

  @override
  Widget build(BuildContext context) {
    final palette = LenluThemePalette.of(_currentTheme);
    return MaterialApp(
      title: 'LENLU DLP',
      debugShowCheckedModeBanner: false,
      theme: palette.toMaterialTheme(),
      home: MainScreen(
        currentTheme: _currentTheme,
        onThemeChanged: _changeTheme,
      ),
    );
  }
}

class MainScreen extends StatefulWidget {
  const MainScreen({
    super.key,
    required this.currentTheme,
    required this.onThemeChanged,
  });

  final LenluThemeId currentTheme;
  final ValueChanged<LenluThemeId> onThemeChanged;

  @override
  State<MainScreen> createState() => _MainScreenState();
}

class _MainScreenState extends State<MainScreen> {
  int _selectedIndex = 0;
  String _backendUrl = 'http://127.0.0.1:8000';
  bool _backendConnected = false;

  final TextEditingController _urlController = TextEditingController();
  bool _analyzing = false;
  VideoInfo? _videoInfo;
  String? _analysisError;

  DownloadProgress _downloadProgress = const DownloadProgress();
  Timer? _progressTimer;

  final List<QueueItem> _queueItems = [];
  List<LibraryFile> _libraryFiles = [];
  bool _loadingLibrary = false;

  final String _appVersion = '4.5.1';

  @override
  void initState() {
    super.initState();
    _checkBackendConnection();
  }

  @override
  void dispose() {
    _progressTimer?.cancel();
    _urlController.dispose();
    super.dispose();
  }

  Future<void> _checkBackendConnection() async {
    try {
      final res = await http
          .get(Uri.parse('$_backendUrl/api/version'))
          .timeout(const Duration(seconds: 3));
      if (res.statusCode == 200) {
        if (mounted) {
          setState(() {
            _backendConnected = true;
          });
        }
      } else {
        if (mounted) {
          setState(() {
            _backendConnected = false;
          });
        }
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _backendConnected = false;
        });
      }
    }
  }

  Future<void> _analyzeUrl() async {
    final url = _urlController.text.trim();
    if (url.isEmpty) return;

    setState(() {
      _analyzing = true;
      _analysisError = null;
      _videoInfo = null;
    });

    try {
      final uri = Uri.parse('$_backendUrl/api/info')
          .replace(queryParameters: {'url': url});
      final res = await http.get(uri).timeout(const Duration(seconds: 25));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        setState(() {
          _videoInfo = VideoInfo.fromJson(data, url);
          _analyzing = false;
        });
      } else {
        final err = jsonDecode(res.body);
        setState(() {
          _analysisError =
              err['detail']?.toString() ?? 'Failed to parse media details.';
          _analyzing = false;
        });
      }
    } catch (e) {
      setState(() {
        _analysisError = 'Connection error: ${e.toString()}';
        _analyzing = false;
      });
    }
  }

  Future<void> _startDownload(String formatId) async {
    if (_videoInfo == null) return;
    try {
      final uri = Uri.parse('$_backendUrl/api/download');
      final res = await http.post(
        uri,
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({
          'url': _videoInfo!.url,
          'format': formatId,
        }),
      );

      if (res.statusCode == 200) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Download started successfully!')),
          );
        }
        _startProgressPolling();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error starting download: $e')),
        );
      }
    }
  }

  void _startProgressPolling() {
    _progressTimer?.cancel();
    _progressTimer = Timer.periodic(const Duration(seconds: 1), (timer) async {
      try {
        final res = await http.get(Uri.parse('$_backendUrl/api/progress'));
        if (res.statusCode == 200) {
          final data = jsonDecode(res.body) as Map<String, dynamic>;
          final prog = DownloadProgress.fromJson(data);
          if (mounted) {
            setState(() {
              _downloadProgress = prog;
            });
          }
          if (prog.status == 'done' || prog.status == 'error') {
            timer.cancel();
            _fetchLibrary();
          }
        }
      } catch (_) {}
    });
  }

  Future<void> _fetchLibrary() async {
    setState(() {
      _loadingLibrary = true;
    });
    try {
      final res = await http.get(Uri.parse('$_backendUrl/api/library'));
      if (res.statusCode == 200) {
        final list = jsonDecode(res.body) as List<dynamic>;
        final files = list
            .whereType<Map<String, dynamic>>()
            .map(LibraryFile.fromJson)
            .toList();
        if (mounted) {
          setState(() {
            _libraryFiles = files;
            _loadingLibrary = false;
          });
        }
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loadingLibrary = false;
        });
      }
    }
  }

  Widget _buildLogoHeader() {
    final palette = LenluThemePalette.of(widget.currentTheme);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
        color: palette.glassStrong,
        border: const Border(bottom: BorderSide(color: LenluThemePalette.lineSoft)),
      ),
      child: Row(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Image.asset(
              'public/assets/aistudio/Untitled_-_December_01__2026_at_19.17.50_1a2c36c3.png',
              height: 40,
              width: 40,
              fit: BoxFit.cover,
              errorBuilder: (context, error, stackTrace) => Image.asset(
                'assets/images/lenlu_logo.png',
                height: 40,
                width: 40,
                fit: BoxFit.cover,
                errorBuilder: (context, error, stackTrace) => const Icon(
                  Icons.file_download,
                  color: Colors.white,
                  size: 32,
                ),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'LENLU DLP',
                style: monoStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.bold,
                  color: palette.accentHi,
                  letterSpacing: 1.2,
                ),
              ),
              Text(
                'v$_appVersion · Media Downloader',
                style: monoStyle(
                  fontSize: 11,
                  color: LenluThemePalette.text3,
                ),
              ),
            ],
          ),
          const Spacer(),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: _backendConnected
                  ? LenluThemePalette.successColor.withValues(alpha: 0.15)
                  : LenluThemePalette.alertColor.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: _backendConnected
                    ? LenluThemePalette.successColor
                    : LenluThemePalette.alertColor,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                CircleAvatar(
                  radius: 4,
                  backgroundColor: _backendConnected
                      ? LenluThemePalette.successColor
                      : LenluThemePalette.alertColor,
                ),
                const SizedBox(width: 6),
                Text(
                  _backendConnected ? 'ONLINE' : 'OFFLINE',
                  style: monoStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.bold,
                    color: _backendConnected
                        ? LenluThemePalette.successColor
                        : LenluThemePalette.alertColor,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDownloaderTab() {
    final palette = LenluThemePalette.of(widget.currentTheme);
    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Banner / Logo Hero
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: palette.glass,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: LenluThemePalette.line),
            ),
            child: Row(
              children: [
                Image.asset(
                  'public/assets/aistudio/Untitled_-_December_01__2026_at_19.17.50_1a2c36c3.png',
                  height: 64,
                  width: 64,
                  errorBuilder: (context, error, stackTrace) => Image.asset(
                    'assets/images/lenlu_logo.png',
                    height: 64,
                    width: 64,
                    errorBuilder: (context, error, stackTrace) => const Icon(
                      Icons.cloud_download,
                      size: 48,
                      color: Colors.white70,
                    ),
                  ),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Download Any Media',
                        style: monoStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                          color: LenluThemePalette.text,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Paste YouTube, Vimeo, Twitch or video URL below',
                        style: monoStyle(
                          fontSize: 12,
                          color: LenluThemePalette.text2,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),

          // URL Input Card
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: palette.glassStrong,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: LenluThemePalette.line),
            ),
            child: Column(
              children: [
                TextField(
                  controller: _urlController,
                  style: monoStyle(fontSize: 13, color: LenluThemePalette.text),
                  decoration: InputDecoration(
                    hintText: 'https://www.youtube.com/watch?v=...',
                    hintStyle: monoStyle(fontSize: 13, color: LenluThemePalette.text3),
                    filled: true,
                    fillColor: LenluThemePalette.bgPrimary,
                    prefixIcon: const Icon(Icons.link, color: Colors.white70),
                    suffixIcon: IconButton(
                      icon: const Icon(Icons.clear, color: Colors.white54),
                      onPressed: () => _urlController.clear(),
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                      borderSide: BorderSide.none,
                    ),
                  ),
                  onSubmitted: (_) => _analyzeUrl(),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton.icon(
                    onPressed: _analyzing ? null : _analyzeUrl,
                    icon: _analyzing
                        ? const SizedBox(
                            height: 18,
                            width: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.search),
                    label: Text(
                      _analyzing ? 'ANALYZING...' : 'FETCH MEDIA INFO',
                      style: monoStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: palette.accent,
                      foregroundColor: palette.accentInk,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),

          if (_analysisError != null) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: LenluThemePalette.alertColor.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: LenluThemePalette.alertColor),
              ),
              child: Row(
                children: [
                  const Icon(Icons.error_outline, color: LenluThemePalette.alertColor),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _analysisError!,
                      style: monoStyle(fontSize: 12, color: LenluThemePalette.text),
                    ),
                  ),
                ],
              ),
            ),
          ],

          if (_videoInfo != null) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: palette.glass,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: LenluThemePalette.line),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (_videoInfo!.thumbnail.isNotEmpty)
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: AspectRatio(
                        aspectRatio: 16 / 9,
                        child: Image.network(
                          _videoInfo!.thumbnail,
                          fit: BoxFit.cover,
                          errorBuilder: (context, error, stackTrace) => Container(
                            color: Colors.black26,
                            child: const Icon(Icons.movie, size: 48, color: Colors.white30),
                          ),
                        ),
                      ),
                    ),
                  const SizedBox(height: 12),
                  Text(
                    _videoInfo!.title,
                    style: monoStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.bold,
                      color: LenluThemePalette.text,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Text(
                        'By ${_videoInfo!.uploader}',
                        style: monoStyle(fontSize: 12, color: LenluThemePalette.text2),
                      ),
                      const Spacer(),
                      Text(
                        _videoInfo!.durationStr,
                        style: monoStyle(fontSize: 12, color: palette.accentHi),
                      ),
                    ],
                  ),
                  const Divider(height: 24, color: LenluThemePalette.lineSoft),
                  Text(
                    'Available Formats:',
                    style: monoStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.bold,
                      color: palette.accentHi,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Column(
                    children: _videoInfo!.formats.map((fmt) {
                      return Card(
                        color: LenluThemePalette.card,
                        margin: const EdgeInsets.only(bottom: 8),
                        child: ListTile(
                          title: Text(
                            fmt.displayLabel,
                            style: monoStyle(fontSize: 12),
                          ),
                          subtitle: Text(
                            'Codec: ${fmt.vcodec} / ${fmt.acodec}',
                            style: monoStyle(fontSize: 11, color: LenluThemePalette.text3),
                          ),
                          trailing: ElevatedButton(
                            onPressed: () => _startDownload(fmt.formatId),
                            style: ElevatedButton.styleFrom(
                              backgroundColor: palette.accent,
                              foregroundColor: palette.accentInk,
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                            ),
                            child: Text('Download', style: monoStyle(fontSize: 11)),
                          ),
                        ),
                      );
                    }).toList(),
                  ),
                ],
              ),
            ),
          ],

          if (_downloadProgress.isActive) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: palette.glassStrong,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: palette.accentHi),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        'DOWNLOADING MEDIA...',
                        style: monoStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.bold,
                          color: palette.accentHi,
                        ),
                      ),
                      const Spacer(),
                      Text(
                        '${_downloadProgress.percent.toStringAsFixed(1)}%',
                        style: monoStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.bold,
                          color: palette.accentHi,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  LinearProgressIndicator(
                    value: _downloadProgress.percent / 100,
                    backgroundColor: LenluThemePalette.bgPrimary,
                    color: palette.accentHi,
                    minHeight: 8,
                  ),
                  const SizedBox(height: 8),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Speed: ${_downloadProgress.speedStr}',
                        style: monoStyle(fontSize: 11, color: LenluThemePalette.text2),
                      ),
                      Text(
                        'ETA: ${_downloadProgress.etaStr}',
                        style: monoStyle(fontSize: 11, color: LenluThemePalette.text2),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildQueueTab() {
    final palette = LenluThemePalette.of(widget.currentTheme);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Batch Download Queue',
            style: monoStyle(
              fontSize: 18,
              fontWeight: FontWeight.bold,
              color: palette.accentHi,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'Add multiple links to download sequentially.',
            style: monoStyle(fontSize: 12, color: LenluThemePalette.text2),
          ),
          const SizedBox(height: 16),
          Expanded(
            child: _queueItems.isEmpty
                ? Center(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(Icons.queue, size: 48, color: Colors.white30),
                        const SizedBox(height: 8),
                        Text(
                          'No items in queue.',
                          style: monoStyle(color: LenluThemePalette.text3),
                        ),
                      ],
                    ),
                  )
                : ListView.builder(
                    itemCount: _queueItems.length,
                    itemBuilder: (context, index) {
                      final item = _queueItems[index];
                      return Card(
                        color: LenluThemePalette.card,
                        child: ListTile(
                          title: Text(item.url, style: monoStyle(fontSize: 12)),
                          subtitle: Text(
                            'Format: ${item.format} · Status: ${item.status}',
                            style: monoStyle(fontSize: 11, color: LenluThemePalette.text3),
                          ),
                          trailing: IconButton(
                            icon: const Icon(Icons.delete, color: LenluThemePalette.alertColor),
                            onPressed: () {
                              setState(() {
                                _queueItems.removeAt(index);
                              });
                            },
                          ),
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }

  Widget _buildLibraryTab() {
    final palette = LenluThemePalette.of(widget.currentTheme);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                'Media Library',
                style: monoStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.bold,
                  color: palette.accentHi,
                ),
              ),
              const Spacer(),
              IconButton(
                icon: const Icon(Icons.refresh),
                onPressed: _fetchLibrary,
              ),
            ],
          ),
          const SizedBox(height: 16),
          Expanded(
            child: _loadingLibrary
                ? const Center(child: CircularProgressIndicator())
                : _libraryFiles.isEmpty
                    ? Center(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            const Icon(Icons.folder_open, size: 48, color: Colors.white30),
                            const SizedBox(height: 8),
                            Text(
                              'No downloaded files found.',
                              style: monoStyle(color: LenluThemePalette.text3),
                            ),
                          ],
                        ),
                      )
                    : ListView.builder(
                        itemCount: _libraryFiles.length,
                        itemBuilder: (context, index) {
                          final file = _libraryFiles[index];
                          return Card(
                            color: LenluThemePalette.card,
                            child: ListTile(
                              leading: Icon(
                                file.isVideo ? Icons.movie : Icons.audiotrack,
                                color: palette.accentHi,
                              ),
                              title: Text(file.name, style: monoStyle(fontSize: 12)),
                              subtitle: Text(
                                formatBytes(file.size),
                                style: monoStyle(fontSize: 11, color: LenluThemePalette.text3),
                              ),
                            ),
                          );
                        },
                      ),
          ),
        ],
      ),
    );
  }

  Widget _buildSettingsTab() {
    final palette = LenluThemePalette.of(widget.currentTheme);
    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Settings & Preferences',
            style: monoStyle(
              fontSize: 18,
              fontWeight: FontWeight.bold,
              color: palette.accentHi,
            ),
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: palette.glassStrong,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: LenluThemePalette.line),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Backend API Server URL:', style: monoStyle(fontSize: 13)),
                const SizedBox(height: 8),
                TextFormField(
                  initialValue: _backendUrl,
                  style: monoStyle(fontSize: 12),
                  decoration: InputDecoration(
                    filled: true,
                    fillColor: LenluThemePalette.bgPrimary,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                  ),
                  onChanged: (val) => _backendUrl = val,
                ),
                const SizedBox(height: 16),
                Text('Theme Selection:', style: monoStyle(fontSize: 13)),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  children: LenluThemeId.values.map((t) {
                    final selected = widget.currentTheme == t;
                    return ChoiceChip(
                      label: Text(t.label, style: monoStyle(fontSize: 11)),
                      selected: selected,
                      selectedColor: palette.accent,
                      onSelected: (_) => widget.onThemeChanged(t),
                    );
                  }).toList(),
                ),
                const Divider(height: 24, color: LenluThemePalette.lineSoft),
                Row(
                  children: [
                    Text('Application Version:', style: monoStyle(fontSize: 12)),
                    const Spacer(),
                    Text(
                      'v$_appVersion',
                      style: monoStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.bold,
                        color: palette.accentHi,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            _buildLogoHeader(),
            Expanded(
              child: IndexedStack(
                index: _selectedIndex,
                children: [
                  _buildDownloaderTab(),
                  _buildQueueTab(),
                  _buildLibraryTab(),
                  _buildSettingsTab(),
                ],
              ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: BottomNavigationBar(
        currentIndex: _selectedIndex,
        onTap: (index) => setState(() => _selectedIndex = index),
        type: BottomNavigationBarType.fixed,
        backgroundColor: LenluThemePalette.of(widget.currentTheme).glassStrong,
        selectedItemColor: LenluThemePalette.of(widget.currentTheme).accentHi,
        unselectedItemColor: LenluThemePalette.text3,
        items: const [
          BottomNavigationBarItem(icon: Icon(Icons.download), label: 'Downloader'),
          BottomNavigationBarItem(icon: Icon(Icons.queue), label: 'Queue'),
          BottomNavigationBarItem(icon: Icon(Icons.folder), label: 'Library'),
          BottomNavigationBarItem(icon: Icon(Icons.settings), label: 'Settings'),
        ],
      ),
    );
  }
}
