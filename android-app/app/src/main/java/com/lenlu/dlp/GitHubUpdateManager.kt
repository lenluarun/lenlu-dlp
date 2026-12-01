package com.lenlu.dlp

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

data class ReleaseUpdateInfo(
    val installedVersion: String,
    val latestVersion: String,
    val releaseName: String,
    val releaseNotes: String,
    val apkDownloadUrl: String,
    val assetName: String,
    val hasUpdate: Boolean
)

class GitHubUpdateManager(private val context: Context) {
    private val client = OkHttpClient()
    private val prefs = context.getSharedPreferences("lenlu_updater_prefs", Context.MODE_PRIVATE)

    fun effectiveInstalledVersion(): String {
        val saved = prefs.getString("downloaded_version", null).orEmpty()
        return if (saved.isNotBlank() && isNewerVersion(saved, BuildConfig.VERSION_NAME)) {
            saved
        } else {
            BuildConfig.VERSION_NAME
        }
    }

    fun markVersionDismissed(version: String) {
        prefs.edit().putString("dismissed_version", version.removePrefix("v")).apply()
    }

    fun markVersionDownloaded(version: String) {
        prefs.edit()
            .putString("downloaded_version", version.removePrefix("v"))
            .remove("dismissed_version")
            .apply()
    }

    suspend fun checkLatestRelease(
        repo: String = BuildConfig.GITHUB_REPO,
        manual: Boolean = false
    ): ReleaseUpdateInfo = withContext(Dispatchers.IO) {
        val currentVer = effectiveInstalledVersion()
        val dismissedVer = prefs.getString("dismissed_version", "").orEmpty()

        val request = Request.Builder()
            .url("https://api.github.com/repos/$repo/releases/latest")
            .header("User-Agent", "LENLU-DLP-Android/$currentVer")
            .build()

        runCatching {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    return@runCatching ReleaseUpdateInfo(
                        installedVersion = currentVer,
                        latestVersion = currentVer,
                        releaseName = "Release v$currentVer",
                        releaseNotes = "Up to date.",
                        apkDownloadUrl = "",
                        assetName = "",
                        hasUpdate = false
                    )
                }
                val body = response.body?.string() ?: error("Empty response")
                val json = JSONObject(body)
                val tag = json.optString("tag_name", currentVer).removePrefix("v")
                val assets = json.optJSONArray("assets")
                var apkUrl = ""
                var apkName = "LENLU_DLP_Android_v$tag.apk"
                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val asset = assets.getJSONObject(i)
                        val name = asset.optString("name", "")
                        if (name.endsWith(".apk", ignoreCase = true)) {
                            apkUrl = asset.optString("browser_download_url", "")
                            apkName = name
                            break
                        }
                    }
                }
                val isNewer = isNewerVersion(tag, currentVer) && apkUrl.isNotBlank()
                val effectiveLatest = if (isNewer) tag else currentVer
                val alreadyDismissed = !manual && dismissedVer.isNotBlank() && !isNewerVersion(effectiveLatest, dismissedVer)

                ReleaseUpdateInfo(
                    installedVersion = currentVer,
                    latestVersion = effectiveLatest,
                    releaseName = json.optString("name", "Release v$effectiveLatest"),
                    releaseNotes = json.optString("body", "Latest Android build from GitHub Releases."),
                    apkDownloadUrl = apkUrl,
                    assetName = apkName,
                    hasUpdate = isNewer && !alreadyDismissed
                )
            }
        }.getOrElse {
            ReleaseUpdateInfo(
                installedVersion = currentVer,
                latestVersion = currentVer,
                releaseName = "Release v$currentVer",
                releaseNotes = "You are on the latest version.",
                apkDownloadUrl = "",
                assetName = "",
                hasUpdate = false
            )
        }
    }

    suspend fun downloadAndInstallApk(
        info: ReleaseUpdateInfo,
        onProgress: (Int) -> Unit
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            val targetApk = File(updatesDir, info.assetName)

            val request = Request.Builder()
                .url(info.apkDownloadUrl)
                .header("User-Agent", "LENLU-DLP-Android/${BuildConfig.VERSION_NAME}")
                .build()

            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) error("HTTP ${response.code} downloading APK")
                val body = response.body ?: error("Empty APK response")
                val total = body.contentLength()
                var downloaded = 0L
                body.byteStream().use { input ->
                    FileOutputStream(targetApk).use { output ->
                        val buf = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                            downloaded += read
                            if (total > 0) {
                                onProgress(((downloaded * 100) / total).toInt().coerceIn(0, 100))
                            }
                        }
                    }
                }
            }
            markVersionDownloaded(info.latestVersion)
            withContext(Dispatchers.Main) {
                triggerApkInstaller(targetApk)
            }
            targetApk
        }
    }

    private fun triggerApkInstaller(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(permIntent)
            return
        }

        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(installIntent)
    }

    private fun isNewerVersion(remote: String, current: String): Boolean {
        val rParts = remote.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val cParts = current.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val max = maxOf(rParts.size, cParts.size)
        for (i in 0 until max) {
            val r = rParts.getOrElse(i) { 0 }
            val c = cParts.getOrElse(i) { 0 }
            if (r != c) return r > c
        }
        return false
    }
}
