// Use a preconfigured notarytool profile or an App Store Connect team key.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

function run(tool,...args) {
  execFileSync('/usr/bin/'+tool,args,{stdio:'inherit'});
}
function sign(file,executable=false,entitlements=false){
  const identity=process.env.LENLU_DEVELOPER_ID;
  if(!/^Developer ID Application: .+ \([A-Z0-9]{10}\)$/.test(identity)||!(process.env.LENLU_NOTARY_PROFILE||process.env.LENLU_NOTARY_KEY))
    throw Error('Developer ID Application identity and notarization profile required');
  run('codesign','--force','--timestamp','--sign',identity,
    ...(executable?['--options','runtime']:[]),
    ...(entitlements?['--entitlements','scripts/node-entitlements.plist']:[]),file);
  run('codesign','--verify','--strict','--verbose=2',file);
}
function notarize(upload,staple) {
  const credentials=process.env.LENLU_NOTARY_PROFILE
    ? ['--keychain-profile',process.env.LENLU_NOTARY_PROFILE]
    : ['--key',process.env.LENLU_NOTARY_KEY,'--key-id',process.env.LENLU_APPLE_KEY_ID,'--issuer',process.env.LENLU_APPLE_ISSUER_ID];
  const result=JSON.parse(execFileSync('/usr/bin/xcrun',['notarytool','submit',upload,...credentials,
    '--wait','--output-format','json'],{encoding:'utf8'}));
  if(result.status!=='Accepted')throw Error('Apple did not accept this notarization submission.');
  run('xcrun','stapler','staple',staple);
  run('xcrun','stapler','validate',staple);
}
export function signApp(app,bin){
  for(const tool of ['ffmpeg','ffprobe','yt-dlp','node'])sign(join(bin,tool),true,tool==='node');
  sign(app,true);
  const team=process.env.LENLU_DEVELOPER_ID.slice(-11,-1);
  const requirement='anchor apple generic and identifier "com.lenlu.dlp" and certificate leaf[subject.OU] = "'+team+'"';
  run('codesign','--verify','--deep','--strict','-R',requirement,app);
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
