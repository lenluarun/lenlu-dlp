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
