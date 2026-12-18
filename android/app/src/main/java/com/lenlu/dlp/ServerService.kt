package com.lenlu.dlp

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader

class ServerService : Service() {

    private val serviceJob = Job()
    private val serviceScope = CoroutineScope(Dispatchers.IO + serviceJob)
    private var localServer: LocalServer? = null
    private var nodeProcess: Process? = null

    companion object {
        private const val TAG = "ServerService"
        private const val CHANNEL_ID = "lenlu_dlp_server_channel"
        private const val NOTIFICATION_ID = 1001

        fun startServer(context: Context) {
            val intent = Intent(context, ServerService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stopServer(context: Context) {
            val intent = Intent(context, ServerService::class.java)
            context.stopService(intent)
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification("LENLU DLP Server Active"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        serviceScope.launch {
            runNodeProcess()
        }
        return START_STICKY
    }

    private var isShuttingDown = false

    private fun runNodeProcess() {
        var restartCount = 0
        val maxRestarts = 5

        while (!isShuttingDown && restartCount < maxRestarts) {
            try {
                val filesDir = applicationContext.filesDir
                val binDir = File(filesDir, "bin")
                val libDir = File(filesDir, "lib")
                val pyLibDir = File(filesDir, "python_lib")
                val serverJs = File(filesDir, "server.mjs")
                val nodeExe = File(binDir, "node")

                if (!serverJs.exists()) {
                    Log.w(TAG, "server.mjs not found in filesDir, using fallback LocalServer")
                    startFallbackLocalServer()
                    return
                }

                val downloadsDir = "/storage/emulated/0/Download/LENLU_DLP"
                File(downloadsDir).mkdirs()

                val nodePath = if (nodeExe.exists() && nodeExe.length() > 0) nodeExe.absolutePath else "node"

                val pb = ProcessBuilder(nodePath, serverJs.absolutePath)
                pb.directory(filesDir)

                val env = pb.environment()
                env["PORT"] = "3000"
                env["NODE_ENV"] = "production"
                env["HOME"] = filesDir.absolutePath
                env["TMPDIR"] = File(filesDir, "tmp").apply { mkdirs() }.absolutePath

                val currentPath = env["PATH"] ?: ""
                env["PATH"] = "${binDir.absolutePath}${File.pathSeparator}$currentPath"

                val currentLd = env["LD_LIBRARY_PATH"] ?: ""
                env["LD_LIBRARY_PATH"] = "${libDir.absolutePath}${File.pathSeparator}${binDir.absolutePath}${File.pathSeparator}$currentLd"
                env["PYTHONPATH"] = pyLibDir.absolutePath

                Log.i(TAG, "Starting Node server process (attempt ${restartCount + 1}): $nodePath ${serverJs.absolutePath}")
                val proc = pb.start()
                nodeProcess = proc

                val readerThread = Thread {
                    try {
                        val reader = BufferedReader(InputStreamReader(proc.inputStream))
                        var line: String?
                        while (reader.readLine().also { line = it } != null) {
                            Log.d(TAG, "[NodeServer] $line")
                        }
                    } catch (_: Exception) {}
                }
                readerThread.isDaemon = true
                readerThread.start()

                val errThread = Thread {
                    try {
                        val errReader = BufferedReader(InputStreamReader(proc.errorStream))
                        var errLine: String?
                        while (errReader.readLine().also { errLine = it } != null) {
                            Log.e(TAG, "[NodeServerErr] $errLine")
                        }
                    } catch (_: Exception) {}
                }
                errThread.isDaemon = true
                errThread.start()

                val exitCode = proc.waitFor()
                Log.w(TAG, "Node server process exited with code $exitCode")

                if (isShuttingDown) break

                restartCount++
                if (restartCount < maxRestarts) {
                    Log.i(TAG, "Node server exited, restarting in 1 second... (attempt $restartCount)")
                    Thread.sleep(1000)
                } else {
                    Log.w(TAG, "Node server process failed after $maxRestarts attempts, starting fallback LocalServer")
                    startFallbackLocalServer()
                }

            } catch (e: Exception) {
                Log.e(TAG, "Node process startup error", e)
                restartCount++
                if (restartCount >= maxRestarts) {
                    startFallbackLocalServer()
                    break
                }
                Thread.sleep(1000)
            }
        }
    }

    private fun startFallbackLocalServer() {
        if (localServer == null) {
            Log.i(TAG, "Starting native LocalServer bridge fallback on port 3000...")
            localServer = LocalServer(applicationContext, 3000)
            localServer?.start()
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "LENLU DLP Server Channel",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Notification for background LENLU DLP Media Downloader server"
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val notificationIntent = Intent(this, MainActivity::class.java)
        val pendingIntent = PendingIntent.getActivity(
            this, 0, notificationIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val logoBitmap = try {
            val assetStream = assets.open("public/assets/aistudio/Untitled_-_December_01__2026_at_19.17.50_1a2c36c3.png")
            BitmapFactory.decodeStream(assetStream)
        } catch (e: Exception) {
            null
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("LENLU DLP")
            .setContentText(text)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pendingIntent)
            .setOngoing(true)

        if (logoBitmap != null) {
            builder.setLargeIcon(logoBitmap)
        }

        return builder.build()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        Log.i(TAG, "App task removed by user, stopping ServerService and Node process")
        stopSelf()
    }

    override fun onDestroy() {
        super.onDestroy()
        isShuttingDown = true
        stopNodeProcess()
        localServer?.stop()
        localServer = null
        serviceJob.cancel()
        Log.i(TAG, "ServerService destroyed")
    }

    private fun stopNodeProcess() {
        try {
            nodeProcess?.destroyForcibly()
            nodeProcess = null
            Log.i(TAG, "Node process forcibly stopped")
        } catch (e: Exception) {
            Log.w(TAG, "Error stopping Node process", e)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
