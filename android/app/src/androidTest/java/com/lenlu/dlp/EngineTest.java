package com.lenlu.dlp;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

@RunWith(AndroidJUnit4.class)
public class EngineTest {
    @Test public void fetchAndDownloadOnCleanDevice() throws Exception {
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        var engine = new MediaEngine(context);
        // Serve a short PCM WAV on the emulator. No credentials, external network,
        // second application or separately installed Python runtime are used.
        byte[] wave = new byte[8044];
        var bytes=java.nio.ByteBuffer.wrap(wave).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        bytes.put("RIFF".getBytes()).putInt(8036).put("WAVEfmt ".getBytes()).putInt(16)
             .putShort((short)1).putShort((short)1).putInt(8000).putInt(8000)
             .putShort((short)1).putShort((short)8).put("data".getBytes()).putInt(8000);
        try(var server = new ServerSocket(0,10,InetAddress.getByName("127.0.0.1"))) {
            new Thread(()->{
                while(!server.isClosed())try(var client=server.accept()){
                    var input=new BufferedReader(new InputStreamReader(client.getInputStream()));
                    String first=input.readLine();
                    for(String line;(line=input.readLine())!=null&&!line.isEmpty();){}
                    var output=client.getOutputStream();
                    output.write(("HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: "+wave.length+
                        "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    if(!first.startsWith("HEAD"))output.write(wave);
                }catch(IOException ignored){}
            }).start();
            String url="http://127.0.0.1:"+server.getLocalPort()+"/lenlu-test.wav";
            var info=engine.info(url);
            assertTrue(info.getString("title").contains("lenlu-test"));
            var counts=new java.util.concurrent.atomic.AtomicBoolean();
            String name=engine.download(url,info.getJSONArray("formats").getJSONObject(0).getString("format_id"),p->{
                if(p.contains("|8044|8044|")) counts.set(true);
            });
            assertTrue("The receiver must see the final byte count",counts.get());
            assertArrayEquals(wave,java.nio.file.Files.readAllBytes(new File(engine.directory,name).toPath()));
            var runner=InstrumentationRegistry.getInstrumentation();
            var intent=new android.content.Intent(context, PlayerActivity.class).putExtra("name",name)
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            var player=runner.startActivitySync(intent);
            try {
                var displayed=new java.util.concurrent.atomic.AtomicBoolean();
                for(int i=0;i<60&&!displayed.get();i++){
                    runner.runOnMainSync(()->{
                        var labels=new java.util.ArrayList<android.view.View>();
                        player.getWindow().getDecorView().findViewsWithText(labels,"00:00:01",android.view.View.FIND_VIEWS_WITH_TEXT);
                        if(!labels.isEmpty())displayed.set(true);
                    });
                    Thread.sleep(100);
                }
                assertTrue("Native player did not read the WAV duration",displayed.get());
                String mp3 = TransferService.execute(context,engine,
                    ()->engine.download(url,"mp3",TransferService::report));
                assertTrue(mp3.endsWith(".mp3"));
                assertTrue(new File(engine.directory,mp3).length()>0);
            } finally {runner.runOnMainSync(player::finish);}
        }
    }
}
