package com.lenlu.dlp

import android.content.Context
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

object BinaryInstaller {
    private const val TAG = "BinaryInstaller"
    private const val PREFS_NAME = "lenlu_installer_prefs"
    private const val KEY_INSTALLED_VERSION = "installed_app_version"
    private const val CURRENT_VERSION = "4.0.0"

    private var forceOverwrite = false

    suspend fun setupEnvironment(context: Context, onProgress: (String) -> Unit) = withContext(Dispatchers.IO) {
        val filesDir = context.filesDir
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val installedVersion = prefs.getString(KEY_INSTALLED_VERSION, "")
        forceOverwrite = installedVersion != CURRENT_VERSION

        val binDir = File(filesDir, "bin").apply { mkdirs() }
        val libDir = File(filesDir, "lib").apply { mkdirs() }
        File(filesDir, "python_lib").apply { mkdirs() }
        File(filesDir, "tmp").apply { mkdirs() }
        File("/storage/emulated/0/Download/LENLU_DLP").apply { mkdirs() }

        onProgress("Extracting server assets & runtime requirements...")
        copyAssetFolder(context, "", filesDir)

        makeExecutable(binDir)
        makeExecutable(libDir)

        // Ensure yt-dlp binary is present
        val ytdlpFile = File(binDir, "yt-dlp")
        if (forceOverwrite || !ytdlpFile.exists() || ytdlpFile.length() == 0L) {
            onProgress("Installing yt-dlp executable...")
            downloadBinary("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp", ytdlpFile)
        }

        try {
            updateYtdlpPackage(context)
        } catch (e: Exception) {
            Log.w(TAG, "Package update error: ${e.message}")
        }

        makeExecutable(binDir)
        prefs.edit().putString(KEY_INSTALLED_VERSION, CURRENT_VERSION).apply()
        onProgress("Runtime environment ready.")
    }

    fun updateYtdlpPackage(context: Context) {
        try {
            val ytdlpDir = File(context.noBackupFilesDir, "youtubedl-android/youtube-dl")
            if (!ytdlpDir.exists()) ytdlpDir.mkdirs()

            val oldYtdlpFolder = File(ytdlpDir, "yt_dlp")
            if (oldYtdlpFolder.exists()) {
                oldYtdlpFolder.deleteRecursively()
            }

            val tempZip = File(context.cacheDir, "yt-dlp-2024.08.06.zip")
            val urlStr = "https://github.com/yt-dlp/yt-dlp/releases/download/2024.08.06/yt-dlp"

            if (downloadFileWithRedirects(urlStr, tempZip)) {
                java.util.zip.ZipFile(tempZip).use { zip ->
                    val entries = zip.entries()
                    while (entries.hasMoreElements()) {
                        val entry = entries.nextElement()
                        val targetFile = File(ytdlpDir, entry.name)
                        if (entry.isDirectory) {
                            targetFile.mkdirs()
                        } else {
                            targetFile.parentFile?.mkdirs()
                            zip.getInputStream(entry).use { inStream ->
                                FileOutputStream(targetFile).use { outStream -> inStream.copyTo(outStream) }
                            }
                        }
                    }
                }
                tempZip.delete()
                Log.i(TAG, "Successfully updated yt-dlp Python 3.8-compatible package in $ytdlpDir")
            } else {
                Log.w(TAG, "Could not download yt-dlp 2024.08.06 package")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed updating yt-dlp package: ${e.message}")
        }
    }

    private fun downloadFileWithRedirects(urlStr: String, targetFile: File): Boolean {
        var currentUrl = urlStr
        var redirects = 0
        while (redirects < 10) {
            try {
                val url = URL(currentUrl)
                val conn = url.openConnection() as HttpURLConnection
                conn.instanceFollowRedirects = true
                conn.connectTimeout = 20000
                conn.readTimeout = 30000
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Android; Mobile)")
                conn.connect()

                val code = conn.responseCode
                if (code == HttpURLConnection.HTTP_MOVED_TEMP || code == HttpURLConnection.HTTP_MOVED_PERM || code == 307 || code == 308) {
                    val loc = conn.getHeaderField("Location") ?: return false
                    currentUrl = loc
                    redirects++
                } else if (code == HttpURLConnection.HTTP_OK) {
                    targetFile.parentFile?.mkdirs()
                    conn.inputStream.use { input ->
                        FileOutputStream(targetFile).use { output ->
                            input.copyTo(output)
                        }
                    }
                    return true
                } else {
                    Log.w(TAG, "Download failed with HTTP code $code for $currentUrl")
                    return false
                }
            } catch (e: Exception) {
                Log.w(TAG, "Download exception for $currentUrl: ${e.message}")
                return false
            }
        }
        return false
    }

    private fun copyAssetFolder(context: Context, assetPath: String, targetDir: File) {
        try {
            val assets = context.assets.list(assetPath) ?: return
            if (assets.isEmpty()) {
                copyAssetFile(context, assetPath, File(targetDir, assetPath))
            } else {
                val dir = File(targetDir, assetPath)
                if (!dir.exists()) dir.mkdirs()
                for (asset in assets) {
                    val subAssetPath = if (assetPath.isEmpty()) asset else "$assetPath/$asset"
                    copyAssetFolder(context, subAssetPath, targetDir)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error copying asset folder: $assetPath", e)
        }
    }

    private fun copyAssetFile(context: Context, assetPath: String, targetFile: File) {
        try {
            if (!forceOverwrite && targetFile.exists() && targetFile.length() > 0 && (assetPath.startsWith("bin/") || assetPath.startsWith("lib/"))) {
                return
            }
            targetFile.parentFile?.mkdirs()
            context.assets.open(assetPath).use { input ->
                FileOutputStream(targetFile).use { output ->
                    input.copyTo(output)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not copy asset $assetPath: ${e.message}")
        }
    }

    private fun makeExecutable(dir: File) {
        val files = dir.listFiles() ?: return
        for (f in files) {
            if (f.isFile) {
                f.setExecutable(true, false)
                f.setReadable(true, false)
                try {
                    Runtime.getRuntime().exec(arrayOf("chmod", "755", f.absolutePath)).waitFor()
                } catch (e: Exception) {
                    Log.w(TAG, "chmod failed for ${f.name}", e)
                }
            }
        }
    }

    private suspend fun downloadBinary(urlStr: String, targetFile: File): Unit = withContext(Dispatchers.IO) {
        try {
            val url = URL(urlStr)
            val conn = url.openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = true
            conn.connectTimeout = 15000
            conn.readTimeout = 30000
            conn.connect()

            if (conn.responseCode == HttpURLConnection.HTTP_OK) {
                conn.inputStream.use { input ->
                    FileOutputStream(targetFile).use { output ->
                        input.copyTo(output)
                    }
                }
                targetFile.setExecutable(true, false)
                Runtime.getRuntime().exec(arrayOf("chmod", "755", targetFile.absolutePath)).waitFor()
                Log.i(TAG, "Downloaded binary to ${targetFile.absolutePath}")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed downloading binary from $urlStr", e)
        }
        return@withContext
    }
}
