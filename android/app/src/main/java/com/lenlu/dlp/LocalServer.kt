package com.lenlu.dlp

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

class LocalServer(private val context: Context, private val port: Int = 3000) {

    init {
        try {
            com.yausername.youtubedl_android.YoutubeDL.getInstance().init(context)
            com.yausername.ffmpeg.FFmpeg.getInstance().init(context)
            Log.i("LocalServer", "YoutubeDL and FFmpeg initialized in LocalServer init")
        } catch (e: Exception) {
            Log.w("LocalServer", "YoutubeDL init warning in LocalServer init: ${e.message}")
        }
    }

    private var serverSocket: ServerSocket? = null
    private var isRunning = false
    private val executor = Executors.newCachedThreadPool()
    private val scope = CoroutineScope(Dispatchers.IO)
    private val sseStreams = CopyOnWriteArrayList<OutputStream>()
    private val logHistory = CopyOnWriteArrayList<JSONObject>()

    private var activeYtdlpProcess: Process? = null
    private var lastProgressState = JSONObject().apply {
        put("status", "idle")
        put("title", "")
        put("percent", 0)
        put("task_id", null)
    }

    companion object {
        private const val TAG = "LocalServer"
    }

    fun start() {
        if (isRunning) return
        try {
            isRunning = true
            serverSocket = ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"))
            Log.i(TAG, "LocalServer listening on http://127.0.0.1:$port")

            executor.execute {
                while (isRunning) {
                    val server = serverSocket ?: break
                    if (server.isClosed) break
                    try {
                        val client = server.accept()
                        executor.execute { handleClient(client) }
                    } catch (e: Exception) {
                        if (isRunning) Log.w(TAG, "Accept socket error", e)
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed starting LocalServer on port $port", e)
        }
    }

    fun stop() {
        isRunning = false
        try {
            killActiveDownload()
            serverSocket?.close()
            serverSocket = null
            executor.shutdownNow()
            Log.i(TAG, "LocalServer stopped")
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping LocalServer", e)
        }
    }

    private fun handleClient(socket: Socket) {
        try {
            socket.soTimeout = 10000
            val input = socket.getInputStream()
            val output = socket.getOutputStream()
            val reader = BufferedReader(InputStreamReader(input, Charsets.UTF_8))

            val requestLine = reader.readLine() ?: return socket.close()
            val parts = requestLine.split(" ")
            if (parts.size < 2) return socket.close()

            val method = parts[0].uppercase()
            val fullUrl = parts[1]
            val path = fullUrl.split("?")[0]

            val headers = mutableMapOf<String, String>()
            var line: String?
            var contentLength = 0
            while (reader.readLine().also { line = it } != null) {
                val currentLine = line ?: break
                if (currentLine.isBlank()) break
                val colonIdx = currentLine.indexOf(":")
                if (colonIdx != -1) {
                    val k = currentLine.substring(0, colonIdx).trim().lowercase()
                    val v = currentLine.substring(colonIdx + 1).trim()
                    headers[k] = v
                    if (k == "content-length") contentLength = v.toIntOrNull() ?: 0
                }
            }

            var body = ""
            if (contentLength > 0) {
                val buf = CharArray(contentLength)
                var read = 0
                while (read < contentLength) {
                    val r = reader.read(buf, read, contentLength - read)
                    if (r <= 0) break
                    read += r
                }
                body = String(buf, 0, read)
            }

            Log.d(TAG, "HTTP $method $path")

            if (method == "OPTIONS") {
                val corsHeaders = "HTTP/1.1 200 OK\r\n" +
                        "Access-Control-Allow-Origin: *\r\n" +
                        "Access-Control-Allow-Methods: GET, POST, OPTIONS, DELETE, PUT\r\n" +
                        "Access-Control-Allow-Headers: Content-Type, Accept, Authorization\r\n" +
                        "Content-Length: 0\r\n\r\n"
                output.write(corsHeaders.toByteArray(Charsets.UTF_8))
                output.flush()
                socket.close()
                return
            }

            when {
                path == "/" || path == "/app" || path == "/app/" || path == "/app/index.html" || path == "/app/local_host.html" -> {
                    serveAssetFile(output, "app/gui/local_host.html", "text/html; charset=utf-8")
                }
                path.startsWith("/app/gui/") -> {
                    val subPath = path.substring("/app/gui/".length)
                    serveAssetFile(output, "app/gui/$subPath", getMimeType(subPath))
                }
                path.startsWith("/app/") -> {
                    val subPath = path.substring("/app/".length)
                    serveAssetFile(output, "app/gui/$subPath", getMimeType(subPath))
                }
                path.startsWith("/public/") || path.startsWith("/assets/") -> {
                    serveAssetFile(output, path, getMimeType(path))
                }
                path == "/api/version" -> sendJson(output, 200, JSONObject().put("version", "4.0.0").put("installed_version", "4.0.0"))
                path == "/api/settings" -> handleSettings(output, method, body)
                path == "/api/stats" -> sendJson(output, 200, JSONObject().put("total_downloads", 0).put("recent", JSONArray()))
                path == "/api/stats/reset" -> sendJson(output, 200, JSONObject().put("status", "ok"))
                path == "/api/info" -> handleInfo(output, body)
                path == "/api/download" -> handleDownload(output, body)
                path == "/api/progress/stream" -> handleSseStream(output, socket)
                path == "/api/cancel" -> handleCancel(output)
                path == "/api/task-status" -> sendJson(output, 200, lastProgressState)
                path == "/api/library" && method == "GET" -> handleLibrary(output)
                path == "/api/library/clear_all" -> handleLibraryClearAll(output)
                path.startsWith("/api/library/") && method == "DELETE" -> handleLibraryDelete(output, path.removePrefix("/api/library/"))
                path.startsWith("/api/play/") -> handlePlayFile(output, path.removePrefix("/api/play/"))
                path == "/api/select-download-folder" -> handleSelectFolder(output)
                path == "/api/execute" -> sendJson(output, 200, JSONObject().put("status", "started").put("message", "Executed"))
                path == "/api/download-thumbnail" -> sendJson(output, 200, JSONObject().put("message", "Thumbnail downloaded"))
                path.startsWith("/api/app-update/") -> sendJson(output, 200, JSONObject().put("latest", false).put("version", "4.0.0"))
                else -> serveAssetFile(output, "app/gui/local_host.html", "text/html; charset=utf-8")
            }

            if (!path.contains("/api/progress/stream")) {
                socket.close()
            }
        } catch (e: Exception) {
            Log.w(TAG, "Client handle error", e)
            try { socket.close() } catch (_: Exception) {}
        }
    }

    private fun handleSettings(out: OutputStream, method: String, body: String) {
        val settingsFile = File(context.filesDir, "settings.json")
        if (method == "POST" && body.isNotEmpty()) {
            try {
                val json = JSONObject(body)
                settingsFile.writeText(json.toString(2))
                sendJson(out, 200, json)
                return
            } catch (e: Exception) {
                Log.w(TAG, "Save settings error", e)
            }
        }

        val defaults = JSONObject().apply {
            put("downloads_dir", "/storage/emulated/0/Download/LENLU_DLP")
            put("format_default", "best")
            put("sponsorblock", false)
            put("embed_metadata", true)
            put("embed_thumbnail", true)
            put("speed_limit", "none")
            put("proxy", "")
            put("cookies_file", "")
            put("theme", "dark")
            put("open_browser", false)
            put("installed_version", "4.0.0")
            put("default_options", JSONObject().apply {
                put("outtmpl", "/storage/emulated/0/Download/LENLU_DLP/%(title)s.%(ext)s")
                put("format", "best")
            })
        }
        if (settingsFile.exists()) {
            try {
                val saved = JSONObject(settingsFile.readText())
                for (key in saved.keys()) {
                    defaults.put(key, saved.get(key))
                }
            } catch (_: Exception) {}
        }
        sendJson(out, 200, defaults)
    }

    private fun configureProcessEnvironment(pb: ProcessBuilder) {
        val binDir = File(context.filesDir, "bin")
        val libDir = File(context.filesDir, "lib")
        val pyLibDir = File(context.filesDir, "python_lib")

        val env = pb.environment()
        val currentPath = env["PATH"] ?: ""
        env["PATH"] = "${binDir.absolutePath}${File.pathSeparator}${System.getenv("PATH") ?: ""}${File.pathSeparator}$currentPath"

        val currentLd = env["LD_LIBRARY_PATH"] ?: ""
        env["LD_LIBRARY_PATH"] = "${libDir.absolutePath}${File.pathSeparator}${binDir.absolutePath}${File.pathSeparator}$currentLd"

        env["PYTHONHOME"] = context.filesDir.absolutePath
        env["PYTHONPATH"] = "${pyLibDir.absolutePath}${File.pathSeparator}${libDir.absolutePath}"
    }

    private fun isWorkingCommand(cmd: List<String>): Boolean {
        if (cmd.isEmpty()) return false
        val exe = File(cmd[0])
        if (cmd[0].startsWith("/") && (!exe.exists() || exe.length() == 0L)) return false
        return try {
            val testCmd = cmd.toMutableList().apply { add("--version") }
            val pb = ProcessBuilder(testCmd)
            configureProcessEnvironment(pb)
            pb.redirectErrorStream(true)
            val proc = pb.start()
            val output = try { proc.inputStream.bufferedReader().readText() } catch (_: Exception) { "" }
            val exited = proc.waitFor(3000, java.util.concurrent.TimeUnit.MILLISECONDS)
            if (exited && proc.exitValue() == 0) {
                Log.i(TAG, "Validated working command ${cmd.joinToString(" ")}: ${output.take(100)}")
                true
            } else {
                proc.destroyForcibly()
                Log.w(TAG, "Command ${cmd.joinToString(" ")} failed validation (exit=${if (exited) proc.exitValue() else "timeout"}): ${output.take(100)}")
                false
            }
        } catch (e: Exception) {
            Log.w(TAG, "Command ${cmd.joinToString(" ")} exception during validation: ${e.message}")
            false
        }
    }

    private fun buildYtdlpCommand(): List<String> {
        val binDir = File(context.filesDir, "bin")
        val ytdlpFile = File(binDir, "yt-dlp")
        val pythonFile = File(binDir, "python")
        val python3File = File(binDir, "python3")
        val linker64 = File("/system/bin/linker64")
        val linker = File("/system/bin/linker")

        val candidates = mutableListOf<List<String>>()

        if (pythonFile.exists()) {
            candidates.add(listOf(pythonFile.absolutePath))
            if (linker64.exists()) candidates.add(listOf(linker64.absolutePath, pythonFile.absolutePath))
            if (linker.exists()) candidates.add(listOf(linker.absolutePath, pythonFile.absolutePath))
        }
        if (python3File.exists()) {
            candidates.add(listOf(python3File.absolutePath))
            if (linker64.exists()) candidates.add(listOf(linker64.absolutePath, python3File.absolutePath))
            if (linker.exists()) candidates.add(listOf(linker.absolutePath, python3File.absolutePath))
        }
        candidates.add(listOf("python3"))
        candidates.add(listOf("python"))

        for (cand in candidates) {
            if (isWorkingCommand(cand)) {
                val fullCmd = cand.toMutableList()
                if (ytdlpFile.exists()) {
                    fullCmd.add(ytdlpFile.absolutePath)
                } else {
                    fullCmd.add("yt-dlp")
                }
                Log.i(TAG, "Selected working yt-dlp launcher: ${fullCmd.joinToString(" ")}")
                return fullCmd
            }
        }

        Log.w(TAG, "No validated Python launcher found, defaulting to system python")
        return listOf("python", if (ytdlpFile.exists()) ytdlpFile.absolutePath else "yt-dlp")
    }

    private fun handleInfo(out: OutputStream, body: String) {
        try {
            val reqJson = JSONObject(if (body.isEmpty()) "{}" else body)
            val url = reqJson.optString("url", "").trim()

            if (url.isEmpty()) {
                sendJson(out, 400, JSONObject().put("error", "URL is required"))
                return
            }

            try {
                com.yausername.youtubedl_android.YoutubeDL.getInstance().init(context)
            } catch (_: Exception) {}

            Log.i(TAG, "Fetching info using native YoutubeDL for: $url")
            val request = com.yausername.youtubedl_android.YoutubeDLRequest(url).apply {
                addOption("--dump-single-json")
                addOption("--no-playlist")
                addOption("--no-warnings")
                addOption("--no-check-certificates")
                addOption("--geo-bypass")
                addOption("--user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36")
            }

            val response = com.yausername.youtubedl_android.YoutubeDL.getInstance().execute(request)
            val infoStr = response.out.trim()

            if (infoStr.startsWith("{")) {
                sendJson(out, 200, JSONObject(infoStr))
                return
            } else {
                val errText = if (response.err.isNotBlank()) response.err else infoStr
                Log.w(TAG, "YoutubeDL info response non-JSON: $errText")
                sendJson(out, 500, JSONObject().put("error", "Failed fetching info from yt-dlp: ${errText.take(300)}"))
                return
            }
        } catch (e: Exception) {
            Log.e(TAG, "YoutubeDL native info error", e)
            val msg = e.message ?: e.toString()
            sendJson(out, 500, JSONObject().put("error", "Failed fetching info from yt-dlp: $msg"))
        }
    }

    private fun handleInfoFallback(out: OutputStream, body: String) {
        try {
            val reqJson = JSONObject(if (body.isEmpty()) "{}" else body)
            val url = reqJson.optString("url", "").trim()

            val binDir = File(context.filesDir, "bin")
            val nodeFile = File(binDir, "node")
            val cmdList = buildYtdlpCommand().toMutableList()

            cmdList.addAll(listOf("--dump-single-json", "--no-playlist", "--no-warnings"))

            if (nodeFile.exists() && nodeFile.length() > 0) {
                cmdList.add("--js-runtimes")
                cmdList.add("node:${nodeFile.absolutePath}")
            }

            cmdList.add(url)

            Log.i(TAG, "Running fallback info command: ${cmdList.joinToString(" ")}")

            val pb = ProcessBuilder(cmdList)
            pb.directory(binDir)
            configureProcessEnvironment(pb)

            val process = pb.start()
            val reader = BufferedReader(InputStreamReader(process.inputStream, Charsets.UTF_8))
            val errReader = BufferedReader(InputStreamReader(process.errorStream, Charsets.UTF_8))
            val sb = StringBuilder()
            var line: String?
            while (reader.readLine().also { line = it } != null) {
                sb.append(line)
            }

            val errSb = StringBuilder()
            var errLine: String?
            while (errReader.readLine().also { errLine = it } != null) {
                errSb.append(errLine).append("\n")
            }

            process.waitFor()

            val infoStr = sb.toString().trim()
            if (infoStr.startsWith("{")) {
                sendJson(out, 200, JSONObject(infoStr))
            } else {
                Log.e(TAG, "yt-dlp info error output: $errSb")
                sendJson(out, 500, JSONObject().put("error", "Failed fetching info from yt-dlp: ${errSb.toString().take(200)}"))
            }
        } catch (e: Exception) {
            Log.e(TAG, "Info fallback error", e)
            sendJson(out, 500, JSONObject().put("error", e.message ?: "Info error"))
        }
    }

    private fun handleDownload(out: OutputStream, body: String) {
        try {
            val reqJson = JSONObject(if (body.isEmpty()) "{}" else body)
            val url = reqJson.optString("url", "").trim()
            val format = reqJson.optString("format", "best")

            if (url.isEmpty()) {
                sendJson(out, 400, JSONObject().put("error", "URL is required"))
                return
            }

            killActiveDownload()

            val downloadsDir = File("/storage/emulated/0/Download/LENLU_DLP").apply { mkdirs() }
            val outTmpl = File(downloadsDir, "%(title)s.%(ext)s").absolutePath

            sendJson(out, 200, JSONObject().put("status", "started").put("task_id", "dl_1"))
            broadcastLog("Download started for: $url", "info")

            scope.launch {
                try {
                    val request = com.yausername.youtubedl_android.YoutubeDLRequest(url).apply {
                        addOption("-f", format)
                        addOption("-o", outTmpl)
                        addOption("--newline")
                        addOption("--no-colors")
                        addOption("--no-check-certificates")
                        addOption("--geo-bypass")
                        addOption("--user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36")
                    }

                    com.yausername.youtubedl_android.YoutubeDL.getInstance().execute(request) { progress: Float, _ ->
                        val progressJson = JSONObject().apply {
                            put("status", "downloading")
                            put("percent", progress.toDouble())
                            put("task_id", "dl_1")
                        }
                        lastProgressState = progressJson
                        broadcastProgress(progressJson)
                    }

                    val finishState = JSONObject().apply {
                        put("status", "finished")
                        put("percent", 100)
                        put("task_id", "dl_1")
                    }
                    lastProgressState = finishState
                    broadcastProgress(finishState)
                    broadcastLog("Download completed successfully!", "success")
                } catch (e: Exception) {
                    Log.w(TAG, "YoutubeDL native download exception, attempting process fallback: ${e.message}")
                    handleDownloadProcessFallback(url, format, downloadsDir)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Download start error", e)
            sendJson(out, 500, JSONObject().put("error", e.message ?: "Download start error"))
        }
    }

    private fun handleDownloadProcessFallback(url: String, format: String, downloadsDir: File) {
        try {
            val binDir = File(context.filesDir, "bin")
            val nodeFile = File(binDir, "node")

            val cmdList = buildYtdlpCommand().toMutableList()
            val outTmpl = File(downloadsDir, "%(title)s.%(ext)s").absolutePath

            cmdList.addAll(listOf(
                "-f", format,
                "-o", outTmpl,
                "--newline",
                "--no-colors"
            ))

            if (nodeFile.exists() && nodeFile.length() > 0) {
                cmdList.add("--js-runtimes")
                cmdList.add("node:${nodeFile.absolutePath}")
            }

            val ffmpegFile = File(binDir, "ffmpeg")
            if (ffmpegFile.exists()) {
                cmdList.add("--ffmpeg-location")
                cmdList.add(binDir.absolutePath)
            }

            cmdList.add(url)

            Log.i(TAG, "Starting fallback download process: ${cmdList.joinToString(" ")}")
            val pb = ProcessBuilder(cmdList)
            pb.directory(downloadsDir)
            configureProcessEnvironment(pb)

            val process = pb.start()
            activeYtdlpProcess = process

            val reader = BufferedReader(InputStreamReader(process.inputStream))
            var line: String?
            val percentRegex = Regex("""\[download\]\s+(\d+(?:\.\d+)?)%""")

            while (reader.readLine().also { line = it } != null) {
                val l = line ?: ""
                Log.d(TAG, "[yt-dlp] $l")
                broadcastLog(l, "info")

                val match = percentRegex.find(l)
                if (match != null) {
                    val pct = match.groupValues[1].toDoubleOrNull() ?: 0.0
                    val progressJson = JSONObject().apply {
                        put("status", "downloading")
                        put("percent", pct)
                        put("task_id", "dl_1")
                    }
                    lastProgressState = progressJson
                    broadcastProgress(progressJson)
                }
            }

            val exitCode = process.waitFor()
            if (activeYtdlpProcess == process) {
                activeYtdlpProcess = null
            }

            if (exitCode == 0) {
                val finishState = JSONObject().apply {
                    put("status", "finished")
                    put("percent", 100)
                    put("task_id", "dl_1")
                }
                lastProgressState = finishState
                broadcastProgress(finishState)
                broadcastLog("Download completed successfully!", "success")
            } else {
                val failState = JSONObject().apply {
                    put("status", "failed")
                    put("percent", 0)
                    put("task_id", "dl_1")
                }
                lastProgressState = failState
                broadcastProgress(failState)
                broadcastLog("Download failed with exit code $exitCode", "error")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Fallback download process error", e)
            val failState = JSONObject().apply {
                put("status", "failed")
                put("percent", 0)
                put("task_id", "dl_1")
            }
            lastProgressState = failState
            broadcastProgress(failState)
            broadcastLog("Download exception: ${e.message}", "error")
        }
    }

    private fun handleSseStream(out: OutputStream, socket: Socket) {
        try {
            val responseHeader = "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: text/event-stream\r\n" +
                    "Cache-Control: no-cache\r\n" +
                    "Connection: keep-alive\r\n" +
                    "Access-Control-Allow-Origin: *\r\n\r\n"

            out.write(responseHeader.toByteArray(Charsets.UTF_8))
            out.flush()

            sseStreams.add(out)

            val initData = "event: connected\ndata: {\"status\":\"connected\"}\n\n"
            out.write(initData.toByteArray(Charsets.UTF_8))
            out.flush()

        } catch (e: Exception) {
            Log.w(TAG, "SSE connect error", e)
            try { socket.close() } catch (_: Exception) {}
        }
    }

    private fun handleCancel(out: OutputStream) {
        killActiveDownload()
        broadcastLog("Download process cancelled by user", "warning")
        sendJson(out, 200, JSONObject().put("status", "cancelled"))
    }

    private fun getActiveDownloadsDir(): File {
        var downloadsDirStr = "/storage/emulated/0/Download/LENLU_DLP"
        val settingsFile = File(context.filesDir, "app/gui/settings.json")
        val altSettingsFile = File(context.filesDir, "settings.json")
        val targetSettings = if (settingsFile.exists()) settingsFile else altSettingsFile
        if (targetSettings.exists()) {
            try {
                val json = JSONObject(targetSettings.readText())
                if (json.has("downloads_dir") && json.getString("downloads_dir").isNotBlank()) {
                    downloadsDirStr = json.getString("downloads_dir")
                }
            } catch (_: Exception) {}
        }
        val dir = File(downloadsDirStr)
        dir.mkdirs()
        return dir
    }

    private fun handleLibrary(out: OutputStream) {
        val downloadsDir = getActiveDownloadsDir()
        val filesArr = JSONArray()
        if (downloadsDir.exists() && downloadsDir.isDirectory) {
            downloadsDir.listFiles()?.forEach { f ->
                if (f.isFile && !f.name.endsWith(".part") && !f.name.endsWith(".tmp")) {
                    filesArr.put(JSONObject().apply {
                        put("name", f.name)
                        put("path", f.absolutePath)
                        put("size", f.length())
                        put("modified", f.lastModified() / 1000.0)
                        put("kind", getMimeType(f.name))
                        put("play_url", "/api/play/${f.name}")
                    })
                }
            }
        }
        sendJson(out, 200, JSONObject().put("folder", downloadsDir.absolutePath).put("files", filesArr))
    }

    private fun handleLibraryClearAll(out: OutputStream) {
        val downloadsDir = getActiveDownloadsDir()
        var count = 0
        if (downloadsDir.exists() && downloadsDir.isDirectory) {
            downloadsDir.listFiles()?.forEach { f ->
                if (f.isFile && f.delete()) count++
            }
        }
        sendJson(out, 200, JSONObject().put("status", "ok").put("deleted", count))
    }

    private fun handleLibraryDelete(out: OutputStream, rawName: String) {
        try {
            val fileName = File(URLDecoder.decode(rawName, "UTF-8")).name
            val downloadsDir = getActiveDownloadsDir()
            val file = File(downloadsDir, fileName)
            var deleted = false
            if (file.exists() && file.isFile) {
                deleted = file.delete()
            }
            // Delete associated thumbnail file
            val stem = fileName.substringBeforeLast(".")
            val thumbExts = listOf(".jpg", ".jpeg", ".png", ".webp")
            for (ext in thumbExts) {
                val thumbFile = File(downloadsDir, "${stem}_thumb$ext")
                if (thumbFile.exists()) {
                    thumbFile.delete()
                }
            }
            sendJson(out, if (deleted) 200 else 404, JSONObject().put("status", if (deleted) "deleted" else "not_found").put("name", fileName))
        } catch (e: Exception) {
            sendJson(out, 500, JSONObject().put("error", e.message ?: "Delete error"))
        }
    }

    private fun handlePlayFile(out: OutputStream, rawName: String) {
        try {
            val fileName = File(URLDecoder.decode(rawName, "UTF-8")).name
            val downloadsDir = getActiveDownloadsDir()
            val file = File(downloadsDir, fileName)
            if (!file.exists()) {
                sendJson(out, 404, JSONObject().put("error", "File not found"))
                return
            }

            val headers = "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: ${getMimeType(fileName)}\r\n" +
                    "Content-Length: ${file.length()}\r\n" +
                    "Accept-Ranges: bytes\r\n" +
                    "Access-Control-Allow-Origin: *\r\n\r\n"
            out.write(headers.toByteArray(Charsets.UTF_8))

            FileInputStream(file).use { input ->
                input.copyTo(out)
            }
            out.flush()
        } catch (e: Exception) {
            Log.e(TAG, "Play file error", e)
        }
    }

    private fun handleSelectFolder(out: OutputStream) {
        MainActivity.activeInstance?.openFolderPicker()
        val downloadsDir = getActiveDownloadsDir()
        sendJson(out, 200, JSONObject().put("folder", downloadsDir.absolutePath).put("path", downloadsDir.absolutePath))
    }

    private fun killActiveDownload() {
        try {
            activeYtdlpProcess?.destroy()
            activeYtdlpProcess = null
        } catch (e: Exception) {
            Log.w(TAG, "Error killing process", e)
        }
    }

    private fun broadcastLog(message: String, level: String) {
        val event = JSONObject().apply {
            put("type", "log")
            put("level", level)
            put("message", message)
        }
        logHistory.add(event)
        val data = "event: log\ndata: $event\n\n"
        sendToSseStreams(data)
    }

    private fun broadcastProgress(progressJson: JSONObject) {
        val data = "event: progress\ndata: $progressJson\n\n"
        sendToSseStreams(data)
    }

    private fun sendToSseStreams(data: String) {
        val bytes = data.toByteArray(Charsets.UTF_8)
        val iterator = sseStreams.iterator()
        while (iterator.hasNext()) {
            val stream = iterator.next()
            try {
                stream.write(bytes)
                stream.flush()
            } catch (e: Exception) {
                sseStreams.remove(stream)
            }
        }
    }

    private fun serveAssetFile(out: OutputStream, requestedPath: String, mimeType: String) {
        var bytes: ByteArray? = null
        val cleanPath = requestedPath.removePrefix("/")
        val candidates = arrayOf(
            cleanPath,
            "public/$cleanPath",
            "app/gui/$cleanPath",
            if (cleanPath.startsWith("assets/")) "public/$cleanPath" else "public/assets/${cleanPath.removePrefix("assets/")}",
            "public/assets/aistudio/${cleanPath.substringAfterLast("/")}"
        )

        for (candidate in candidates) {
            try {
                val data = context.assets.open(candidate).use { it.readBytes() }
                if (data.isNotEmpty()) {
                    bytes = data
                    Log.d(TAG, "Found asset at: $candidate")
                    break
                }
            } catch (_: Exception) {}
        }

        val assetBytes = bytes
        if (assetBytes != null && assetBytes.isNotEmpty()) {
            val header = "HTTP/1.1 200 OK\r\n" +
                    "Content-Type: $mimeType\r\n" +
                    "Content-Length: ${assetBytes.size}\r\n" +
                    "Access-Control-Allow-Origin: *\r\n\r\n"
            out.write(header.toByteArray(Charsets.UTF_8))
            out.write(assetBytes)
            out.flush()
        } else {
            Log.w(TAG, "Asset not found for path: $requestedPath")
            sendJson(out, 404, JSONObject().put("error", "Asset not found"))
        }
    }

    private fun sendJson(out: OutputStream, status: Int, json: JSONObject) {
        try {
            val bytes = json.toString().toByteArray(Charsets.UTF_8)
            val header = "HTTP/1.1 $status OK\r\n" +
                    "Content-Type: application/json; charset=utf-8\r\n" +
                    "Content-Length: ${bytes.size}\r\n" +
                    "Access-Control-Allow-Origin: *\r\n\r\n"
            out.write(header.toByteArray(Charsets.UTF_8))
            out.write(bytes)
            out.flush()
        } catch (e: Exception) {
            Log.e(TAG, "Send JSON error", e)
        }
    }

    private fun getMimeType(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".html") -> "text/html; charset=utf-8"
            lower.endsWith(".css") -> "text/css"
            lower.endsWith(".js") -> "application/javascript"
            lower.endsWith(".json") -> "application/json"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".ico") -> "image/x-icon"
            lower.endsWith(".mp4") -> "video/mp4"
            lower.endsWith(".mkv") -> "video/x-matroska"
            lower.endsWith(".mp3") -> "audio/mpeg"
            else -> "application/octet-stream"
        }
    }
}
