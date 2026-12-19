// Use only a preconfigured Developer ID keychain and notarytool profile.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

function run(tool,...args) {
  execFileSync('/usr/bin/'+tool,args,{stdio:'inherit'});
}
function sign(file,executable=false,entitlements=false){
  const identity=process.env.LENLU_DEVELOPER_ID;
  if(!identity?.startsWith('Developer ID Application: ')||!process.env.LENLU_NOTARY_PROFILE)
    throw Error('Developer ID Application identity and notarization profile required');
  run('codesign','--force','--timestamp','--sign',identity,
    ...(executable?['--options','runtime']:[]),
    ...(entitlements?['--entitlements','scripts/node-entitlements.plist']:[]),file);
  run('codesign','--verify','--strict','--verbose=2',file);
}
function notarize(upload,staple) {
  run('xcrun','notarytool','submit',upload,'--keychain-profile',process.env.LENLU_NOTARY_PROFILE,'--wait');
  run('xcrun','stapler','staple',staple);
  run('xcrun','stapler','validate',staple);
}
export function signApp(app,bin){
  for(const tool of ['ffmpeg','ffprobe','yt-dlp','node'])sign(join(bin,tool),true,tool==='node');
  sign(app,true);
  run('codesign','--verify','--deep','--strict',app);
  const dir=mkdtempSync(join(tmpdir(),'lenlu-notary-'));
  try{
    const archive=join(dir,'app.zip');
    run('ditto','-c','-k','--keepParent',app,archive);
    notarize(archive,app);
  }finally{rmSync(dir,{recursive:true,force:true});}
  run('spctl','--assess','--type','execute',app);
}
export function signDisk(disk){
  sign(disk);
  notarize(disk,disk);
  run('spctl','--assess','--type','open','--context','context:primary-signature',disk);
}
