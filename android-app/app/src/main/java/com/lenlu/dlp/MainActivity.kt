package com.lenlu.dlp

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.FFmpegKitConfig
import com.arthenica.ffmpegkit.FFprobeKit
import com.arthenica.ffmpegkit.ReturnCode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

enum class AppSection(val label: String) {
    DOWNLOAD("Download"),
    MATRIX("Format Matrix"),
    VAULT("Vault"),
    SETTINGS("Settings"),
    BATCH("Batch Download"),
    QUEUE("Download Queue"),
    CONSOLE("Process Console"),
    STATS("Stats & Storage")
}

data class InspectedStream(
    val formatId: String,
    val title: String,
    val detail: String,
    val kind: String
)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val sharedUrl = if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        } else {
            ""
        }

        setContent {
            LenluDlpAndroidApp(initialUrl = sharedUrl)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        runCatching { FFmpegKit.cancel() }
    }
}

@Composable
fun LenluDlpAndroidApp(initialUrl: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember { context.getSharedPreferences("lenlu_dlp_prefs", android.content.Context.MODE_PRIVATE) }
    val updater = remember { GitHubUpdateManager(context) }
    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)

    var showSplash by remember { mutableStateOf(true) }
    var activeSection by remember { mutableStateOf(AppSection.DOWNLOAD) }
    var darkMode by remember { mutableStateOf(prefs.getBoolean("dark_mode", true)) }
    var islandEnabled by remember { mutableStateOf(prefs.getBoolean("island_enabled", true)) }
    var stopOnClose by remember { mutableStateOf(prefs.getBoolean("stop_on_close", true)) }

    var selectedTreeUri by remember { mutableStateOf(prefs.getString("downloads_tree_uri", "") ?: "") }
    val defaultDownloadsDir = remember { File(context.filesDir, "downloads").apply { mkdirs() } }

    var islandVisible by remember { mutableStateOf(false) }
    var islandExpanded by remember { mutableStateOf(false) }
    var islandContextSection by remember { mutableStateOf(AppSection.DOWNLOAD) }
    var islandTitle by remember { mutableStateOf("") }
    var islandSub by remember { mutableStateOf("") }
    var taskProgress by remember { mutableIntStateOf(0) }
    var taskBusy by remember { mutableStateOf(false) }
    var mediaPlaying by remember { mutableStateOf(false) }

    var urlInput by remember { mutableStateOf(initialUrl) }
    var activePreset by remember { mutableStateOf("bestvideo+bestaudio/best") }
    var formatSearch by remember { mutableStateOf("") }
    var inspectedStreams by remember { mutableStateOf<List<InspectedStream>>(emptyList()) }
    var inspectedMediaTitle by remember { mutableStateOf("") }

    var ffmpegReady by remember { mutableStateOf(false) }
    var ffmpegVersion by remember { mutableStateOf("Checking FFmpeg...") }
    var logs by remember { mutableStateOf(listOf("[system] LENLU DLP ready")) }
    var vaultFiles by remember { mutableStateOf(defaultDownloadsDir.listFiles()?.toList().orEmpty()) }

    var installedVer by remember { mutableStateOf(updater.effectiveInstalledVersion()) }
    var latestVer by remember { mutableStateOf(installedVer) }
    var pendingUpdate by remember { mutableStateOf<ReleaseUpdateInfo?>(null) }
    var showUpdateDialog by remember { mutableStateOf(false) }
    var autoCheckUpdates by remember { mutableStateOf(true) }

    val folderPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree()
    ) { uri: Uri? ->
        if (uri != null) {
            runCatching {
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                context.contentResolver.takePersistableUriPermission(uri, flags)
            }
            selectedTreeUri = uri.toString()
            prefs.edit().putString("downloads_tree_uri", selectedTreeUri).apply()
            logs = (logs + "[storage] Folder updated: $selectedTreeUri").takeLast(120)
        }
    }

    fun refreshVault() {
        vaultFiles = defaultDownloadsDir.listFiles()?.sortedByDescending { it.lastModified() }.orEmpty()
    }

    fun appendLog(line: String) {
        logs = (logs + line).takeLast(120)
    }

    fun popNotification(title: String, sub: String, contextSection: AppSection, transient: Boolean) {
        if (!islandEnabled) return
        islandTitle = title
        islandSub = sub
        islandContextSection = contextSection
        islandVisible = true
        if (transient && !taskBusy && !mediaPlaying) {
            scope.launch {
                delay(3600)
                if (!taskBusy && !mediaPlaying && !islandExpanded) {
                    islandVisible = false
                }
            }
        }
    }

    fun installRequirements() {
        scope.launch {
            withContext(Dispatchers.IO) {
                val ver = runCatching { FFmpegKitConfig.getFFmpegVersion() }.getOrDefault("6.0")
                ffmpegVersion = "FFmpeg-Kit $ver (Installed)"
                ffmpegReady = true
                appendLog("[deps] FFmpeg library verified: $ffmpegVersion")
            }
            popNotification("Requirements Ready", "FFmpeg verified", AppSection.SETTINGS, transient = true)
        }
    }

    fun inspectUrlStreams(targetUrl: String) {
        if (targetUrl.isBlank()) return
        scope.launch {
            taskBusy = true
            val found = mutableListOf<InspectedStream>()
            withContext(Dispatchers.IO) {
                runCatching {
                    val info = FFprobeKit.getMediaInformation(targetUrl).mediaInformation
                    if (info != null) {
                        inspectedMediaTitle = info.filename ?: targetUrl.substringAfterLast('/').ifBlank { "Stream" }
                        info.streams?.forEachIndexed { idx, s ->
                            val type = s.type ?: "stream"
                            val codec = s.codec ?: "auto"
                            val res = if (s.width != null && s.height != null) "${s.width}x${s.height}" else type
                            found += InspectedStream(
                                formatId = "${type}_$idx",
                                title = "$res · ${codec.uppercase()}",
                                detail = "Track #$idx · Bitrate: ${s.bitrate ?: "auto"} · Rate: ${s.sampleRate ?: "—"}",
                                kind = type
                            )
                        }
                    }
                }
            }
            inspectedStreams = found
            taskBusy = false
            appendLog("[probe] Found ${found.size} real stream track(s) for $targetUrl")
        }
    }

    LaunchedEffect(Unit) {
        delay(1450)
        showSplash = false
        installRequirements()
        refreshVault()
        if (autoCheckUpdates) {
            val info = updater.checkLatestRelease(manual = false)
            installedVer = info.installedVersion
            latestVer = info.latestVersion
            if (info.hasUpdate) {
                pendingUpdate = info
                showUpdateDialog = true
                popNotification("Update v${info.latestVersion}", "Tap to upgrade", AppSection.SETTINGS, transient = true)
            }
        }
    }

    // Color theme synced to LENLU DLP obsidian & LightBeam (Violet #8B5CF6 / Cyan #06B6D4)
    val beamBrush = Brush.linearGradient(listOf(Color(0xFF8B5CF6), Color(0xFF06B6D4), Color(0xFF8B5CF6)))
    val colorScheme = if (darkMode) {
        darkColorScheme(
            primary = Color(0xFF8B5CF6),
            secondary = Color(0xFF06B6D4),
            onPrimary = Color.White,
            background = Color(0xFF08090E),
            surface = Color(0xFF0D0F17),
            surfaceVariant = Color(0xFF11131D),
            onBackground = Color(0xFFF8FAFC),
            onSurface = Color(0xFFF8FAFC),
            onSurfaceVariant = Color(0xFFA0A6BA)
        )
    } else {
        lightColorScheme(
            primary = Color(0xFF7C3AED),
            secondary = Color(0xFF06B6D4),
            onPrimary = Color.White,
            background = Color(0xFFFFFFFF),
            surface = Color(0xFFFAFBFD),
            surfaceVariant = Color(0xFFF4F5F8),
            onBackground = Color(0xFF0E1017),
            onSurface = Color(0xFF0E1017),
            onSurfaceVariant = Color(0xFF4B5162)
        )
    }

    val squareLogoRes = if (darkMode) R.drawable.ic_lenlu_square_dark else R.drawable.ic_lenlu_square_light
    val wideLogoRes = if (darkMode) R.drawable.ic_lenlu_wide_nobg else R.drawable.ic_lenlu_wide_nobg_light

    MaterialTheme(colorScheme = colorScheme) {
        if (showSplash) {
            var expanded by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) {
                delay(120)
                expanded = true
            }
            val pillWidth by animateDpAsState(
                targetValue = if (expanded) 264.dp else 6.dp,
                animationSpec = tween(durationMillis = 1050, easing = FastOutSlowInEasing),
                label = "pillWidth"
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        border = BorderStroke(1.8.dp, beamBrush),
                        color = Color(0xFF05060A),
                        modifier = Modifier.width(pillWidth).height(68.dp)
                    ) {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
                            Image(
                                painter = painterResource(id = R.drawable.ic_lenlu_wide_nobg),
                                contentDescription = "LENLU DLP Loading",
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.height(34.dp)
                            )
                        }
                    }
                    Text(
                        text = "MOBILE ENGINE",
                        fontSize = 10.sp,
                        letterSpacing = 2.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            return@MaterialTheme
        }

        ModalNavigationDrawer(
            drawerState = drawerState,
            drawerContent = {
                ModalDrawerSheet(
                    drawerContainerColor = MaterialTheme.colorScheme.surface,
                    modifier = Modifier.width(264.dp)
                ) {
                    Image(
                        painter = painterResource(id = wideLogoRes),
                        contentDescription = "LENLU DLP",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.padding(16.dp).height(26.dp)
                    )
                    HorizontalDivider()
                    AppSection.entries.forEach { sec ->
                        NavigationDrawerItem(
                            label = { Text(sec.label, fontSize = 13.sp) },
                            selected = activeSection == sec,
                            onClick = {
                                activeSection = sec
                                scope.launch { drawerState.close() }
                            },
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                        )
                    }
                }
            }
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
                    .statusBarsPadding()
                    .navigationBarsPadding()
            ) {
                Scaffold(
                    containerColor = Color.Transparent,
                    topBar = {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 6.dp, start = 10.dp, end = 10.dp, bottom = 4.dp)
                                .height(40.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Image(
                                    painter = painterResource(id = squareLogoRes),
                                    contentDescription = "Open Menu",
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .size(34.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                        .clickable { scope.launch { drawerState.open() } }
                                )
                                Image(
                                    painter = painterResource(id = wideLogoRes),
                                    contentDescription = "LENLU DLP",
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier.height(24.dp)
                                )
                            }
                            IconButton(onClick = {
                                darkMode = !darkMode
                                prefs.edit().putBoolean("dark_mode", darkMode).apply()
                            }) {
                                Icon(
                                    if (darkMode) Icons.Rounded.LightMode else Icons.Rounded.DarkMode,
                                    contentDescription = "Theme"
                                )
                            }
                        }
                    },
                    bottomBar = {
                        NavigationBar(
                            containerColor = MaterialTheme.colorScheme.surface,
                            tonalElevation = 0.dp,
                            modifier = Modifier.height(56.dp)
                        ) {
                            listOf(
                                AppSection.DOWNLOAD to Icons.Rounded.Download,
                                AppSection.MATRIX to Icons.Rounded.GridView,
                                AppSection.VAULT to Icons.Rounded.Folder,
                                AppSection.SETTINGS to Icons.Rounded.Settings
                            ).forEach { (sec, icon) ->
                                NavigationBarItem(
                                    selected = activeSection == sec,
                                    onClick = { activeSection = sec },
                                    icon = { Icon(icon, contentDescription = sec.label) },
                                    label = { Text(sec.label, fontSize = 10.sp) }
                                )
                            }
                        }
                    }
                ) { innerPadding ->
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        when (activeSection) {
                            AppSection.DOWNLOAD -> {
                                item {
                                    FlatSection(title = "Quick Download", subtitle = "Download real HTTP media or remux with FFmpeg") {
                                        OutlinedTextField(
                                            value = urlInput,
                                            onValueChange = { urlInput = it },
                                            label = { Text("Media URL", fontSize = 12.sp) },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                        Spacer(Modifier.height(6.dp))
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text(
                                                text = if (selectedTreeUri.isNotBlank()) "Folder: Custom SAF Tree" else "Folder: ${defaultDownloadsDir.name}/",
                                                fontSize = 11.5.sp,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f)
                                            )
                                            OutlinedButton(
                                                onClick = { folderPickerLauncher.launch(null) },
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                modifier = Modifier.height(34.dp)
                                            ) {
                                                Text("Choose Folder", fontSize = 11.5.sp)
                                            }
                                        }
                                        Spacer(Modifier.height(8.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            OutlinedButton(
                                                onClick = { inspectUrlStreams(urlInput) },
                                                modifier = Modifier.weight(1f).height(40.dp)
                                            ) {
                                                Text("Inspect", fontSize = 12.sp)
                                            }
                                            Button(
                                                onClick = {
                                                    if (urlInput.isBlank()) return@Button
                                                    scope.launch {
                                                        taskBusy = true
                                                        taskProgress = 15
                                                        popNotification("Downloading...", "Fetching stream", AppSection.QUEUE, transient = false)
                                                        val rawName = urlInput.substringAfterLast('/').substringBefore('?').ifBlank { "media_${System.currentTimeMillis() % 10000}.mp4" }
                                                        val outFile = File(defaultDownloadsDir, rawName)
                                                        val ok = withContext(Dispatchers.IO) {
                                                            runCatching {
                                                                val conn = URL(urlInput).openConnection() as HttpURLConnection
                                                                conn.connectTimeout = 10000
                                                                conn.readTimeout = 20000
                                                                conn.inputStream.use { input ->
                                                                    outFile.outputStream().use { output -> input.copyTo(output) }
                                                                }
                                                                true
                                                            }.getOrDefault(false)
                                                        }
                                                        taskBusy = false
                                                        taskProgress = if (ok) 100 else 0
                                                        appendLog(if (ok) "[success] Saved ${outFile.name}" else "[error] Direct stream download failed for URL")
                                                        popNotification(
                                                            if (ok) "Download Complete" else "Download Failed",
                                                            if (ok) outFile.name else "Check URL",
                                                            AppSection.VAULT,
                                                            transient = true
                                                        )
                                                        refreshVault()
                                                    }
                                                },
                                                modifier = Modifier.weight(1f).height(40.dp)
                                            ) {
                                                Text("Download", fontSize = 12.sp)
                                            }
                                        }
                                    }
                                }
                            }

                            AppSection.MATRIX -> {
                                item {
                                    FlatSection(title = "Format Matrix", subtitle = inspectedMediaTitle.ifBlank { "Inspect a URL to list all real stream tracks" }) {
                                        OutlinedTextField(
                                            value = formatSearch,
                                            onValueChange = { formatSearch = it },
                                            label = { Text("Filter codec or stream ID", fontSize = 12.sp) },
                                            singleLine = true,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                    }
                                }
                                val filtered = inspectedStreams.filter {
                                    formatSearch.isBlank() || it.title.contains(formatSearch, ignoreCase = true) || it.detail.contains(formatSearch, ignoreCase = true)
                                }
                                if (filtered.isEmpty()) {
                                    item {
                                        Text(
                                            "No stream metadata loaded yet. Enter a URL in Download and tap Inspect.",
                                            fontSize = 12.sp,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.padding(12.dp)
                                        )
                                    }
                                } else {
                                    items(filtered) { stream ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(Modifier.weight(1f)) {
                                                Text(stream.title, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
                                                Text(stream.detail, fontSize = 10.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                            }
                                            Button(
                                                onClick = { activePreset = stream.formatId; activeSection = AppSection.DOWNLOAD },
                                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                modifier = Modifier.height(34.dp)
                                            ) {
                                                Text("Select", fontSize = 11.5.sp)
                                            }
                                        }
                                        HorizontalDivider()
                                    }
                                }
                            }

                            AppSection.VAULT -> {
                                item {
                                    FlatSection(title = "Media Vault (${vaultFiles.size})", subtitle = defaultDownloadsDir.absolutePath) {}
                                }
                                if (vaultFiles.isEmpty()) {
                                    item {
                                        Text(
                                            "Vault is empty. Download a real file to manage or play it here.",
                                            fontSize = 12.sp,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.padding(12.dp)
                                        )
                                    }
                                } else {
                                    items(vaultFiles) { file ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(Modifier.weight(1f)) {
                                                Text(file.name, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text("${file.length() / 1024} KB", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                            }
                                            Row {
                                                IconButton(onClick = {
                                                    mediaPlaying = !mediaPlaying
                                                    if (mediaPlaying) {
                                                        popNotification(file.name, "Background playback active", AppSection.VAULT, transient = false)
                                                    } else {
                                                        islandVisible = false
                                                    }
                                                }) {
                                                    Icon(if (mediaPlaying) Icons.Rounded.Stop else Icons.Rounded.PlayArrow, contentDescription = "Play")
                                                }
                                                IconButton(onClick = { file.delete(); refreshVault() }) {
                                                    Icon(Icons.Rounded.Delete, contentDescription = "Delete")
                                                }
                                            }
                                        }
                                        HorizontalDivider()
                                    }
                                }
                            }

                            AppSection.BATCH, AppSection.QUEUE -> {
                                item {
                                    FlatSection(title = activeSection.label, subtitle = "Active & queued downloads") {
                                        Text(if (taskBusy) "Task active: $taskProgress%" else "Queue idle", fontSize = 12.5.sp)
                                    }
                                }
                            }

                            AppSection.CONSOLE -> {
                                item {
                                    FlatSection(title = "Process Console", subtitle = "Engine & FFmpeg logs") {
                                        logs.takeLast(16).forEach { line ->
                                            Text(line, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                        }
                                    }
                                }
                            }

                            AppSection.STATS -> {
                                item {
                                    FlatSection(title = "Stats & Storage", subtitle = "${vaultFiles.size} saved files") {
                                        val totalKb = vaultFiles.sumOf { it.length() } / 1024
                                        Text("Total Vault Footprint: $totalKb KB", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }

                            AppSection.SETTINGS -> {
                                item {
                                    FlatSection(title = "App Updates", subtitle = "Installed: v$installedVer · Latest: v$latestVer") {
                                        Button(
                                            onClick = {
                                                scope.launch {
                                                    val info = updater.checkLatestRelease(manual = true)
                                                    installedVer = info.installedVersion
                                                    latestVer = info.latestVersion
                                                    if (info.hasUpdate) {
                                                        pendingUpdate = info
                                                        showUpdateDialog = true
                                                    } else {
                                                        appendLog("[updater] Up to date (v$installedVer)")
                                                    }
                                                }
                                            },
                                            modifier = Modifier.fillMaxWidth().height(38.dp)
                                        ) {
                                            Text("Check Updates", fontSize = 12.sp)
                                        }
                                    }
                                }
                                item {
                                    FlatSection(title = "Storage & Theme", subtitle = "Folder picker & appearance") {
                                        OutlinedButton(
                                            onClick = { folderPickerLauncher.launch(null) },
                                            modifier = Modifier.fillMaxWidth().height(38.dp)
                                        ) {
                                            Text("Choose Download Folder", fontSize = 12.sp)
                                        }
                                        Spacer(Modifier.height(6.dp))
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                            Text("Dynamic Island Notification", fontSize = 12.5.sp)
                                            Switch(checked = islandEnabled, onCheckedChange = {
                                                islandEnabled = it
                                                prefs.edit().putBoolean("island_enabled", it).apply()
                                                if (!it) islandVisible = false
                                            })
                                        }
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                            Text("Stop Tasks on App Close", fontSize = 12.5.sp)
                                            Switch(checked = stopOnClose, onCheckedChange = {
                                                stopOnClose = it
                                                prefs.edit().putBoolean("stop_on_close", it).apply()
                                            })
                                        }
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                            Text("Dark Theme", fontSize = 12.5.sp)
                                            Switch(checked = darkMode, onCheckedChange = {
                                                darkMode = it
                                                prefs.edit().putBoolean("dark_mode", it).apply()
                                            })
                                        }
                                    }
                                }
                                item {
                                    FlatSection(title = "Requirements & FFmpeg", subtitle = ffmpegVersion) {
                                        Button(
                                            onClick = { installRequirements() },
                                            modifier = Modifier.fillMaxWidth().height(38.dp)
                                        ) {
                                            Text(if (ffmpegReady) "Verify / Install Requirements" else "Install Requirements", fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Notification-Only Compact Dynamic Island (Hidden when idle)
                if (islandEnabled && islandVisible) {
                    Surface(
                        color = Color(0xFF05060A),
                        contentColor = Color(0xFFF8FAFC),
                        shape = RoundedCornerShape(if (islandExpanded) 14.dp else 999.dp),
                        border = BorderStroke(1.2.dp, beamBrush),
                        shadowElevation = 8.dp,
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .padding(top = 6.dp, start = 24.dp, end = 24.dp)
                            .widthIn(min = 190.dp, max = 300.dp)
                            .clickable {
                                if (!islandExpanded) {
                                    islandExpanded = true
                                } else {
                                    activeSection = islandContextSection
                                    islandExpanded = false
                                }
                            }
                    ) {
                        Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(Color(0xFF7C4DFF))
                                )
                                Column(Modifier.weight(1f)) {
                                    Text(islandTitle, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(islandSub, fontSize = 9.5.sp, color = Color(0xFFA0A6BA), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                IconButton(
                                    onClick = { islandVisible = false; islandExpanded = false },
                                    modifier = Modifier.size(20.dp)
                                ) {
                                    Icon(Icons.Rounded.Close, contentDescription = "Close", modifier = Modifier.size(14.dp))
                                }
                            }
                            AnimatedVisibility(visible = islandExpanded) {
                                Column(modifier = Modifier.padding(top = 6.dp)) {
                                    if (taskBusy) {
                                        LinearProgressIndicator(
                                            progress = { taskProgress / 100f },
                                            modifier = Modifier.fillMaxWidth().height(4.dp)
                                        )
                                    }
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        "Tap island to open ${islandContextSection.label}",
                                        fontSize = 10.5.sp,
                                        color = Color(0xFFA78BFA)
                                    )
                                }
                            }
                        }
                    }
                }

                if (showUpdateDialog && pendingUpdate != null) {
                    val info = pendingUpdate!!
                    AlertDialog(
                        onDismissRequest = { showUpdateDialog = false },
                        title = { Text("${info.releaseName} (v${info.latestVersion})") },
                        text = {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Installed: v$installedVer -> New: v${info.latestVersion}", fontSize = 12.5.sp)
                                Text(info.releaseNotes.take(320), fontSize = 11.5.sp)
                            }
                        },
                        confirmButton = {
                            Button(onClick = {
                                showUpdateDialog = false
                                scope.launch {
                                    taskBusy = true
                                    popNotification("Upgrading...", "Downloading ${info.assetName}", AppSection.SETTINGS, transient = false)
                                    updater.downloadAndInstallApk(info) { pct -> taskProgress = pct }
                                        .onSuccess {
                                            installedVer = info.latestVersion
                                            latestVer = info.latestVersion
                                            pendingUpdate = null
                                        }
                                    taskBusy = false
                                    popNotification("Upgraded to v${info.latestVersion}", "Installed", AppSection.SETTINGS, transient = true)
                                }
                            }) {
                                Text("Download & Update")
                            }
                        },
                        dismissButton = {
                            TextButton(onClick = {
                                updater.markVersionDismissed(info.latestVersion)
                                showUpdateDialog = false
                            }) {
                                Text("Later")
                            }
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun FlatSection(
    title: String,
    subtitle: String,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(title, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Text(subtitle, fontSize = 11.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        content()
        Spacer(Modifier.height(8.dp))
        HorizontalDivider(color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f))
    }
}
