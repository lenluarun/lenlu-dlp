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

    private String execute(YoutubeDLRequest request, Consumer<String> progress) throws Exception {
        initialize();
        String id = UUID.randomUUID().toString();
        job = id;
        try {
            return YoutubeDL.getInstance().execute(request, id, false, (percent, eta, line) -> {
                if (progress != null && line != null && line.contains("LENLU|")) progress.accept(line);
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

    private YoutubeDLRequest configure(YoutubeDLRequest request, JSONObject options) throws Exception {
        var proxy=options.optString("proxy","");
        if (!proxy.isEmpty() && !proxy.equals("null")) request.addOption("--proxy",proxy);
        var name=options.optString("cookiefile","");
        if (!name.isEmpty() && !name.equals("null")) {
            File cookieFile=new File(context.getNoBackupFilesDir(),"cookies.txt");
            if (!name.equals("cookies.txt") || !cookieFile.isFile())
                throw new Exception("Import cookies.txt in Settings.");
            request.addOption("--cookies",cookieFile.getPath());
        }
        return request;
    }

    JSONObject info(String url) throws Exception { return info(url,new JSONObject()); }
    JSONObject info(String url, JSONObject settings) throws Exception {
        var raw = new JSONObject(execute(configure(request(url),settings).addOption("--dump-single-json"), null));
        if (raw.has("entries")) raw = raw.getJSONArray("entries").getJSONObject(0);
        JSONArray formats = raw.optJSONArray("formats");
        if (formats == null) formats = new JSONArray().put(raw);
        JSONArray result = new JSONArray();
        for (int i = 0; i < formats.length(); i++) {
            JSONObject f = formats.optJSONObject(i);
            if (f == null || !f.has("url") || f.optBoolean("has_drm")) continue;
            result.put(new JSONObject(f, new String[]{"format_id","ext","height","abr","vcodec","acodec","filesize","filesize_approx","width","height","resolution","format","fps","format_note","asr","audio_channels","container","dynamic_range","vbr","tbr","protocol","quality"}));
        }
        return new JSONObject(raw, new String[]{"title","uploader","duration","thumbnail","webpage_url"}).put("formats", result);
    }

    String download(String url, String format, Consumer<String> progress) throws Exception {
        return download(url,format,new JSONObject(),progress);
    }

    String download(String url,String format,JSONObject data,Consumer<String> progress) throws Exception {
        if (!format.matches("[a-zA-Z0-9_+./*\\[\\]=<>!?^~:$,-]{1,240}") || format.startsWith("-"))
            throw new Exception("Invalid format.");
        JSONObject settings=data.optJSONObject("settings");
        if(settings==null)settings=new JSONObject();
        var request = configure(request(url),settings).addOption("--newline").addOption("--progress")
            .addOption("--progress-delta","0.25").addOption("--progress-template","download:[download] %(progress._percent_str)s of %(progress._total_bytes_str)s at %(progress._speed_str)s ETA %(progress._eta_str)s LENLU|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.elapsed)s")
            .addOption("--no-overwrites").addOption("--no-colors")
            .addOption("-P", directory.getAbsolutePath())
            .addOption("-o", "%(title).110B [%(id).32B] [%(format_id).24B].%(ext)s")
            .addOption("--print", "after_move:LENLU_FILE:%(filepath)s");
        String limit=data.optString("ratelimit","");
        if(!limit.matches("[0-9.]+[MK]?"))limit=settings.optString("ratelimit","");
        if(limit.matches("[0-9.]+[MK]?"))request.addOption("-r",limit);
        if(!format.equals("thumbnail")){
            if (data.optBoolean("writesubtitles")||data.optBoolean("embedsubtitles"))
                request.addOption("--write-subs").addOption("--write-auto-subs");
            if(data.optBoolean("embedsubtitles"))request.addOption("--embed-subs");
            if(settings.optBoolean("writethumbnail"))request.addOption("--embed-thumbnail");
            if(settings.optBoolean("embedmetadata"))request.addOption("--embed-metadata");
            if(settings.optJSONArray("sponsorblock_remove")!=null)request.addOption("--sponsorblock-remove","sponsor");
        }
        if(format.matches("mp3|m4a|opus|flac|aac") || (format.equals("wav") && data.optBoolean("extract_audio")))
            request.addOption("-f","bestaudio/best").addOption("-x").addOption("--audio-format",format)
                .addOption("--audio-quality",format.equals("mp3")?(data.optInt("audio_quality")==320?"320K":"192K"):"0");
        else if(format.equals("mp4"))request.addOption("-f","bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b").addOption("--merge-output-format","mp4");
        else request.addOption("-f", format.equals("best")||format.equals("thumbnail") ? "bv*+ba/b" : format);
        String output = execute(request, progress);
        int marker = output.lastIndexOf("LENLU_FILE:");
        if (marker < 0) throw new Exception("No output file was reported.");
        File file = new File(output.substring(marker + 11).trim()).getCanonicalFile();
        if (!directory.getCanonicalFile().equals(file.getParentFile()) || !file.isFile() || file.length() == 0)
            throw new Exception("Could not verify the downloaded file.");
        return file.getName();
    }
}
