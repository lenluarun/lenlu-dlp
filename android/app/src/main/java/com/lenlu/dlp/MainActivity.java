package com.lenlu.dlp;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import androidx.core.content.FileProvider;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

public final class MainActivity extends Activity {
    private static final String HOME = "https://appassets.androidplatform.net/";
    private final ExecutorService media = Executors.newSingleThreadExecutor();
    private final ExecutorService updates = Executors.newSingleThreadExecutor();
    private final ExecutorService auth = Executors.newSingleThreadExecutor();
    private MediaEngine engine;
    private WebView web;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        engine = new MediaEngine(this);
        web = new WebView(this);
        web.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "Lenlu");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (request.isForMainFrame() && "https".equals(uri.getScheme()) && request.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
                }
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (!url.startsWith(HOME)) return null;
                String file = url.substring(HOME.length());
                if (file.matches("index.html|app.js|style.css|logo.png|groups.svg")) {
                    try {
                        String mime = file.endsWith(".js") ? "application/javascript" :
                            file.endsWith(".svg") ? "image/svg+xml" : URLConnection.guessContentTypeFromName(file);
                        if (file.endsWith(".css")) mime = "text/css";
                        return new WebResourceResponse(mime, "UTF-8", getAssets().open(file));
                    } catch (Exception ignored) {}
                }
                return new WebResourceResponse("text/plain", "UTF-8", null);
            }
        });
        web.loadUrl(HOME + "index.html");
    }

    private void send(String expression) {
        runOnUiThread(() -> { if (!isDestroyed()) web.evaluateJavascript(expression, null); });
    }

    private String post(JSONObject data) throws Exception {
        String route = data.getString("route");
        if (!route.matches("request|verify|renew|license")) throw new Exception("Invalid operation.");
        HttpsURLConnection link = (HttpsURLConnection) new URL("https://ogd.lenlu.me/api/install/dlp/android/" + route).openConnection();
        try {
            link.setInstanceFollowRedirects(false);
            link.setConnectTimeout(12000);
            link.setReadTimeout(20000);
            link.setRequestMethod("POST");
            link.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            if (data.has("token")) link.setRequestProperty("Authorization", "Bearer " + data.getString("token"));
            link.setDoOutput(true);
            try (var stream = link.getOutputStream()) { stream.write(data.getString("body").getBytes(StandardCharsets.UTF_8)); }
            if (link.getResponseCode() != 200) throw new Exception("OGD " + link.getResponseCode());
            try (var in = new java.io.BufferedReader(new java.io.InputStreamReader(link.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder response = new StringBuilder();
                for (String line; (line = in.readLine()) != null;) {
                    if (response.length()+line.length() > 16384) throw new Exception("Invalid response.");
                    response.append(line);
                }
                return response.toString();
            }
        } finally { link.disconnect(); }
    }

    final class Bridge {
        @JavascriptInterface public void send(String message) {
            try {
                var data = new JSONObject(message);
                int id = data.getInt("id");
                String action = data.getString("action");
                boolean working = action.equals("download") || action.equals("info") || action.equals("init");
                (working ? media : (action.equals("latest") || action.equals("update")) ? updates : auth).execute(() -> {
                    try {
                        Object value = run(action, data);
                        MainActivity.this.send("receive(" + id + ",null," + new JSONArray().put(value).toString() + "[0]" + ")");
                    } catch (Exception e) {
                        String reason = e.getMessage() == null ? "Operation cancelled." : e.getMessage();
                        MainActivity.this.send("receive(" + id + "," + JSONObject.quote(reason.substring(0, Math.min(350, reason.length()))) + ")");
                    }
                });
            } catch (Exception ignored) { /* Ignore malformed messages with no request ID. */ }
        }

        private Object run(String action, JSONObject data) throws Exception {
            var prefs = getSharedPreferences("license", MODE_PRIVATE);
            switch (action) {
                case "read": return prefs.getString("state", "{}");
                case "store":
                    if (!prefs.edit().putString("state", data.getString("state")).commit()) throw new Exception("License storage failed.");
                    return true;
                case "post": return post(data);
                case "latest": return Updates.latest();
                case "stage":
                    if (getSystemService(android.net.ConnectivityManager.class).isActiveNetworkMetered()) return false;
                    Updates.packageFile(MainActivity.this,data);
                    return true;
                case "update": Updates.install(MainActivity.this,data); return true;
                case "init": engine.initialize(); return true;
                case "info": return engine.info(data.getString("url"));
                case "download": return engine.download(data.getString("url"), data.getString("format"),
                    p -> MainActivity.this.send("progress(" + p + ")"));
                case "cancel": engine.cancel(); return true;
                case "library":
                    JSONArray files = new JSONArray();
                    File[] list = engine.directory.listFiles();
                    if (list != null) for (File f : list) {
                        if (f.isFile() && !f.getName().matches(".*\\.(part|ytdl|tmp)$"))
                            files.put(new JSONObject().put("name", f.getName()).put("size", f.length()));
                    }
                    return files;
                case "share":
                    File file = new File(engine.directory, data.getString("name")).getCanonicalFile();
                    if (!engine.directory.getCanonicalFile().equals(file.getParentFile()) || !file.isFile())
                        throw new Exception("File unavailable.");
                    Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName()+".files", file);
                    Intent share = new Intent(Intent.ACTION_SEND).setType(getContentResolver().getType(uri))
                        .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(share, "Save or share"));
                    return true;
                default: throw new Exception("Unknown operation.");
            }
        }
    }

    @Override protected void onDestroy() {
        media.shutdownNow();
        auth.shutdownNow();
        updates.shutdownNow();
        new Thread(engine::cancel).start();
        web.removeJavascriptInterface("Lenlu");
        web.destroy();
        super.onDestroy();
    }
}
