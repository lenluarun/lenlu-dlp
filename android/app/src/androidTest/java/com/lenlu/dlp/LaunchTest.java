package com.lenlu.dlp;

import android.app.Instrumentation;
import android.content.Intent;
import android.webkit.WebView;
import android.view.View;
import android.view.ViewGroup;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class LaunchTest {
    private static WebView find(View root) {
        if (root instanceof WebView) return (WebView)root;
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup)root;
            for (int i=0; i<group.getChildCount(); i++) {
                WebView web = find(group.getChildAt(i));
                if (web!=null) return web;
            }
        }
        return null;
    }

    @Test public void migrateAndAuthenticateDeviceState() throws Exception {
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        var prefs = context.getSharedPreferences("test-vault",0);
        String fixture = "{\"installation\":\"temporary-test-only\"}";
        try {
            assertTrue(prefs.edit().clear().putString("state",fixture).commit());
            assertEquals(fixture,Vault.read(prefs));
            assertFalse(prefs.contains("state"));
            assertFalse(prefs.getString("sealed","").contains("temporary-test-only"));
            assertEquals(fixture,Vault.read(prefs));
            var sealed=android.util.Base64.decode(prefs.getString("sealed",""),0);
            sealed[0]^=1;
            assertTrue(prefs.edit().putString("sealed",android.util.Base64.encodeToString(sealed,2)).commit());
            try { Vault.read(prefs); fail("Modified license was accepted"); }
            catch(java.security.GeneralSecurityException expected) { }
        } finally { prefs.edit().clear().commit(); }
    }

    @Test public void headerFollowsDeviceInsets() {
        assertEquals(0,MainActivity.headerGap(0,3f));
        assertEquals(8,MainActivity.headerGap(24,1f));
        assertEquals(16,MainActivity.headerGap(48,2f));
        assertEquals(32,MainActivity.headerGap(120,2f));
    }

    private static void checkOrientation(Instrumentation runner, android.app.Activity activity,
                                         int requested, int expected) throws Exception {
        runner.runOnMainSync(()->activity.setRequestedOrientation(requested));
        for (int i=0; i<80; i++) {
            var ready=new java.util.concurrent.atomic.AtomicBoolean();
            runner.runOnMainSync(()->{
                var web=find(activity.getWindow().getDecorView());
                if (web==null || web.getResources().getConfiguration().orientation!=expected) return;
                var safe=(View)web.getParent();
                var insets=androidx.core.view.ViewCompat.getRootWindowInsets(web);
                if(insets==null || web.getWidth()==0 || web.getHeight()==0) return;
                var bars=insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars()
                    | androidx.core.view.WindowInsetsCompat.Type.displayCutout()
                    | androidx.core.view.WindowInsetsCompat.Type.ime());
                int top=insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.statusBars()
                    | androidx.core.view.WindowInsetsCompat.Type.displayCutout()).top;
                int gap=MainActivity.headerGap(top,web.getResources().getDisplayMetrics().density);
                ready.set(web.getLeft()==bars.left && web.getTop()==bars.top+gap
                    && safe.getWidth()-web.getRight()==bars.right && safe.getHeight()-web.getBottom()==bars.bottom
                    && (expected==android.content.res.Configuration.ORIENTATION_LANDSCAPE
                        ? safe.getWidth()>safe.getHeight() : safe.getWidth()<safe.getHeight()));
            });
            if(ready.get()) return;
            Thread.sleep(100);
        }
        fail("WebView did not fit the rotated safe area");
    }

    private static void awaitPage(Instrumentation runner, android.app.Activity activity, String js) throws Exception {
        for (int i=0; i<80; i++) {
            var result = new ArrayBlockingQueue<String>(1);
            runner.runOnMainSync(() -> find(activity.getWindow().getDecorView()).evaluateJavascript(js,result::offer));
            if ("true".equals(result.poll(1,TimeUnit.SECONDS))) return;
            Thread.sleep(150);
        }
        var diagnostic = new ArrayBlockingQueue<String>(1);
        runner.runOnMainSync(()->find(activity.getWindow().getDecorView()).evaluateJavascript(
            "JSON.stringify({visible:document.visibilityState,focus:document.hasFocus(),"+
            "section:document.querySelector('section:not([hidden])')?.id,frame:!!document.getElementById('terminal'),"+
            "tab:document.getElementById('terminal')?.contentDocument?.querySelector('.tab-panel.active')?.id,"+
            "message:document.getElementById('message').textContent.slice(0,80)})",diagnostic::offer));
        fail("Android activation state: "+diagnostic.poll(2,TimeUnit.SECONDS)+" awaiting "+js);
    }

    @Test public void activationKeepsMainActivityInForeground() throws Exception {
        var runner = InstrumentationRegistry.getInstrumentation();
        var fixtures = runner.getContext().getAssets();
        // Local Gradle runs without the generated instrumentation fixture still run the other tests.
        var available = java.util.Arrays.asList(fixtures.list("")).contains("activation.js");
        org.junit.Assume.assumeTrue(available);
        var intent = new Intent(runner.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        var activity = (MainActivity)runner.startActivitySync(intent);
        try {
            awaitPage(runner,activity,"document.getElementById('agreed') != null");
            runner.runOnMainSync(()->{
                var web=find(activity.getWindow().getDecorView());
                var local=web.getWebViewClient();
                web.setWebViewClient(new android.webkit.WebViewClient(){
                    @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, android.webkit.WebResourceRequest req) {
                        if (req.getUrl().toString().equals("https://appassets.androidplatform.net/app.js")) {
                            try {
                                return new android.webkit.WebResourceResponse("application/javascript","UTF-8",fixtures.open("activation.js"));
                            } catch(java.io.IOException e) {throw new AssertionError(e);}
                        }
                        return local.shouldInterceptRequest(view,req);
                    }
                });
                web.reload();
            });
            awaitPage(runner,activity,"!!window.fixtureSend && !document.getElementById('agreement').hidden");
            awaitPage(runner,activity,"document.getElementById('agreed').click();document.getElementById('accept').click();true");
            awaitPage(runner,activity,"!document.getElementById('signin').hidden");
            awaitPage(runner,activity,"document.getElementById('username').value='example';document.getElementById('password').value='example';document.getElementById('submit-request').click();true");
            awaitPage(runner,activity,"!document.getElementById('key').hidden");
            awaitPage(runner,activity,"document.getElementById('license').value='OGD-AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD-EEEEEEEE';document.querySelector('#key button').click();true");
            // Document keyboard focus is independent from Android lifecycle state.
            var home = "document.visibilityState === 'visible' && document.body.classList.contains('running') && "+
                "!!document.getElementById('terminal')?.contentDocument?.querySelector('#tab-download.active')";
            awaitPage(runner,activity,"!!document.getElementById('terminal')");
            awaitPage(runner,activity,"typeof document.getElementById('terminal').contentWindow.switchTab === 'function'");
            awaitPage(runner,activity,home);
            awaitPage(runner,activity,"document.getElementById('terminal').contentWindow.switchTab('tab-settings');true");
            awaitPage(runner,activity,"!!document.getElementById('terminal').contentDocument.querySelector('#tab-settings.active')");
            runner.runOnMainSync(activity::onBackPressed);
            awaitPage(runner,activity,home);
            Thread.sleep(1500);
            awaitPage(runner,activity,home);
            runner.runOnMainSync(() -> assertEquals(androidx.test.runner.lifecycle.Stage.RESUMED,
                    androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(activity)));
            assertFalse(activity.isFinishing());
            assertFalse(activity.isDestroyed());
        } finally {runner.runOnMainSync(activity::finish);}
    }

    @Test public void cleanLaunchLoadsLocalInterfaceAndRequiresConsent() throws Exception {
        Instrumentation runner = InstrumentationRegistry.getInstrumentation();
        var context = runner.getTargetContext();
        var intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        var activity = runner.startActivitySync(intent);
        try {
            // Check the actual local page after its first native read. No license
            // or network response is needed to show the first-launch agreement.
            String js = "location.href === 'https://appassets.androidplatform.net/index.html' && " +
                "document.querySelector('#terms')?.textContent.length>100 && !document.querySelector('#agreement').hidden && " +
                "!document.querySelector('#terminal') && document.querySelector('#accept').disabled";
            for (int attempt=0; attempt<60; attempt++) {
                var result = new ArrayBlockingQueue<String>(1);
                runner.runOnMainSync(()->find(activity.getWindow().getDecorView()).evaluateJavascript(js,result::offer));
                if ("true".equals(result.poll(1,TimeUnit.SECONDS))) {
                    runner.runOnMainSync(()->{
                        var web=find(activity.getWindow().getDecorView());
                        int[] location=new int[2];
                        web.getLocationInWindow(location);
                        var insets=androidx.core.view.ViewCompat.getRootWindowInsets(web);
                        assertNotNull(insets);
                        int top=insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.statusBars()
                            | androidx.core.view.WindowInsetsCompat.Type.displayCutout()).top;
                        assertEquals(top+MainActivity.headerGap(top,web.getResources().getDisplayMetrics().density),location[1]);
                    });
                    checkOrientation(runner,activity,android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
                        android.content.res.Configuration.ORIENTATION_LANDSCAPE);
                    checkOrientation(runner,activity,android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
                        android.content.res.Configuration.ORIENTATION_PORTRAIT);
                    return;
                }
                Thread.sleep(250);
            }
            fail("Local app did not reach the consent screen");
        } finally {runner.runOnMainSync(activity::finish);}
    }
}
