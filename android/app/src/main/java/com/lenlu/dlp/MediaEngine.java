package com.lenlu.dlp;

import android.content.Context;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.util.Collections;
import java.util.UUID;
import java.util.function.Consumer;
import kotlin.Unit;

final class MediaEngine {
    private final Context context;
    final File directory;
    private volatile String job;
    private boolean ready;

    MediaEngine(Context context) {
        this.context = context.getApplicationContext();
        directory = new File(context.getFilesDir(), "Downloads");
    }

    // Run on the serial media worker. Nothing is executed from writable assets.
    void initialize() throws Exception {
        if (ready) return;
        YoutubeDL.getInstance().init(context);
        FFmpeg.getInstance().init(context);
        // Overwrite any stale 2024 extractor left by older APKs on upgrade.
        File target = new File(context.getNoBackupFilesDir(), "youtubedl-android/yt-dlp/yt-dlp");
        try (var in = context.getResources().openRawResource(R.raw.ytdlp)) {
            java.nio.file.Files.copy(in, target.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
        if (!directory.isDirectory() && !directory.mkdirs()) throw new Exception("Cannot create Downloads.");
        ready = true;
    }

    private YoutubeDLRequest request(String url) {
        if (url.length() > 8192 || !url.matches("^(https?://|ytsearch1:).+")) {
            throw new IllegalArgumentException("Enter a media URL or search phrase.");
        }
        return new YoutubeDLRequest(url).addOption("--ignore-config").addOption("--no-playlist")
                .addOption("--socket-timeout", "15").addOption("--retries", "2")
                .addOption("--extractor-retries", "1").addCommands(Collections.singletonList("--"));
    }

    private String execute(YoutubeDLRequest request, Consumer<Float> progress) throws Exception {
        initialize();
        String id = UUID.randomUUID().toString();
        job = id;
        try {
            return YoutubeDL.getInstance().execute(request, id, false, (percent, eta, line) -> {
                if (progress != null && percent >= 0) progress.accept(percent);
                return Unit.INSTANCE;
            }).getOut().trim();
        } finally {
            job = null;
        }
    }

    void cancel() {
        String id = job;
        if (id != null) YoutubeDL.getInstance().destroyProcessById(id);
    }

    JSONObject info(String url) throws Exception {
        var raw = new JSONObject(execute(request(url).addOption("--dump-single-json"), null));
        if (raw.has("entries")) raw = raw.getJSONArray("entries").getJSONObject(0);
        JSONArray formats = raw.optJSONArray("formats");
        if (formats == null) formats = new JSONArray().put(raw);
        JSONArray result = new JSONArray();
        for (int i = 0; i < formats.length(); i++) {
            JSONObject f = formats.optJSONObject(i);
            if (f == null || !f.has("url") || f.optBoolean("has_drm")) continue;
            result.put(new JSONObject(f, new String[]{"format_id","ext","height","abr","vcodec","acodec","filesize","filesize_approx"}));
        }
        return new JSONObject(raw, new String[]{"title","uploader","duration","thumbnail","webpage_url"}).put("formats", result);
    }

    String download(String url, String format, Consumer<Float> progress) throws Exception {
        if (!format.matches("[A-Za-z0-9_.-]{1,128}")) throw new Exception("Invalid format.");
        var request = request(url).addOption("--newline").addOption("--progress")
            .addOption("--no-overwrites").addOption("--no-colors")
            .addOption("-P", directory.getAbsolutePath())
            .addOption("-o", "%(title).110B [%(id).32B] [%(format_id).24B].%(ext)s")
            .addOption("--print", "after_move:LENLU_FILE:%(filepath)s");
        if (format.equals("mp3")) request.addOption("-f","bestaudio/best").addOption("-x").addOption("--audio-format","mp3");
        else request.addOption("-f", format.equals("best") ? "bv*+ba/b" : format);
        String output = execute(request, progress);
        int marker = output.lastIndexOf("LENLU_FILE:");
        if (marker < 0) throw new Exception("No output file was reported.");
        File file = new File(output.substring(marker + 11).trim()).getCanonicalFile();
        if (!directory.getCanonicalFile().equals(file.getParentFile()) || !file.isFile() || file.length() == 0)
            throw new Exception("Could not verify the downloaded file.");
        return file.getName();
    }
}
