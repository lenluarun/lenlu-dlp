import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, createHash, randomBytes, sign, verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {manager} from '../mobile/src/license.js';

test('server and embedded scripts parse',()=>{
  execFileSync(process.execPath,['--check','server.mjs']);
  for(const file of ['app/gui/local_host.html','app/gui/index.html']){
    const source=readFileSync(file,'utf8');
    for(const [,script] of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) new Function(script);
  }
});

for (const platform of ['android','ios']) test(platform+' requires consent, login, key and a current signed receipt',async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const hash=s=>createHash('sha256').update(s).digest('hex');
  const random=()=>randomBytes(32).toString('hex');
  const key='OGD-'+Array(5).fill('ABCDEF01').join('-');
  const now=Date.now(), hour=3600000;
  const grant=random(), device=random();
  let state={},mode='ok';
  const client=manager({platform,terms:'test',hash,random,
    read:async()=>structuredClone(state), write:async s=>{state=structuredClone(s)},
    verify:(p,s)=>verify(null,Buffer.from(p),publicKey,Buffer.from(s,'base64url')),
    post:async(route,body,token)=>{
      if(route==='request') {
        if(body.action==='password') {
          assert.equal(body.password,'local-test-only');
          return grant;
        }
        return random();
      }
      if(route==='verify') return grant;
      if(route==='renew'){assert.equal(token,grant);assert.equal(body.code,key);return device}
      assert.equal(route,'license');
      assert.equal(token,device);
      if(mode==='offline')throw Error('offline');
      const payload=Buffer.from(JSON.stringify({
        v:1,app:'dlp',platform,installation:body.installation,nonce:mode==='replayed'?random():body.nonce,
        credential:hash(token),status:mode==='revoked'?'revoked':'active',
        checkedAt:now,expiresAt:now+hour,graceUntil:now+31*hour
      })).toString('base64url');
      const signature=sign(null,Buffer.from(payload),privateKey).toString('base64url');
      return JSON.stringify({payload:mode==='tampered'?payload+'x':payload,signature});
    }
  });
  assert.equal((await client.run()).accepted,false);
  await client.run('accept',{agreed:true});
  await assert.rejects(client.run('renew',{key}),/Verify your account/);
  assert.equal((await client.run('request',{username:'test',email:'test@example.invalid'})).step,'code');
  assert.equal((await client.run('activate',{code:'123456'})).step,'key');
  assert.equal(client.status().usable,false);
  assert.equal((await client.run('renew',{key})).usable,true);
  await client.run('logout');
  assert.equal(state.token,undefined);
  assert.equal(client.status().usable,false);
  assert.equal((await client.run('password',{username:'test',password:'local-test-only'})).step,'key');
  assert.equal((await client.run('renew',{key})).usable,true);
  assert.ok(!JSON.stringify(state).includes('local-test-only'));
  await client.run('logout');
  assert.equal((await client.run('reset',{username:'test'})).step,'code');
  await assert.rejects(client.run('activate',{code:'12',password:'local-test-only'}),/six-digit/);
  assert.equal((await client.run('activate',{code:'123456',password:'local-test-only'})).step,'key');
  assert.equal((await client.run('renew',{key})).usable,true);
  for(mode of ['offline','replayed','tampered','revoked']){
    await assert.rejects(client.run());
    assert.equal(client.status().usable,false);
  }
});

import {isNewer,validateUpdate} from '../mobile/src/updates.js';
test('installed package version, platform, digest and Apple distribution checks',()=>{
  assert.ok(isNewer('4.10.0','4.9.99'));
  assert.ok(!isNewer('4.6.0','4.6.0'));
  assert.ok(!isNewer('4.6.0','5.0.0'));
  for(const value of ['4.06.0','v4.6.0','4.6','4.6.0-beta',null])assert.throws(()=>isNewer('4.7.0',value));
  const release={platform:'android',kind:'lenlu-dlp-update-v1',version:'4.7.0',sha256:'a'.repeat(64),size:127};
  const check=extra=>validateUpdate({...release,...extra},'android','4.6.0');
  assert.ok(check({}));
  for(const bad of [{size:-1},{size:2**31},{sha256:''},{platform:'ios'},{kind:'other'}])assert.throws(()=>check(bad));
  const apple=url=>validateUpdate({...release,platform:'ios',url},'ios','4.6.0');
  assert.ok(apple('https://testflight.apple.com/join/example'));
  assert.ok(apple('https://apps.apple.com/us/app/example/id123456?mt=8'));
  for(const url of ['https://apps.apple.com.fake.invalid/app','https://testflight.apple.com/join/',
    'https://apps.apple.com/','https://user@apps.apple.com/app/id1234','https://apps.apple.com:8443/app/id1234'])
    assert.throws(()=>apple(url));
});
