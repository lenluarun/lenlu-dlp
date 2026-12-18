import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {nextVersion,manifest,checkVersions} from '../scripts/release.mjs';

test('version planning is numeric and build metadata agrees',()=>{
  assert.equal(nextVersion('v4.5.2'),'4.6.0');
  assert.equal(nextVersion('v4.9.9','patch'),'4.9.10');
  assert.equal(nextVersion('v4.9.9','major'),'5.0.0');
  assert.throws(()=>nextVersion('v4.6.0-rc1'));
  assert.throws(()=>nextVersion('v4.6'));
  assert.ok(checkVersions());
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
