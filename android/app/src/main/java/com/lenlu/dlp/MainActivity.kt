package com.lenlu.dlp

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var splashView: FrameLayout
    private lateinit var splashText: TextView
    private lateinit var progressBar: ProgressBar

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    private val folderPickerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val uri: Uri? = result.data?.data
            if (uri != null) {
                try {
                    val takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    contentResolver.takePersistableUriPermission(uri, takeFlags)
                } catch (e: Exception) {
                    Log.w(TAG, "Persistable permission warning: ${e.message}")
                }

                val realPath = getRealPathFromSafUri(uri)
                File(realPath).mkdirs()

                // Save to settings.json
                saveDownloadsDirSetting(realPath)

                Toast.makeText(this, "Selected folder: $realPath", Toast.LENGTH_SHORT).show()

                // Update UI input in webview
                val jsUpdate = """
                    (function() {
                        var dirInput = document.getElementById('settings-dir') || document.getElementById('downloads_dir') || document.querySelector('input[name="downloads_dir"]');
                        if (dirInput) {
                            dirInput.value = '$realPath';
                            dirInput.dispatchEvent(new Event('input', { bubbles: true }));
                            dirInput.dispatchEvent(new Event('change', { bubbles: true }));
                        }
                        var btnSave = document.getElementById('btn-save-settings');
                        if (btnSave) {
                            btnSave.click();
                        } else if (typeof saveSettings === 'function') {
                            saveSettings();
                        }
                    })();
                """.trimIndent()
                webView.evaluateJavascript(jsUpdate, null)
            }
        }
    }

    private val filePickerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            val results = WebChromeClient.FileChooserParams.parseResult(result.resultCode, data)
            fileChooserCallback?.onReceiveValue(results)
        } else {
            fileChooserCallback?.onReceiveValue(null)
        }
        fileChooserCallback = null
    }

    companion object {
        private const val TAG = "MainActivity"
        private const val SERVER_URL = "http://127.0.0.1:3000/app"
        private const val HEALTH_URL = "http://127.0.0.1:3000/api/version"
        private const val PERMISSION_REQUEST_CODE = 200

        var activeInstance: MainActivity? = null
            private set
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        activeInstance = this
        setupUI()
        checkAndRequestPermissions()

        lifecycleScope.launch(Dispatchers.Main) {
            initAppEnvironment()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (isFinishing) {
            ServerService.stopServer(this)
        }
        if (activeInstance == this) activeInstance = null
    }

    private fun setupUI() {
        val rootLayout = FrameLayout(this).apply {
            setBackgroundColor(android.graphics.Color.parseColor("#0b0c12"))
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            visibility = View.GONE
        }

        splashView = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(android.graphics.Color.parseColor("#0b0c12"))
        }

        val centerLayout = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                gravity = android.view.Gravity.CENTER
            }
        }

        progressBar = ProgressBar(this).apply {
            isIndeterminate = true
        }

        splashText = TextView(this).apply {
            text = "Initializing LENLU DLP Local Server..."
            setTextColor(android.graphics.Color.parseColor("#f8fafc"))
            textSize = 15f
            setPadding(0, 32, 0, 0)
        }

        centerLayout.addView(progressBar)
        centerLayout.addView(splashText)
        splashView.addView(centerLayout)

        rootLayout.addView(webView)
        rootLayout.addView(splashView)
        setContentView(rootLayout)

        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        configureWebView()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(webView.settings, true)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK)) {
            @Suppress("DEPRECATION")
            WebSettingsCompat.setForceDark(webView.settings, WebSettingsCompat.FORCE_DARK_ON)
        }

        webView.addJavascriptInterface(WebAppInterface(this), "AndroidNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith("http://127.0.0.1:3000") || url.startsWith("http://localhost:3000")) {
                    return false
                }
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) {
                    Log.w(TAG, "Failed opening external URL", e)
                }
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                splashView.visibility = View.GONE
                webView.visibility = View.VISIBLE

                // Inject clipboard paste bridge and dark dropdown styles into webview
                val jsInject = """
                    (function() {
                        if (typeof AndroidNative !== 'undefined' && AndroidNative.getClipboardText) {
                            if (navigator.clipboard) {
                                navigator.clipboard.readText = function() {
                                    return Promise.resolve(AndroidNative.getClipboardText());
                                };
                            }
                        }
                        var style = document.createElement('style');
                        style.innerHTML = 'select, option { background-color: #141624 !important; color: #f8fafc !important; color-scheme: dark !important; }';
                        document.head.appendChild(style);
                    })();
                """.trimIndent()
                webView.evaluateJavascript(jsInject, null)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback

                val intent = fileChooserParams?.createIntent()
                if (intent == null) {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = null
                    return false
                }
                try {
                    filePickerLauncher.launch(intent)
                } catch (e: Exception) {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = null
                    return false
                }
                return true
            }
        }
    }

    private suspend fun initAppEnvironment() {
        withContext(Dispatchers.IO) {
            try {
                com.yausername.youtubedl_android.YoutubeDL.getInstance().init(applicationContext)
                com.yausername.ffmpeg.FFmpeg.getInstance().init(applicationContext)
            } catch (e: Exception) {
                Log.w(TAG, "YoutubeDL init warning: ${e.message}")
            }
            BinaryInstaller.setupEnvironment(applicationContext) { progressMsg ->
                lifecycleScope.launch(Dispatchers.Main) {
                    splashText.text = progressMsg
                }
            }
        }

        splashText.text = "Starting Local Server..."
        ServerService.startServer(this)

        splashText.text = "Connecting to server..."
        var serverReady = false
        var attempts = 0
        while (!serverReady && attempts < 100) {
            delay(200)
            serverReady = checkServerHealth()
            attempts++
        }

        if (serverReady) {
            splashText.text = "Server ready!"
        } else {
            Log.w(TAG, "Server port 3000 health check timed out after 20s, proceeding to load webview...")
        }

        webView.loadUrl(SERVER_URL)

        lifecycleScope.launch(Dispatchers.IO) {
            delay(2000)
            UpdateManager.checkAndPromptUpdate(this@MainActivity, silent = true)
        }
    }

    private suspend fun checkServerHealth(): Boolean = withContext(Dispatchers.IO) {
        try {
            val url = URL(HEALTH_URL)
            val conn = url.openConnection() as HttpURLConnection
            conn.connectTimeout = 500
            conn.readTimeout = 500
            conn.responseCode == 200
        } catch (e: Exception) {
            false
        }
    }

    fun openFolderPicker() {
        runOnUiThread {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            }
            try {
                folderPickerLauncher.launch(intent)
            } catch (e: Exception) {
                Toast.makeText(this, "Folder picker not available", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun getRealPathFromSafUri(uri: Uri): String {
        val path = uri.path ?: return "/storage/emulated/0/Download/LENLU_DLP"
        if (path.contains("primary:")) {
            val relativePath = path.substringAfter("primary:").removePrefix("/")
            return "/storage/emulated/0/$relativePath"
        }
        if (path.contains("document/")) {
            val relativePath = path.substringAfter("document/").removePrefix("/")
            if (relativePath.startsWith("primary:")) {
                return "/storage/emulated/0/${relativePath.removePrefix("primary:")}"
            }
            return "/storage/emulated/0/$relativePath"
        }
        return "/storage/emulated/0/Download/LENLU_DLP"
    }

    private fun saveDownloadsDirSetting(realPath: String) {
        try {
            val settingsFiles = listOf(
                File(filesDir, "settings.json"),
                File(filesDir, "app/gui/settings.json")
            )
            for (settingsFile in settingsFiles) {
                settingsFile.parentFile?.mkdirs()
                val json = if (settingsFile.exists()) {
                    JSONObject(settingsFile.readText())
                } else {
                    JSONObject()
                }
                json.put("downloads_dir", realPath)
                if (!json.has("default_options")) {
                    json.put("default_options", JSONObject().apply {
                        put("outtmpl", "$realPath/%(title)s.%(ext)s")
                    })
                } else {
                    json.getJSONObject("default_options").put("outtmpl", "$realPath/%(title)s.%(ext)s")
                }
                settingsFile.writeText(json.toString(2))
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error saving downloads_dir setting", e)
        }
    }

    private fun checkAndRequestPermissions() {
        val permissions = mutableListOf<String>()

        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                permissions.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        if (permissions.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, permissions.toTypedArray(), PERMISSION_REQUEST_CODE)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (!Environment.isExternalStorageManager()) {
                try {
                    val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                } catch (e: Exception) {
                    val intent = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                    startActivity(intent)
                }
            }
        }
    }
}
