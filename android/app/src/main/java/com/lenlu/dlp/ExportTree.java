package com.lenlu.dlp;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.net.URLConnection;

final class ExportTree {
    private static final int PERMISSIONS=Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static String value(Context c){return c.getSharedPreferences("storage",0).getString("tree","");}
    static String title(Context c){
        String tree=value(c);
        return tree.isEmpty()?"App storage":DocumentsContract.getTreeDocumentId(Uri.parse(tree));
    }
    static void set(Context c,Uri tree) throws IOException{
        String old=value(c);
        if (tree!=null) {
            if (!"content".equals(tree.getScheme()) || !DocumentsContract.isTreeUri(tree))throw new IOException("Choose a document folder.");
            c.getContentResolver().takePersistableUriPermission(tree,PERMISSIONS);
        }
        if (!c.getSharedPreferences("storage",0).edit().putString("tree",tree==null?"":tree.toString()).commit())
            throw new IOException("Folder selection was not saved.");
        if (!old.isEmpty()&&!old.equals(value(c))) {
            try {c.getContentResolver().releasePersistableUriPermission(Uri.parse(old),PERMISSIONS);}
            catch(SecurityException ignored) { /* already revoked */ }
        }
    }
    static void copy(Context c,File file)throws Exception {
        String saved=value(c); if(saved.isEmpty())return;
        var resolver=c.getContentResolver();
        Uri tree=Uri.parse(saved);
        Uri parent=DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
        String type=URLConnection.guessContentTypeFromName(file.getName());
        Uri dest=DocumentsContract.createDocument(resolver,parent,type==null?"application/octet-stream":type,file.getName());
        if(dest==null)throw new IOException("Cannot create file.");
        boolean complete=false;
        try {
            try(var in=new FileInputStream(file);var out=resolver.openOutputStream(dest,"w")){
                if(out==null)throw new IOException("Cannot open file.");
                byte[] buffer=new byte[131072];long copied=0;
                for(int n;(n=in.read(buffer))!=-1;){out.write(buffer,0,n);copied+=n;}
                if(copied!=file.length())throw new IOException("Incomplete export.");
            }
            complete=true;
        }finally{
            if(!complete)DocumentsContract.deleteDocument(resolver,dest);
        }
    }
}
