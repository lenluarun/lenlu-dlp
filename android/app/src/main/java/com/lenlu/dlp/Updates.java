package com.lenlu.dlp;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Build;
import java.util.Arrays;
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

    private static boolean matches(File file, long size, String expected) throws Exception {
        if (!file.isFile() || file.length()!=size) return false;
        var checksum = MessageDigest.getInstance("SHA-256");
        try (var in = new FileInputStream(file)) {
            byte[] bytes = new byte[65536];
            for (int n; (n=in.read(bytes))!=-1;) checksum.update(bytes,0,n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b:checksum.digest()) hex.append(String.format("%02x", b & 255));
        return hex.toString().equals(expected);
    }

    interface Progress { void report(String version, int percent); }

    static synchronized File packageFile(Activity host, JSONObject release, Progress progress) throws Exception {
        String version = release.getString("version");
        long expected = release.getLong("size");
        if (!version.matches("[0-9]+[.][0-9]+[.][0-9]+") || expected<=0 || expected>Integer.MAX_VALUE)
            throw new IOException("Invalid update.");
        File dir = new File(host.getCacheDir(),"update");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Storage unavailable.");
        File file = new File(dir,"Lenlu-DLP.apk");
        String hash = release.getString("sha256");
        if (!hash.matches("[0-9a-f]{64}")) throw new IOException("Invalid digest.");
        if (!matches(file,expected,hash)) {
            var partial = new File(dir,"download.part");
            var connection = get("/"+version);
            try {
                try (var in = connection.getInputStream(); var out = new FileOutputStream(partial)) {
                    byte[] bytes = new byte[65536];
                    long size = 0;
                    int last = -1;
                    for (int n; (n=in.read(bytes))!=-1;) {
                        size+=n;
                        if (size>expected) throw new IOException("Oversized update.");
                        out.write(bytes,0,n);
                        int percent = (int)(100L * size / expected);
                        if (percent != last) {
                            progress.report(version,percent);
                            last = percent;
                        }
                    }
                }
                if (!matches(partial,expected,hash)) throw new IOException("Update checksum failed.");
                java.nio.file.Files.move(partial.toPath(),file.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            } finally {
                connection.disconnect();
                partial.delete();
            }
        }
        var manager=host.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        var installed=manager.getPackageInfo(host.getPackageName(),flags);
        var pkg = manager.getPackageArchiveInfo(file.getPath(),flags);
        if (pkg==null || !host.getPackageName().equals(pkg.packageName) || !version.equals(pkg.versionName))
            throw new IOException("Invalid update package.");
        boolean valid;
        if (Build.VERSION.SDK_INT>=28) {
            if (pkg.signingInfo==null || installed.signingInfo==null || pkg.getLongVersionCode()<=installed.getLongVersionCode()
                    || pkg.signingInfo.hasMultipleSigners() || installed.signingInfo.hasMultipleSigners())
                throw new IOException("Unsupported upgrade identity.");
            var signers=installed.signingInfo.getApkContentsSigners();
            var lineage=pkg.signingInfo.getSigningCertificateHistory();
            valid=signers!=null&&signers.length==1&&lineage!=null&&Arrays.asList(lineage).contains(signers[0]);
        } else {
            valid=pkg.versionCode>installed.versionCode&&installed.signatures!=null&&installed.signatures.length==1
                &&Arrays.equals(installed.signatures,pkg.signatures);
        }
        if (!valid) throw new IOException("Update signer does not match this installation.");
        return file;
    }

    static void install(Activity host, JSONObject release, Progress progress) throws Exception {
        File file = packageFile(host,release,progress);
        var uri = FileProvider.getUriForFile(host,host.getPackageName()+".files",file);
        host.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
