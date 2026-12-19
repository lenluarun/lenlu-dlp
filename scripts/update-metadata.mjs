import {createPublicKey,verify} from 'node:crypto';
import {publicKey} from '../mobile/src/license.js';
import {appleDestination} from '../mobile/src/updates.js';

export function desktopChannel(os,arch){
  if(os==='darwin'&&arch==='arm64')return 'macarm';
  if(os==='darwin'&&arch==='x64')return 'macintel';
  if(os==='linux'&&arch==='x64')return 'linux';
  if(os==='win32'&&arch==='x64')return 'win';
  throw Error('Unsupported platform');
}

export function verifiedUpdate({payload,signature},platform,key=publicKey){
  if(typeof payload!=='string'||payload.length>=8192||typeof signature!=='string'||
    !/^[A-Za-z0-9_-]+$/.test(payload)||!/^[A-Za-z0-9_-]{86}$/.test(signature))throw Error('Malformed envelope');
  const signer=createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'});
  const bytes=Buffer.from(signature,'base64url');
  if(signer.asymmetricKeyType!=='ed25519'||bytes.toString('base64url')!==signature||
    !verify(null,Buffer.from(payload),signer,bytes))throw Error('Invalid signature');
  const data=JSON.parse(Buffer.from(payload,'base64url'));
  if(data.kind!=='lenlu-dlp-update-v1'||data.platform!==platform||typeof data.version!=='string'||
    !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(data.version))throw Error('Incorrect product, platform or version');
  if(platform==='ios'){
    if(!appleDestination(data.url))throw Error('Unexpected Apple destination');
  }else if(!['win','linux','macarm','macintel','android'].includes(platform)||
    !Number.isSafeInteger(data.size)||data.size<=0||data.size>2147483647||
    typeof data.sha256!=='string'||!/^[0-9a-f]{64}$/.test(data.sha256))throw Error('Invalid platform, size or hash');
  return data;
}
