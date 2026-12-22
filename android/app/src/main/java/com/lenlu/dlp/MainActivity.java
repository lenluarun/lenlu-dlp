package com.lenlu.dlp;

import android.app.*;
import android.content.ClipboardManager;
import android.os.Build;
import android.content.pm.PackageManager;
import android.Manifest;
import java.util.Map;
import java.io.FileInputStream;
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
    private AlertDialog leaveDialog;
    private boolean handlingBack;

    @Override public void onBackPressed() {
        if (handlingBack || isFinishing() || isDestroyed()) return;
        if (web == null) { confirmMinimize(); return; }
        handlingBack = true;
        web.evaluateJavascript("typeof window.handleBack === 'function' && window.handleBack()", result -> {
            handlingBack = false;
            if ("false".equals(result) && web != null && !isFinishing() && !isDestroyed())
                confirmMinimize();
        });
    }

    private void confirmMinimize() {
        if (leaveDialog != null && leaveDialog.isShowing()) return;
        leaveDialog = new AlertDialog.Builder(this)
            .setMessage("Move LENLU DLP to the background?")
            .setNegativeButton("Stay", null)
            .setPositiveButton("Minimize", (dialog, which) -> moveTaskToBack(true))
            .show();
    }
    private ValueCallback<Uri[]> chooser;
    private int permissionId;
    private int folderId;
    private final java.util.concurrent.atomic.AtomicInteger notificationId=new java.util.concurrent.atomic.AtomicInteger(40);

    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==705){
            try{
                if(result==RESULT_OK&&data!=null&&data.getData()!=null)ExportTree.set(this,data.getData());
                send("receive("+folderId+",null,"+JSONObject.quote(ExportTree.title(this))+")");
            }catch(Exception unavailable){send("receive("+folderId+",'Folder permission unavailable. Choose another folder.')");}
            return;
        }
        if(request==703 && chooser!=null){
            chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));
            chooser=null;
        }
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(request,permissions,grants);
        if(request==704)send("receive("+permissionId+",null,"+(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED)+")");
    }
    private File checkedFile(String name)throws Exception{
        if(!name.equals(new File(name).getName()) || name.contains("/") || name.contains("\\"))throw new Exception("Invalid file name.");
        File original=new File(engine.directory,name);
        if(java.nio.file.Files.isSymbolicLink(original.toPath()))throw new Exception("Invalid file.");
        var f=original.getCanonicalFile();
        if(!engine.directory.getCanonicalFile().equals(f.getParentFile()) || !f.isFile() ||
           name.startsWith(".") || name.endsWith(".txt") || name.endsWith(".part"))throw new Exception("File unavailable.");
        return f;
    }
    private WebResourceResponse playback(WebResourceRequest req){
        try {
            var file=checkedFile(req.getUrl().getLastPathSegment());
            long size=file.length(),start=0;
            String range=req.getRequestHeaders().get("Range");
            if(range!=null&&range.matches("bytes=[0-9]+-[0-9]*")) start=Long.parseLong(range.substring(6,range.indexOf('-')));
            if(start>=size)throw new Exception("Range unavailable.");
            String type=URLConnection.guessContentTypeFromName(file.getName());
            var stream=new FileInputStream(file);
            stream.getChannel().position(start);
            var headers=new java.util.HashMap<String,String>();
            headers.put("Content-Length",Long.toString(size-start));
            headers.put("Accept-Ranges","bytes");
            if(range!=null)headers.put("Content-Range","bytes "+start+"-"+(size-1)+"/"+size);
            return new WebResourceResponse(type==null?"application/octet-stream":type,null,range==null?200:206,
                range==null?"OK":"Partial Content",headers,stream);
        }catch(Exception e){return new WebResourceResponse("text/plain","utf-8",null);}
    }


    // Insets arrive in physical pixels. Keep the entire safe area and a small
    // proportional gutter, recalculated every time the display changes.
    static int headerGap(int top, float density) {
        return Math.round(Math.min(top/3f,16f*density));
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBackPressed);
        }
        engine = new MediaEngine(this);
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        var safe = new android.widget.FrameLayout(this);
        safe.setBackgroundColor(0xff0c0d15);
        web = new WebView(this);
        safe.addView(web,new android.widget.FrameLayout.LayoutParams(-1,-1));
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(safe, (view, insets) -> {
            var edges = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars()
                | androidx.core.view.WindowInsetsCompat.Type.displayCutout()
                | androidx.core.view.WindowInsetsCompat.Type.ime());
            int top = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.statusBars()
                | androidx.core.view.WindowInsetsCompat.Type.displayCutout()).top;
            int gap = headerGap(top, view.getResources().getDisplayMetrics().density);
            view.setPadding(edges.left,edges.top + gap,edges.right,edges.bottom);
            return androidx.core.view.WindowInsetsCompat.CONSUMED;
        });
        setContentView(safe);
        androidx.core.view.ViewCompat.requestApplyInsets(safe);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params){
                if(chooser!=null)chooser.onReceiveValue(null);
                chooser=callback;
                try {startActivityForResult(params.createIntent(),703);return true;}
                catch(Exception e){chooser=null;return false;}
            }
        });
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "Lenlu");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView dead, RenderProcessGoneDetail detail) {
                // A renderer killed under memory pressure cannot be reused. Wait for
                // a tap before recreating the activity to avoid a crash/reload loop.
                if (dead != web) return true;
                web = null;
                chooser = null;
                handlingBack = false;
                safe.removeView(dead);
                dead.destroy();
                if (!isFinishing() && !isDestroyed()) {
                    var retry = new android.widget.Button(MainActivity.this);
                    retry.setText("Display interrupted. Reopen LENLU DLP");
                    retry.setOnClickListener(v -> { v.setEnabled(false); recreate(); });
                    safe.addView(retry, new android.widget.FrameLayout.LayoutParams(-2, -2, android.view.Gravity.CENTER));
                }
                return true;
            }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame() && uri.buildUpon().fragment(null).build().toString().equals(HOME+"terminal.html")) return false;
                if (request.isForMainFrame() && "https".equals(uri.getScheme()) && request.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
                }
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (!url.startsWith(HOME)) return null;
                String file = req.getUrl().getEncodedPath().substring(1);
                if(file.startsWith("api/play/"))return playback(req);
                if(!file.contains("..") && file.matches("index[.]html|terminal[.]html|app[.]js|style[.]css|logo[.]png|groups[.]svg|terminal/[a-zA-Z0-9_./-]+")) {
                    try {
                        String mime = file.endsWith(".js") ? "application/javascript" :
                            file.endsWith(".svg") ? "image/svg+xml" : URLConnection.guessContentTypeFromName(file);
                        if (file.endsWith(".woff2")) mime = "font/woff2";
                        if (file.endsWith(".html")) mime = "text/html";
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
        runOnUiThread(() -> { if (web != null && !isDestroyed() && !isFinishing()) web.evaluateJavascript(expression, null); });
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
                if(action.equals("permission") && Build.VERSION.SDK_INT>=33 &&
                   checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) {
                    permissionId=id;
                    runOnUiThread(()->requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},704));
                    return;
                }
                if(action.equals("folder")){
                    folderId=id;
                    runOnUiThread(()->{
                        try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                            .addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION),705);}
                        catch(Exception e){ MainActivity.this.send("receive("+id+",'Folder picker unavailable.')"); }
                    });
                    return;
                }
                boolean working = action.equals("download") || action.equals("info") || action.equals("init");
                (working ? media : (action.equals("latest") || action.equals("update") || action.equals("stage")) ? updates : auth).execute(() -> {
                    try {
                        Object value = run(action, data);
                        MainActivity.this.send("receive(" + id + ",null," + new JSONArray().put(value).toString() + "[0]" + ")");
                    } catch (LinkageError unavailable) {
                        MainActivity.this.send("receive(" + id + ",'A required Android component is unavailable. Check for an app update.')");
                    } catch (Exception e) {
                        String reason = e.getMessage() == null ? "Operation cancelled." : e.getMessage();
                        MainActivity.this.send("receive(" + id + "," + JSONObject.quote(reason.substring(0, Math.min(350, reason.length()))) + ")");
                    }
                });
            } catch (Exception ignored) { /* Ignore malformed messages with no request ID. */ }
        }

        private void updateProgress(String version, int percent) {
            MainActivity.this.send("updateProgress("+JSONObject.quote(version)+","+percent+")");
        }

        private Object run(String action, JSONObject data) throws Exception {
            var prefs = getSharedPreferences("license", MODE_PRIVATE);
            switch (action) {
                case "read": return Vault.read(prefs);
                case "store":
                    Vault.save(prefs,data.getString("state"));
                    return true;
                case "post": return post(data);
                case "installedVersion": return getPackageManager().getPackageInfo(getPackageName(),0).versionName;
                case "latest": return Updates.latest();
                case "stage":
                    if (getSystemService(android.net.ConnectivityManager.class).isActiveNetworkMetered()) return false;
                    Updates.packageFile(MainActivity.this,data,this::updateProgress);
                    return true;
                case "update": Updates.install(MainActivity.this,data,this::updateProgress); return true;
                case "init": engine.initialize(); return true;
                case "permission":return getSystemService(NotificationManager.class).areNotificationsEnabled();
                case "notify":
                    NotificationManager mgr=getSystemService(NotificationManager.class);
                    mgr.createNotificationChannel(new NotificationChannel("events","LENLU DLP",NotificationManager.IMPORTANCE_DEFAULT));
                    var tap=PendingIntent.getActivity(MainActivity.this,0,new Intent(MainActivity.this,MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_IMMUTABLE);
                    mgr.notify(notificationId.incrementAndGet(),new Notification.Builder(MainActivity.this,"events")
                        .setSmallIcon(R.drawable.ic_notification).setLargeIcon(android.graphics.BitmapFactory.decodeResource(getResources(),R.drawable.ic_logo)).setContentTitle("LENLU DLP")
                        .setContentText(data.getString("message")).setContentIntent(tap).setAutoCancel(true).build());
                    return true;
                case "cookies":
                    String text=data.getString("text");
                    File cookies=new File(getNoBackupFilesDir(),"cookies.txt");
                    if (text.isEmpty())java.nio.file.Files.deleteIfExists(cookies.toPath());
                    else {
                        if (text.length()>1048576 || !(text.startsWith("# Netscape HTTP Cookie File") || text.startsWith("# HTTP Cookie File")))
                            throw new Exception("Invalid cookies.txt.");
                        java.nio.file.Files.write(cookies.toPath(),text.getBytes(StandardCharsets.UTF_8));
                    }
                    return true;
                case "paste":
                    var clip=getSystemService(ClipboardManager.class).getPrimaryClip();
                    if(clip==null||clip.getItemCount()==0)return "";
                    return clip.getItemAt(0).coerceToText(MainActivity.this).toString();
                case "instagram": case "reinstall": case "contact":
                    String link=action.equals("instagram")?"https://www.instagram.com/lenlugroups/":action.equals("contact")?"mailto:lenlugroups@gmail.com":"https://ogd.lenlu.me/dlp";
                    startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(link)));
                    return true;
                case "remove":
                    if(!checkedFile(data.getString("name")).delete())throw new Exception("Could not remove file.");
                    return true;
                case "exportLog":
                    startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_TEXT,data.getString("text")),"Export terminal log"));
                    return true;
                case "info": return engine.info(data.getString("url"),data.optJSONObject("settings")==null?new JSONObject():data.getJSONObject("settings"));
                case "folderState": return ExportTree.title(MainActivity.this);
                case "clearFolder": ExportTree.set(MainActivity.this,null);return true;
                case "download": return TransferService.execute(MainActivity.this,engine,()->{
                    String saved=engine.download(data.getString("url"), data.getString("format"),data,
                    p -> { TransferService.report(p); MainActivity.this.send("progress(" + JSONObject.quote(p) + ")"); });
                    try{ExportTree.copy(MainActivity.this,checkedFile(saved));}
                    catch(Exception e){MainActivity.this.send("window.exportWarning()");}
                    return saved;
                });
                case "cancel": engine.cancel(); return true;
                case "library":
                    JSONArray files = new JSONArray();
                    File[] list = engine.directory.listFiles();
                    if (list != null) for (File f : list) {
                        if (f.isFile() && !f.getName().startsWith(".") && !f.getName().endsWith(".txt") && !f.getName().matches(".*\\.(part|ytdl|tmp)$"))
                            files.put(new JSONObject().put("name", f.getName()).put("size", f.length()).put("modified",f.lastModified()/1000));
                    }
                    return files;
                case "play":
                    var item=checkedFile(data.getString("name"));
                    startActivity(new Intent(MainActivity.this, PlayerActivity.class).putExtra("name",item.getName()));
                    return true;
                case "share":
                    File file = checkedFile(data.getString("name"));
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
        if (leaveDialog != null) leaveDialog.dismiss();
        if (web != null) {
            web.removeJavascriptInterface("Lenlu");
            if (web.getParent() instanceof android.view.ViewGroup parent) parent.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
