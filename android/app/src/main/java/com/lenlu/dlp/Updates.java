package com.lenlu.dlp;

import android.app.Activity;
import android.content.Intent;
import androidx.core.content.FileProvider;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import javax.net.ssl.HttpsURLConnection;

final class Updates {
    private static final String ENDPOINT = "https://ogd.lenlu.me/api/dlp/updates/android";

    private static HttpsURLConnection get(String suffix) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(ENDPOINT+suffix).openConnection();
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(false);
        if (connection.getResponseCode() != 200) {
            connection.disconnect();
            throw new IOException("Update unavailable.");
        }
        return connection;
    }

    static String latest() throws Exception {
        var connection = get("");
        try (var in = new BufferedReader(new InputStreamReader(connection.getInputStream(),"UTF-8"))) {
            return in.readLine();
        } finally { connection.disconnect(); }
    }

    static void install(Activity host, JSONObject release) throws Exception {
        String version = release.getString("version");
        long expected = release.getLong("size");
        if (!version.matches("[0-9]+[.][0-9]+[.][0-9]+") || expected<=0 || expected>Integer.MAX_VALUE)
            throw new IOException("Invalid update.");
        File dir = new File(host.getCacheDir(),"update");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Storage unavailable.");
        File file = new File(dir,"Lenlu-DLP.apk");
        var connection = get("/"+version);
        MessageDigest checksum = MessageDigest.getInstance("SHA-256");
        try (var in = connection.getInputStream(); var out = new FileOutputStream(file)) {
            byte[] bytes = new byte[65536];
            long size = 0;
            for (int n; (n=in.read(bytes))!=-1;) {
                size+=n;
                if (size>expected) throw new IOException("Oversized update.");
                checksum.update(bytes,0,n);
                out.write(bytes,0,n);
            }
            StringBuilder hex = new StringBuilder();
            for (byte b:checksum.digest()) hex.append(String.format("%02x", b & 255));
            if (size!=expected || !hex.toString().equals(release.getString("sha256"))) throw new IOException("Update checksum failed.");
        } finally { connection.disconnect(); }
        var pkg = host.getPackageManager().getPackageArchiveInfo(file.getPath(),0);
        if (pkg==null || !host.getPackageName().equals(pkg.packageName) || !version.equals(pkg.versionName))
            throw new IOException("Invalid update package.");
        var uri = FileProvider.getUriForFile(host,host.getPackageName()+".files",file);
        host.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
