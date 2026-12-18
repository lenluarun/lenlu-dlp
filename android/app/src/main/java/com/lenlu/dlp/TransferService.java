package com.lenlu.dlp;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.os.IBinder;
import android.os.SystemClock;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

// One active media job per process. The library and the service share the
// same engine and cancellation handle. No URLs or tokens enter an intent.
public final class TransferService extends Service {
    private static final int ID=17;
    private static final String CHANNEL="downloads";
    private static final AtomicReference<Job> active=new AtomicReference<>();
    private static final class Job {
        final FutureTask<String> work;
        final MediaEngine engine;
        volatile TransferService service;
        Job(MediaEngine media,Callable<String> action){
            work=new FutureTask<>(action);
            engine=media;
        }
        void cancel(){
            work.cancel(true);
            new Thread(engine::cancel,"cancel-transfer").start();
        }
    }
    static String execute(Context context, MediaEngine engine,Callable<String> action)throws Exception{
        Job current=new Job(engine,action);
        if(!active.compareAndSet(null,current))throw new Exception("Finish the current download first.");
        try{
            context.startForegroundService(new Intent(context,TransferService.class));
            return current.work.get();
        }catch(InterruptedException e){
            current.cancel();
            Thread.currentThread().interrupt();
            throw e;
        }catch(ExecutionException e){
            if(e.getCause() instanceof Exception)throw (Exception)e.getCause();
            throw new Exception("Transfer failed.");
        }catch(IllegalStateException e){
            throw new Exception("Open the app to start the transfer.");
        }finally{active.compareAndSet(current,null);}
    }
    static void report(String line){
        var current=active.get();
        if(current==null||current.service==null)return;
        var service=current.service;
        long now=SystemClock.elapsedRealtime();
        if(now-service.last<750)return;
        service.last=now;
        try{
            String[] fields=line.substring(line.indexOf("LENLU|")+6).split("\\|");
            long bytes=Long.parseLong(fields[1]);
            long total=fields[2].matches("[0-9]+")?Long.parseLong(fields[2]):0;
            service.getSystemService(NotificationManager.class).notify(ID,service.status(bytes,total));
        }catch(RuntimeException ignored){/* Keep the indeterminate state if the total is unknown. */}
    }
    private long last;
    private Job job;
    private Notification status(long bytes,long total){
        var tap=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
        var stop=PendingIntent.getService(this,1,new Intent(this,TransferService.class).setAction("cancel"),PendingIntent.FLAG_IMMUTABLE);
        String detail=bytes<0?"Preparing transfer":android.text.format.Formatter.formatFileSize(this,bytes);
        if(total>0)detail+=" / "+android.text.format.Formatter.formatFileSize(this,total);
        return new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("LENLU DLP · Download").setContentText(detail).setContentIntent(tap)
            .setOngoing(true).setOnlyAlertOnce(true).setCategory(Notification.CATEGORY_PROGRESS)
            .setProgress(100,total>0?(int)Math.min(100,bytes*100.0/total):0,total<=0)
            .addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this,R.drawable.ic_notification),"Cancel",stop).build()).build();
    }
    @Override public void onCreate(){
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Active downloads",NotificationManager.IMPORTANCE_LOW));
        startForeground(ID,status(-1,0));
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent!=null && "cancel".equals(intent.getAction())){
            if(job!=null)job.cancel();
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        Job current=active.get();
        if(current==null){stopSelf(startId);return START_NOT_STICKY;}
        job=current;
        current.service=this;
        new Thread(()->{
            try{current.work.run();}
            finally{current.service=null;stopSelf(startId);}
        },"media-transfer").start();
        return START_NOT_STICKY;
    }
    @Override public void onTimeout(int id,int type){if(job!=null)job.cancel();stopSelf();}
    @Override public void onDestroy(){
        if(job!=null&&!job.work.isDone())job.cancel();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent){return null;}
}
