// Read-only by default. A checksum proves integrity, not signing or QA approval.
import {execFileSync} from 'node:child_process';
import {verifiedUpdate} from './update-metadata.mjs';
import {createHash} from 'node:crypto';
import {createReadStream,readFileSync,writeFileSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {publicKey} from '../mobile/src/license.js';

const read=file=>readFileSync(file,'utf8');
const version=JSON.parse(read('package.json')).version;
const source='https://api.github.com/repos/lenluarun/lenlu-dlp/releases/latest';
const updateRoot='https://ogd.lenlu.me/api/dlp/updates/';
const suffix={win:'Windows-x64.exe',linux:'Linux-x64.tar.gz',macarm:'macOS-arm64.zip',macintel:'macOS-x64.zip',android:'Android.apk'};
const file=end=>'Lenlu-DLP-'+version+'-'+end;
const distributions=[...Object.values(suffix),'Linux-x64.AppImage','Linux-x64.deb','macOS-arm64.dmg','macOS-x64.dmg','Android.aab'].sort();
const namesFor=v=>distributions.map(end=>'Lenlu-DLP-'+v+'-'+end);
export const names=namesFor(version);
function required(value,message){if(!value)throw Error(message);return value}
function parts(v){
  required(/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(v),'Expected a stable X.Y.Z version');
  return v.split('.').map(Number);
}
export function predecessor(latest){
  const {assets,...pin}=JSON.parse(read('scripts/previous-channel.json'));
  if(latest.tag_name!==pin.tag_name)return latest.tag_name;
  const matches=(item,record)=>Object.entries(item).every(([key,value])=>record?.[key]===value);
  required(matches(pin,latest)&&Array.isArray(latest.assets)&&latest.assets.length===assets.length&&
    assets.every(item=>latest.assets.some(asset=>matches(item,asset))),'Unrecognized predecessor inventory');
  return 'v4.6.2';
}
export function nextVersion(tag,level='minor'){
  required(tag.startsWith('v'),'Expected vX.Y.Z');
  const [x,y,z]=parts(tag.slice(1));
  const next={major:[x+1,0,0],minor:[x,y+1,0],patch:[x,y,z+1]}[level];
  required(Array.isArray(next),'Choose major, minor or patch');
  const out=next.join('.');
  parts(out);
  return out;
}
export function checkVersions(){
  parts(version);
  const lock=JSON.parse(read('package-lock.json'));
  const android=read('android/app/build.gradle');
  const code=android.match(/versionCode (\d+)/)?.[1];
  required(code && Number(code)>0 && lock.version===version && lock.packages[''].version===version,'Package metadata disagreement');
  const rules=[
    ['desktop/src/license.rs','const PUBLIC: &str = "'+publicKey+'"'],
    ['desktop/Cargo.toml','version = "'+version+'"'],
    ['desktop/Cargo.lock','name = "lenlu-dlp"\nversion = "'+version+'"'],
    ['android/app/build.gradle',"versionName '"+version+"'"],
    ['ios/project.yml','MARKETING_VERSION: '+version],
    ['ios/project.yml','CURRENT_PROJECT_VERSION: '+code],
    ['scripts/desktop.mjs','<key>CFBundleVersion</key><string>'+code+'</string>'],
    ['installer/setup.iss','#define AppVersion "'+version+'"'],
    ['mobile/web/index.html','v'+version],
    ['terminal/bridge.js',"installed_version:'"+version+"'"],
    ['server.mjs',"APP_VERSION = '"+version+"'"],
    ['app/gui/settings.json','"installed_version": "'+version+'"'],
    ['docs/RELEASE-'+version+'.md','# LENLU DLP '+version+'\n'],
    ['README.md','# LENLU DLP '+version]
  ];
  for(const [path,needle] of rules)required(read(path).replaceAll('\r','').includes(needle),'Version mismatch in '+path);
  if(process.env.GITHUB_REF_TYPE==='tag'){
    const channel=version==='4.6.2' && process.env.GITHUB_REF_NAME==='channels-4.6.2-r1' &&
      process.env.GITHUB_WORKFLOW_REF==='lenluarun/lenlu-dlp/.github/workflows/channel-packages.yml@refs/tags/channels-4.6.2-r1';
    required(channel || process.env.GITHUB_REF_NAME==='v'+version,'Wrong release tag');
  }
  return version;
}
async function get(url){
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('HTTP '+r.status);
  return r.json();
}
async function inventory(dir){
  const entries=[];
  for(const name of names){
    const path=join(dir,name);
    const stat=lstatSync(path);
    required(stat.isFile()&&stat.size>0&&stat.size<=2147483647,'Invalid distribution file '+name);
    const hash=createHash('sha256');
    for await(const block of createReadStream(path))hash.update(block);
    entries.push({name,size:stat.size,sha256:hash.digest('hex')});
  }
  return entries;
}
function checksumText(entries,expectedNames){
  return expectedNames.map(name=>{
    const matches=entries.filter(entry=>entry.name===name);
    required(matches.length===1&&/^[0-9a-f]{64}$/.test(matches[0].sha256),'Missing or ambiguous checksum for '+name);
    return matches[0].sha256+'  '+name+'\n';
  }).join('');
}
export function checksums(entries){return checksumText(entries,names)}
// Validate the tag, title and uploaded files together. Renaming a stale asset
// cannot substitute for matching the hashes of the locally validated packages.
export function verifyRelease(release,entries=[]){
  verifyInventory(release,entries,false);
}
export function verifyDraft(release,entries=[]){
  verifyInventory(release,entries,true);
}
// Only the read-only history check can select a different version. The normal
// release, draft and feed checks remain bound to this checkout's version.
export function reviewTag(tag,release){
  required(typeof tag==='string'&&tag.startsWith('v'),'Expected vX.Y.Z');
  const requested=tag.slice(1);
  const [major,minor]=parts(requested);
  required(major>4||(major===4&&minor>=6),'The ten-package release format starts at v4.6.0');
  verifyInventory(release,[],false,requested);
}
function verifyInventory(release,entries,draft,expectedVersion=version){
  required(release?.tag_name==='v'+expectedVersion&&release.draft===draft&&release.prerelease===false,'Incorrect release tag or status');
  required(release.name==='LENLU DLP v'+expectedVersion,'Incorrect release title');
  required(Array.isArray(release.assets),'Missing assets');
  const expectedNames=namesFor(expectedVersion);
  const missing=[...expectedNames,'SHA256SUMS.txt'].filter(name=>!release.assets.some(a=>a?.name===name));
  required(!missing.length,'Missing '+missing.length+' release files for v'+expectedVersion+': '+missing.join(', '));
  const ids=release.assets.map(asset=>asset?.id);
  required(ids.every(id=>Number.isSafeInteger(id)&&id>0)&&new Set(ids).size===ids.length,
    'Missing, invalid or duplicate release asset ID');
  const published=[];
  for(const name of expectedNames){
    const matches=release.assets.filter(a=>a?.name===name);
    const a=matches[0];
    required(matches.length===1&&a.state==='uploaded'&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=2147483647&&
      typeof a.digest==='string'&&/^sha256:[0-9a-f]{64}$/.test(a.digest),'Missing or invalid asset '+name);
    published.push({name,sha256:a.digest.slice(7)});
    if(entries.length){
      const local=entries.find(x=>x.name===name);
      required(local?.size===a.size&&'sha256:'+local.sha256===a.digest,'Local file differs from '+name);
    }
  }
  const summary=release.assets.filter(a=>a?.name==='SHA256SUMS.txt');
  const expected=checksumText(published,expectedNames);
  required(release.assets.length===expectedNames.length+1&&summary.length===1&&summary[0].state==='uploaded'&&
    summary[0].size===Buffer.byteLength(expected)&&summary[0].digest==='sha256:'+createHash('sha256').update(expected).digest('hex'),
    'Missing or inconsistent SHA256SUMS.txt, or unexpected distribution asset');
}
export function manifest(envelope,platform,key=publicKey){
  const data=verifiedUpdate(envelope,platform,key);
  required(data.version===version,'Incorrect release version');
  return data;
}
// Compare signed update metadata with the public release even when the
// operator has no local copy of the distribution files.
export function checkChannel(release,platform,envelope,key=publicKey){
  verifyRelease(release);
  const data=manifest(envelope,platform,key);
  if(platform!=='ios'){
    const asset=release.assets.find(a=>a.name===file(suffix[platform]));
    required(asset && asset.size===data.size && asset.digest==='sha256:'+data.sha256,
      'Signed update differs from the published package');
  }
  return data;
}
async function command([action='check',arg]){
  console.log('Application metadata',checkVersions());
  if(action==='check')return;
  if(action==='next'){
    const latest=await get(source);
    required(!latest.draft&&!latest.prerelease,'No stable release');
    const planned=nextVersion(predecessor(latest),arg);
    console.log('Latest',latest.tag_name,'proposed',planned);
    required(planned===version,'Update the release metadata before packaging');
    return;
  }
  if(action==='checksums'){
    required(arg,'Supply the directory containing validated distributions');
    const entries=await inventory(arg);
    const text=checksums(entries);
    writeFileSync(join(arg,'SHA256SUMS.txt'),text,{flag:'wx'});
    return;
  }
  if(action==='draft'){
    required(arg,'Supply the directory containing validated distributions');
    const entries=await inventory(arg);
    const summary=join(arg,'SHA256SUMS.txt');
    required(lstatSync(summary).isFile() && read(summary)===checksums(entries),'Local checksum file differs');
    const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
    const sha=git('rev-parse','HEAD');
    const tag='refs/tags/v'+version;
    const refs=git('ls-remote','--tags','https://github.com/lenluarun/lenlu-dlp.git',tag,tag+'^{}');
    const refMap=new Map(refs.split('\n').map(line=>line.split('\t').reverse()));
    required((refMap.get(tag+'^{}')||refMap.get(tag))===sha,'Remote release tag must resolve to HEAD');
    required(!git('status','--porcelain','--untracked-files=no'),'Tracked changes in release checkout');
    const list=JSON.parse(execFileSync('gh',['api','repos/lenluarun/lenlu-dlp/releases?per_page=100'],{encoding:'utf8',maxBuffer:16*1024*1024}));
    const matches=list.filter(r=>r.tag_name==='v'+version);
    required(matches.length===1,'Expected one visible release draft for this version');
    verifyDraft(matches[0],entries);
    console.log('Verified draft records, local checksums and tag at',sha);
    return;
  }
  if(action==='published'){
    verifyRelease(await get(source),arg?await inventory(arg):[]);
    console.log('Verified stable release, ten package records and SHA256SUMS.txt');
    return;
  }
  required(action==='feeds','Use check, next, checksums, draft, published or feeds');
  const release=await get(source);
  verifyRelease(release,arg?await inventory(arg):[]);
  const results=await Promise.allSettled([...Object.keys(suffix),'ios'].map(async platform=>{
    try {
      const data=checkChannel(release,platform,await get(updateRoot+platform));
      console.log(platform,'verified',data.version);
    }catch(e){console.error(platform,e.message);throw e}
  }));
  const health=await get(updateRoot+'health').catch(()=>null);
  required(health?.ok===true&&[...Object.keys(suffix),'ios'].every(p=>health.channels?.[p]===true)&&
    results.every(r=>r.status==='fulfilled'),'Update channels are not ready');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))command(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1});
