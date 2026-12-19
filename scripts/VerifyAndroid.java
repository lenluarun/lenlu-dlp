import java.io.File;
import java.io.OutputStream;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.jar.JarFile;

// Executed by JDK 17 in source-file mode. A successful jarsigner invocation
// alone can include warnings about unsigned entries.
class VerifyAndroid {
    static void check(Certificate cert) throws Exception {
        ((X509Certificate) cert).checkValidity();
        var digest = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
        if (!HexFormat.of().formatHex(digest).equalsIgnoreCase(System.getenv("ANDROID_SIGNER_SHA256")))
            throw new SecurityException();
    }

    static void keystore() throws Exception {
        var store = KeyStore.getInstance(new File(System.getenv("ANDROID_KEYSTORE")),
                System.getenv("ANDROID_STORE_PASSWORD").toCharArray());
        var alias = System.getenv("ANDROID_KEY_ALIAS");
        if (!(store.getKey(alias, System.getenv("ANDROID_KEY_PASSWORD").toCharArray()) instanceof PrivateKey))
            throw new SecurityException();
        check(store.getCertificate(alias));
    }

    static void bundle(String file) throws Exception {
        var seen = new HashSet<String>();
        try (var jar = new JarFile(file, true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                var name = entry.getName();
                if (!seen.add(name)) throw new SecurityException();
                if (entry.isDirectory() || name.matches("(?i)META-INF/(MANIFEST[.]MF|[^/]+[.](SF|RSA|DSA|EC))")) continue;
                // JarFile verifies each entry only after reading to EOF.
                try (var stream = jar.getInputStream(entry)) {
                    stream.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) throw new SecurityException();
                check(signers[0].getSignerCertPath().getCertificates().get(0));
            }
        }
        if (!seen.contains("BundleConfig.pb") || !seen.contains("base/manifest/AndroidManifest.xml"))
            throw new SecurityException();
    }

    public static void main(String[] args) {
        try {
            if (args.length == 1 && args[0].equals("keystore")) keystore();
            else if (args.length == 2 && args[0].equals("bundle")) bundle(args[1]);
            else throw new IllegalArgumentException();
        } catch (Exception failure) {
            // Provider errors can contain aliases, paths and certificate data.
            System.exit(1);
        }
    }
}
