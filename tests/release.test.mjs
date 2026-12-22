import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {nextVersion,manifest,checkChannel,checkVersions,names,verifyDraft,verifyRelease,checksums,reviewTag} from '../scripts/release.mjs';

test('version planning is numeric and build metadata agrees',()=>{
  assert.equal(nextVersion('v4.5.2'),'4.6.0');
  assert.equal(nextVersion('v4.6.0','patch'),'4.6.1');
  assert.equal(nextVersion('v4.9.9','patch'),'4.9.10');
  assert.equal(nextVersion('v4.9.9','major'),'5.0.0');
  assert.throws(()=>nextVersion('v4.6.0-rc1'));
  assert.throws(()=>nextVersion('v4.6'));
  assert.ok(checkVersions());
});

test('signed feeds must match the exact published distribution without a local package',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const trusted=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const hash=text=>createHash('sha256').update(text).digest('hex');
  const version=checkVersions();
  const files=names.map((name,i)=>({name,sha256:hash(name),size:i+20}));
  const sums=checksums(files);
  const assets=[...files,{name:'SHA256SUMS.txt',size:Buffer.byteLength(sums),sha256:hash(sums)}]
    .map(({name,size,sha256},i)=>({id:i+1,name,state:'uploaded',digest:'sha256:'+sha256,size}));
  const release={tag_name:'v'+version,name:'LENLU DLP v'+version,draft:false,prerelease:false,assets};
  function envelope(platform,changes){
    const payload=Buffer.from(JSON.stringify({kind:'lenlu-dlp-update-v1',platform,version,...changes})).toString('base64url');
    return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
  }
  const targets={linux:'Linux-x64.tar.gz',win:'Windows-x64.exe',macarm:'macOS-arm64.zip',
    macintel:'macOS-x64.zip',android:'Android.apk'};
  for(const [platform,suffix] of Object.entries(targets)){
    const {size,sha256}=files.find(f=>f.name.endsWith(suffix));
    const valid=envelope(platform,{size,sha256});
    assert.equal(checkChannel(release,platform,valid,trusted).version,version);
    assert.throws(()=>checkChannel({...release,draft:true},platform,valid,trusted));
    for(const changes of [{size:size+1,sha256},{size,sha256:hash('other')}]){
      assert.throws(()=>checkChannel(release,platform,envelope(platform,changes),trusted),/differs/);
    }
  }
  const ios=envelope('ios',{url:'https://apps.apple.com/us/app/lenlu-dlp/id1234567890'});
  assert.equal(checkChannel(release,'ios',ios,trusted).platform,'ios');
});
test('release verifier requires an exact current, signed, platform-specific response',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const trusted=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const envelope=extra=>{
    const payload=Buffer.from(JSON.stringify({kind:'lenlu-dlp-update-v1',platform:'win',version:checkVersions(),size:12,sha256:'a'.repeat(64),...extra})).toString('base64url');
    return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
  };
  assert.equal(manifest(envelope(),'win',trusted).size,12);
  assert.throws(()=>manifest(envelope(),'win'));
  assert.throws(()=>manifest(envelope(),'linux',trusted));
  for(const changes of [{size:0},{sha256:'abc'},{version:'1.0.0'},{kind:'wrong'}])assert.throws(()=>manifest(envelope(changes),'win',trusted));
  assert.throws(()=>manifest(envelope({platform:'ios',url:'https://apps.apple.com.other.invalid/'}),'ios',trusted));
});

test('stable title, tag, ten exact artifact names and local hashes must agree',()=>{
  const version=checkVersions();
  const assets=names.map((name,i)=>({id:i+1,name,state:'uploaded',size:10,digest:'sha256:'+'a'.repeat(64)}));
  const release={draft:false,prerelease:false,name:'LENLU DLP v'+version,tag_name:'v'+version,assets};
  const local=names.map(name=>({name,size:10,sha256:'a'.repeat(64)}));
  assert.equal(names.length,10);
  const expected=names.map(name=>'a'.repeat(64)+'  '+name+'\n').join('');
  assert.equal(checksums([...local].reverse()),expected);
  assert.throws(()=>checksums([...local,local[0]]));
  assert.throws(()=>checksums(local.slice(1)));
  const summary={id:11,name:'SHA256SUMS.txt',state:'uploaded',size:Buffer.byteLength(expected),
    digest:'sha256:'+createHash('sha256').update(expected).digest('hex')};
  assets.push(summary);
  const draft={...release,draft:true};
  verifyDraft(draft,local);
  assert.throws(()=>verifyDraft(release,local));
  assert.throws(()=>verifyDraft({...draft,assets:[]},local));
  assert.throws(()=>verifyDraft({...draft,prerelease:true},local));
  assert.throws(()=>verifyDraft({...draft,assets:assets.slice(1)},local));
  verifyRelease(release,local);
  verifyRelease(release);
  for(const invalid of [[],[summary,summary],[{...summary,id:1}],[{...summary,id:0}],[{...summary,id:undefined}],
    [{...summary,state:'pending'}],[{...summary,size:0}],
    [{...summary,digest:'sha256:'+'a'.repeat(64)}]]){
    assert.throws(()=>verifyRelease({...release,assets:[...assets.slice(0,-1),...invalid]}));
  }
  for(const invalid of [{draft:true},{name:'LENLU DLP v4.1.3'},{tag_name:'v4.5.2'},
    {assets:assets.slice(1)},{assets:[...assets,assets[0]]},{assets:[...assets,{name:'debug.apk'}]}]){
    assert.throws(()=>verifyRelease({...release,...invalid},local));
  }
  local[0].sha256='b'.repeat(64);
  assert.throws(()=>verifyRelease(release,local));
});

import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('published tag review uses the requested version without changing candidate checks',()=>{
  const tag='v4.6.0';
  const assets=names.map((name,i)=>({id:i+1,name:name.replace(checkVersions(),'4.6.0'),state:'uploaded',size:i+1,
    digest:'sha256:'+createHash('sha256').update(name).digest('hex')}));
  const sums=assets.map(a=>a.digest.slice(7)+'  '+a.name+'\n').join('');
  assets.push({id:11,name:'SHA256SUMS.txt',state:'uploaded',size:Buffer.byteLength(sums),
    digest:'sha256:'+createHash('sha256').update(sums).digest('hex')});
  const release={draft:false,prerelease:false,name:'LENLU DLP '+tag,tag_name:tag,assets:assets.reverse()};
  reviewTag(tag,release);
  assert.throws(()=>verifyRelease(release));
  assert.throws(()=>verifyDraft({...release,draft:true}));
  for(const bad of ['v4.06.0','v4.6.0/other','v4.5.2','4.6.0','v4.6.1','v4.6.0-rc1'])
    assert.throws(()=>reviewTag(bad,release));
  for(const change of [{draft:true},{prerelease:true},{name:'LENLU DLP v4.6.1'},{assets:[...assets,null]},
    {assets:assets.map((a,i)=>i===0?{...a,digest:'sha256:'+'0'.repeat(64)}:a)}])
    assert.throws(()=>reviewTag(tag,{...release,...change}));
});

test('a manual v4.6.0 review reports every missing record and cannot request withdrawal',t=>{
  const dir=mkdtempSync(join(tmpdir(),'release-history-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const output=join(dir,'output');
  writeFileSync(join(dir,'release.json'),JSON.stringify({tag_name:'v4.6.0',name:'LENLU DLP v4.6.0',
    draft:false,prerelease:false,assets:[]}));
  const run=spawnSync(process.execPath,['scripts/guard-release.mjs'],{encoding:'utf8',env:{
    RUNNER_TEMP:dir,GITHUB_EVENT_NAME:'workflow_dispatch',REVIEW_TAG:'v4.6.0',GITHUB_OUTPUT:output}});
  assert.equal(run.status,1);
  assert.match(run.stderr,/Missing 11 release files for v4\.6\.0/);
  for(const expected of [...names.map(name=>name.replace(checkVersions(),'4.6.0')),'SHA256SUMS.txt'])
    assert.ok(run.stderr.includes(expected));
  assert.equal(existsSync(output),false);
});

test('release automation only flags a fresh, unchanged, current stable publication', t=>{
  const dir=mkdtempSync(join(tmpdir(),'release-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const record={tag_name:'v'+checkVersions(),name:'LENLU DLP v'+checkVersions(),draft:false,prerelease:false,
    assets:[],id:1,updated_at:'2026-01-01T00:00:00Z'};
  const event=join(dir,'event.json');
  writeFileSync(event,JSON.stringify({action:'published',release:record}));
  const output=join(dir,'result');
  function run(changes,action='release'){
    writeFileSync(join(dir,'release.json'),JSON.stringify({...record,...changes}));
    const child=spawnSync(process.execPath,['scripts/guard-release.mjs'],{env:{...process.env,
      RUNNER_TEMP:dir,GITHUB_EVENT_NAME:action,GITHUB_EVENT_PATH:event,GITHUB_OUTPUT:output}});
    assert.equal(child.status,1);
  }
  for(const change of [{draft:true},{prerelease:true},{tag_name:'v4.6.0'},{updated_at:'changed'},{id:9},{assets:null}])run(change);
  run({draft:true},'workflow_dispatch');
  assert.equal(existsSync(output),false);
  run({});
  assert.equal(readFileSync(output,'utf8'),'incomplete=true\n');
});

test('missing Android inputs fail before signing and never print supplied values',{skip:process.platform==='win32'},()=>{
  const env={PATH:process.env.PATH,GITHUB_REF:'refs/tags/v'+checkVersions(),ANDROID_KEY_PASSWORD:'fixture-must-stay-private'};
  const run=spawnSync('bash',['scripts/sign-android.sh'],{env,encoding:'utf8'});
  assert.equal(run.status,1);
  assert.match(run.stderr,/Missing signing inputs: ANDROID_KEYSTORE_B64 ANDROID_STORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_SIGNER_SHA256/);
  assert.ok(!(run.stdout+run.stderr).includes(env.ANDROID_KEY_PASSWORD));
});

import {desktopChannel,verifiedUpdate} from '../scripts/update-metadata.mjs';
test('preview chooses a supported architecture and rejects noncanonical envelopes',()=>{
  assert.equal(desktopChannel('win32','x64'),'win');
  assert.equal(desktopChannel('darwin','arm64'),'macarm');
  assert.equal(desktopChannel('darwin','x64'),'macintel');
  assert.equal(desktopChannel('linux','x64'),'linux');
  assert.throws(()=>desktopChannel('linux','arm64'));
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
  function envelope(version){
    const payload=Buffer.from(JSON.stringify({kind:'lenlu-dlp-update-v1',platform:'linux',version,size:7,sha256:'0'.repeat(64)})).toString('base64url');
    return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
  }
  const next=envelope('5.0.0');
  assert.equal(verifiedUpdate(next,'linux',key).version,'5.0.0');
  assert.throws(()=>verifiedUpdate(envelope('5.00.0'),'linux',key));
  assert.throws(()=>verifiedUpdate({...next,signature:next.signature+'!'},'linux',key));
  assert.throws(()=>verifiedUpdate(next,'win',key));
});

import {predecessor} from '../scripts/release.mjs';
test('only the pinned platform release can be the predecessor of the next stable version',()=>{
  const latest=JSON.parse(readFileSync('scripts/previous-channel.json'));
  assert.equal(predecessor(latest),'v4.6.2');
  assert.equal(predecessor({tag_name:'v4.6.3'}),'v4.6.3');
  latest.assets[0].id++;
  assert.throws(()=>predecessor(latest));
});
