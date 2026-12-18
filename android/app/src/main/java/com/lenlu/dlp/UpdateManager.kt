package com.lenlu.dlp

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import android.widget.Toast
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

object UpdateManager {
    private const val TAG = "UpdateManager"
    private const val GITHUB_RELEASES_API = "https://api.github.com/repos/lenluarun/lenlu-dlp/releases/latest"
    private const val CURRENT_VERSION = "4.0.0"

    suspend fun checkAndPromptUpdate(context: Context, silent: Boolean = true) = withContext(Dispatchers.IO) {
        try {
            val client = OkHttpClient()
            val request = Request.Builder()
                .url(GITHUB_RELEASES_API)
                .header("User-Agent", "LENLU-DLP-AndroidApp")
                .build()

            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@withContext
                val bodyStr = response.body?.string() ?: return@withContext
                val json = JSONObject(bodyStr)
                val tagName = json.optString("tag_name", "").replace("^v".toRegex(), "")

                if (isNewerVersion(tagName, CURRENT_VERSION)) {
                    Log.i(TAG, "Newer version available: $tagName (Current: $CURRENT_VERSION)")

                    val assets = json.optJSONArray("assets") ?: return@withContext
                    var apkUrl: String? = null

                    for (i in 0 until assets.length()) {
                        val asset = assets.getJSONObject(i)
                        val name = asset.optString("name", "")
                        if (name.endsWith(".apk", ignoreCase = true)) {
                            apkUrl = asset.optString("browser_download_url", "")
                            break
                        }
                    }

                    if (apkUrl != null) {
                        withContext(Dispatchers.Main) {
                            Toast.makeText(context, "New LENLU DLP release v$tagName available. Downloading update...", Toast.LENGTH_LONG).show()
                        }
                        downloadAndInstallApk(context, apkUrl, tagName)
                    }
                } else if (!silent) {
                    withContext(Dispatchers.Main) {
                        Toast.makeText(context, "LENLU DLP is up to date (v$CURRENT_VERSION)", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed checking update", e)
            if (!silent) {
                withContext(Dispatchers.Main) {
                    Toast.makeText(context, "Could not check for updates", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    private fun isNewerVersion(remoteVer: String, localVer: String): Boolean {
        try {
            val rParts = remoteVer.split(".").map { it.toIntOrNull() ?: 0 }
            val lParts = localVer.split(".").map { it.toIntOrNull() ?: 0 }
            val maxLen = maxOf(rParts.size, lParts.size)
            for (i in 0 until maxLen) {
                val r = rParts.getOrElse(i) { 0 }
                val l = lParts.getOrElse(i) { 0 }
                if (r > l) return true
                if (r < l) return false
            }
        } catch (e: Exception) {
            Log.w(TAG, "Semver parse error", e)
        }
        return false
    }

    private suspend fun downloadAndInstallApk(context: Context, downloadUrl: String, version: String) = withContext(Dispatchers.IO) {
        try {
            val client = OkHttpClient()
            val request = Request.Builder().url(downloadUrl).build()

            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@withContext
                val apkFile = File(context.cacheDir, "LENLU_DLP_v$version.apk")
                response.body?.byteStream()?.use { input ->
                    FileOutputStream(apkFile).use { output ->
                        input.copyTo(output)
                    }
                }
                Log.i(TAG, "Downloaded APK to ${apkFile.absolutePath}")
                withContext(Dispatchers.Main) {
                    installApk(context, apkFile)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed downloading update APK", e)
        }
    }

    fun installApk(context: Context, apkFile: File) {
        try {
            val authority = "${context.packageName}.fileprovider"
            val apkUri: Uri = FileProvider.getUriForFile(context, authority, apkFile)

            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION
            }
            context.startActivity(intent)
        } catch (e: Exception) {
            Log.e(TAG, "Failed launching APK installer", e)
            Toast.makeText(context, "Installation failed: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }
}
