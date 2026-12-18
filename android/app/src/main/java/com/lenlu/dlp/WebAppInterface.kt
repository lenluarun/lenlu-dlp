package com.lenlu.dlp

import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.webkit.JavascriptInterface
import android.widget.Toast
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.File

class WebAppInterface(private val activity: MainActivity) {

    @JavascriptInterface
    fun getAppVersion(): String {
        return "4.0.0"
    }

    @JavascriptInterface
    fun getClipboardText(): String {
        return try {
            val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            val clip = clipboard.primaryClip
            if (clip != null && clip.itemCount > 0) {
                clip.getItemAt(0).text?.toString() ?: ""
            } else ""
        } catch (e: Exception) {
            ""
        }
    }

    @JavascriptInterface
    fun selectDownloadFolder() {
        activity.runOnUiThread {
            activity.openFolderPicker()
        }
    }

    @JavascriptInterface
    fun openFile(filePath: String) {
        try {
            val file = File(filePath)
            if (!file.exists()) {
                Toast.makeText(activity, "File not found: $filePath", Toast.LENGTH_SHORT).show()
                return
            }

            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, getMimeType(filePath))
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(Intent.createChooser(intent, "Open Media File"))
        } catch (e: Exception) {
            Toast.makeText(activity, "Error opening file: ${e.message}", Toast.LENGTH_SHORT).show()
        }
    }

    @JavascriptInterface
    fun scanMediaFile(filePath: String) {
        try {
            MediaScannerConnection.scanFile(
                activity,
                arrayOf(filePath),
                null
            ) { path, uri ->
                android.util.Log.i("WebAppInterface", "Scanned $path -> $uri")
            }
        } catch (e: Exception) {
            android.util.Log.e("WebAppInterface", "Error scanning file: ${e.message}")
        }
    }

    @JavascriptInterface
    fun checkForUpdates() {
        CoroutineScope(Dispatchers.IO).launch {
            UpdateManager.checkAndPromptUpdate(activity, silent = false)
        }
    }

    private fun getMimeType(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".mp4") -> "video/mp4"
            lower.endsWith(".mkv") -> "video/x-matroska"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".avi") -> "video/x-msvideo"
            lower.endsWith(".mp3") -> "audio/mpeg"
            lower.endsWith(".m4a") -> "audio/mp4"
            lower.endsWith(".flac") -> "audio/flac"
            lower.endsWith(".wav") -> "audio/wav"
            else -> "*/*"
        }
    }
}
