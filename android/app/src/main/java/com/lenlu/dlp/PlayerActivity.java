package com.lenlu.dlp;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.FileDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import java.io.File;
import java.nio.file.Files;
import java.util.Locale;

// Private activity. Decode local, regular library files only.
@UnstableApi
public final class PlayerActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private ExoPlayer engine;
    private PlayerView surface;
    private LinearLayout controls;
    private TextView time,play,title;
    private SeekBar seek;
    private String bookmark;
    private boolean dragging,failed;
    private final Runnable tick = new Runnable(){
        @Override public void run(){
            if (engine==null || failed) return;
            long duration=engine.getDuration();
            seek.setEnabled(duration>0);
            if(duration>0){
                seek.setSecondaryProgress((int)(10000L*engine.getBufferedPosition()/duration));
                if(!dragging)seek.setProgress((int)(10000L*engine.getCurrentPosition()/duration));
                time.setText(stamp(duration*seek.getProgress()/10000L)+"   /   "+stamp(duration));
            }
            handler.postDelayed(this,300);
        }
    };
    static String stamp(long ms) {
        long n=ms/1000;
        return String.format(Locale.ROOT,"%02d:%02d:%02d",n/3600,(n/60)%60,n%60);
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView text(String value,int size){
        var label=new TextView(this);
        label.setText(value);
        label.setTextSize(size);
        label.setTextColor(Color.WHITE);
        label.setGravity(Gravity.CENTER_VERTICAL);
        label.setPadding(dp(12),0,dp(12),0);
        return label;
    }
    private TextView action(LinearLayout line,String name,View.OnClickListener onClick) {
        var label=text(name,15);
        label.setGravity(Gravity.CENTER);
        label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setTextColor(0xffd9cbff);
        label.setMinHeight(dp(48));
        label.setMinWidth(dp(58));
        label.setBackgroundResource(android.R.drawable.list_selector_background);
        label.setOnClickListener(onClick);
        line.addView(label);
        return label;
    }
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        String name=getIntent().getStringExtra("name");
        File file;
        try{
            File dir=new File(getFilesDir(),"Downloads").getCanonicalFile();
            file=new File(dir,name);
            if (!name.equals(file.getName())||name.startsWith(".")||!file.isFile()||Files.isSymbolicLink(file.toPath())||
                !file.getCanonicalFile().getParentFile().equals(dir))throw new java.io.IOException();
        }catch(Exception e){finish();return;}
        bookmark=name+":"+file.length()+":"+file.lastModified();
        var root=new FrameLayout(this);
        root.setBackgroundColor(0xff0b0b15);
        surface=new PlayerView(this);
        surface.setUseController(false);
        surface.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        root.addView(surface,new FrameLayout.LayoutParams(-1,-1));
        controls=new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        controls.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,new int[]{0x990c0a12,0xff171524}));
        root.addView(controls,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));
        ViewCompat.setOnApplyWindowInsetsListener(root,(v,insets)->{
            var bar=insets.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bar.left,bar.top,bar.right,bar.bottom);return insets;
        });
        title=text(name,16);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        controls.addView(title,new LinearLayout.LayoutParams(-1,dp(42)));
        time=text("Opening media…",13);
        time.setTypeface(Typeface.MONOSPACE);
        controls.addView(time);
        seek=new SeekBar(this);
        seek.setContentDescription("Playback position");
        seek.setMax(10000);
        seek.setEnabled(false);
        var accent=android.content.res.ColorStateList.valueOf(0xffae96ff);
        seek.setProgressTintList(accent);
        seek.setThumbTintList(accent);
        controls.addView(seek,new LinearLayout.LayoutParams(-1,dp(48)));
        var scroll=new HorizontalScrollView(this);
        var line=new LinearLayout(this);
        scroll.addView(line);
        controls.addView(scroll);
        engine=new ExoPlayer.Builder(this).build();
        engine.setAudioAttributes(AudioAttributes.DEFAULT,true);
        engine.setHandleAudioBecomingNoisy(true);
        surface.setPlayer(engine);
        action(line,"Close",v->finish());
        action(line,"−10 s",v->engine.seekTo(Math.max(0,engine.getCurrentPosition()-10000)));
        play=action(line,"Play",v->{
            if(engine.isPlaying())engine.pause();
            else{
                if(engine.getPlaybackState()==Player.STATE_ENDED)engine.seekTo(0);
                engine.play();
            }
        });
        action(line,"+10 s",v->{if(engine.getDuration()>0)engine.seekTo(Math.min(engine.getDuration(),engine.getCurrentPosition()+10000));});
        action(line,"1×",v->{
            float[] speeds={0.5f,0.75f,1f,1.25f,1.5f,2f};
            int index=0;
            while(index<speeds.length&&speeds[index]<=engine.getPlaybackParameters().speed)index++;
            float speed=speeds[index%speeds.length];
            engine.setPlaybackSpeed(speed);
            ((TextView)v).setText(Float.toString(speed)+"×");
        });
        action(line,"Repeat off",v->{
            boolean enable=engine.getRepeatMode()==Player.REPEAT_MODE_OFF;
            engine.setRepeatMode(enable?Player.REPEAT_MODE_ONE:Player.REPEAT_MODE_OFF);
            ((TextView)v).setText(enable?"Repeat on":"Repeat off");
        });
        action(line,"Fill",v->{
            boolean fill=surface.getResizeMode()==AspectRatioFrameLayout.RESIZE_MODE_FIT;
            surface.setResizeMode(fill?AspectRatioFrameLayout.RESIZE_MODE_ZOOM:AspectRatioFrameLayout.RESIZE_MODE_FIT);
            ((TextView)v).setText(fill?"Fit":"Fill");
        });
        if(getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)){
            action(line,"Mini player",v->{try{enterPictureInPictureMode(new PictureInPictureParams.Builder().build());}
                catch(IllegalStateException e){Toast.makeText(this,"Mini player unavailable",Toast.LENGTH_SHORT).show();}});
        }
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onStartTrackingTouch(SeekBar bar){dragging=true;}
            public void onProgressChanged(SeekBar bar,int value,boolean user){
                if(user&&engine.getDuration()>0)time.setText(stamp(engine.getDuration()*value/10000L)+"   /   "+stamp(engine.getDuration()));
            }
            public void onStopTrackingTouch(SeekBar bar){
                if(engine.getDuration()>0)engine.seekTo(engine.getDuration()*bar.getProgress()/10000L);
                dragging=false;
            }
        });
        engine.addListener(new Player.Listener(){
            @Override public void onIsPlayingChanged(boolean playing){
                play.setText(playing?"Pause":"Play");
                if(playing)getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            @Override public void onPlayerError(PlaybackException e){
                failed=true;
                play.setEnabled(false);
                seek.setEnabled(false);
                time.setText("Unsupported media. Export a copy or convert the file.");
            }
        });
        setContentView(root);
        var source=new ProgressiveMediaSource.Factory(new FileDataSource.Factory()).createMediaSource(MediaItem.fromUri(Uri.fromFile(file)));
        engine.setMediaSource(source,getSharedPreferences("playback",MODE_PRIVATE).getLong(bookmark,0));
        engine.prepare();
        engine.play();
    }
    @Override public void onPictureInPictureModeChanged(boolean mini,Configuration config) {
        super.onPictureInPictureModeChanged(mini,config);
        controls.setVisibility(mini?View.GONE:View.VISIBLE);
    }
    @Override protected void onStart(){super.onStart();if(engine!=null)handler.post(tick);}
    @Override protected void onStop(){
        handler.removeCallbacks(tick);
        if(engine!=null){
            engine.pause();
            long position=engine.getCurrentPosition();
            if(!failed && engine.getDuration()>0){
                var prefs=getSharedPreferences("playback",MODE_PRIVATE).edit();
                if(position>3000&&engine.getDuration()-position>3000)prefs.putLong(bookmark,position);
                else prefs.remove(bookmark);
                prefs.apply();
            }
        }
        super.onStop();
    }
    @Override protected void onDestroy(){
        if(engine!=null){surface.setPlayer(null);engine.release();engine=null;}
        super.onDestroy();
    }
}
