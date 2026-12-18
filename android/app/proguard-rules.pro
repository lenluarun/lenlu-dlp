# Proguard rules for LENLU DLP Android
-keep class com.lenlu.dlp.WebAppInterface { *; }
-keepclassmembers class com.lenlu.dlp.WebAppInterface {
    @android.webkit.JavascriptInterface <methods>;
}
