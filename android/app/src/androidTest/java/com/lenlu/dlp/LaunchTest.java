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
                "document.querySelector('#home').hidden && document.querySelector('#accept').disabled";
            for (int attempt=0; attempt<60; attempt++) {
                var result = new ArrayBlockingQueue<String>(1);
                runner.runOnMainSync(()->find(activity.getWindow().getDecorView()).evaluateJavascript(js,result::offer));
                if ("true".equals(result.poll(1,TimeUnit.SECONDS))) return;
                Thread.sleep(250);
            }
            fail("Local app did not reach the consent screen");
        } finally {runner.runOnMainSync(activity::finish);}
    }
}
