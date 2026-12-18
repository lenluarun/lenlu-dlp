import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, randomBytes } from '@noble/hashes/utils';
import { manager, publicKey } from './license.js';

const $ = id => document.getElementById(id);
const android = !!window.Lenlu;
const ios = !!window.webkit?.messageHandlers?.lenlu;

const pending = new Map();
let next = 0;
window.receive = (id,error,value) => {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  if (error) request.reject(Error(error));
  else request.resolve(value);
};
window.progress = value => { $('progress').value = value; };
function native(action, data={}) {
  return new Promise((resolve,reject)=>{
    const message={action,id:++next,...data};
    pending.set(next,{resolve,reject});
    if (android) window.Lenlu.send(JSON.stringify(message));
    else window.webkit.messageHandlers.lenlu.postMessage(message);
  });
}

const bytes = str => Uint8Array.from(atob(str.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
const encode = text=>new TextEncoder().encode(text);
const access = manager({
  platform:android?'android':'ios',terms:TERMS,
  read:async()=>JSON.parse(await native('read')),
  write:state=>native('store',{state:JSON.stringify(state)}),
  post:(route,body,token)=>native('post',{route,body:new URLSearchParams(body).toString(),token}),
  random:()=>bytesToHex(randomBytes(32)), hash:text=>bytesToHex(sha256(encode(text))),
  verify:(payload,sig)=>ed25519.verify(bytes(sig),encode(payload),bytes(publicKey).slice(-32))
});
const note = message => { $('message').textContent=message; };
const errorText = error => ({
  'OGD 400':'Check the code, username and email. Request a new code if it expired.',
  'OGD 401':'Check your username and email or create an account.',
  'OGD 403':'Key invalid, expired or already used. Contact ogd@lenlu.me for renewal.',
  'OGD 404':'DLP activation is unavailable on OGD. Please try again later.',
  'OGD 409':'Account already registered. Sign in to continue.',
  'OGD 429':'Please wait a minute before requesting another code.'
}[error.message] || error.message || 'Connection failed. Try again.');
let busy=false, enabled=false, checking=false, activeUrl, initialized=false;
function view(id) {
  for (const section of document.querySelectorAll('section')) section.hidden=section.id!==id;
  $('account').hidden=id!=='home';
  $('library').hidden=id!=='home';
  window.scrollTo(0,0);
}
function signIn(step='request') {
  view('signin');
  for (const name of ['request','code','key']) $(name).hidden=name!==step;
  $('again').hidden=step==='request';
  $('hint').textContent=step==='key'?'Use the key emailed after verification or your OGD renewal key. If expired, contact ogd@lenlu.me.':
    'Your first activation starts a 10-day term. Reinstalling keeps the original expiry.';

}
async function check(action='check',data={},background=false) {
  if (checking) return;
  checking=true;
  try {
    const state=await access.run(action,data);
    if (!background) note('');
    if (state.step) return signIn(state.step);
    enabled=state.usable;
    if (!state.accepted) return view('agreement');
    if (!enabled) return signIn();
    $('expiry').textContent='Valid through '+new Date(state.expiresAt).toLocaleString()+' · Verified online';
    if (background) return;
    view('home');
    if (!initialized) {
      note('Preparing the media engine…');
      await native('init');
      initialized=true;
      note('');
    }
    if (state.reminder) note($('expiry').textContent);
    await library();
  } catch (error) {
    if (action==='check'||action==='accept') {
      enabled=false;
      if (busy) native('cancel').catch(()=>{});
      signIn();
    }
    note(errorText(error));
  } finally { checking=false; }
}
$('terms').textContent=TERMS;
$('agreed').onchange=()=>{ $('accept').disabled=!$('agreed').checked; };
$('accept').onclick=()=>check('accept',{agreed:$('agreed').checked});
$('retry').onclick=()=>check();
$('again').onclick=()=>signIn();
$('register').onclick=()=>{
  $('new').hidden=!$('new').hidden;
  $('name').required=!$('new').hidden;
  $('register').textContent=$('new').hidden?'Create an OGD account':'Use an existing account';
};
for (const [form,action,values] of [
  ['request','request',()=>({username:$('username').value.trim(),email:$('email').value.trim(),name:$('new').hidden?'':$('name').value.trim()})],
  ['code','activate',()=>({code:$('otp').value.trim()})],
  ['key','renew',()=>({key:$('license').value.trim()})]
]) $(form).onsubmit=async event=>{
  event.preventDefault();
  const button=$(form).querySelector('button');
  button.disabled=true;
  note('Contacting OGD…');
  await check(action,values());
  button.disabled=false;
  $('otp').value=$('license').value='';
};
$('account').onclick=()=>view('details');
$('review').onclick=()=>view('agreement');
$('renew').onclick=()=>signIn();
$('back').onclick=()=>check();

async function library() {
  const files=await native('library');
  $('files').replaceChildren();
  if (!files.length) $('files').textContent='No saved files yet.';
  for (const file of files) {
    const row=document.createElement('div'), button=document.createElement('button');
    row.className='file';
    row.textContent=file.name+' · '+(file.size/1048576).toFixed(2)+' MB';
    button.className='subtle';
    button.textContent='Save or share';
    button.onclick=()=>native('share',{name:file.name}).catch(e=>note(errorText(e)));
    row.append(button);
    $('files').append(row);
  }
}
async function job(label,work) {
  if (busy || !enabled) return;
  if (!access.status().usable) { await check(); if (!access.status().usable) return; }
  busy=true;
  $('activity').textContent=label;
  $('progress').removeAttribute('value');
  $('task').hidden=false;
  $('fetch').disabled=$('download').disabled=$('url').disabled=true;
  note('');
  try { await work(); }
  catch (e) { note(errorText(e)); }
  finally {
    $('task').hidden=true;
    $('fetch').disabled=$('download').disabled=$('url').disabled=false;
    busy=false;
  }
}
$('url').oninput=()=>{ $('result').hidden=true; };
$('lookup').onsubmit=event=>{
  event.preventDefault();
  job('Fetching formats…',async()=>{
    $('result').hidden=true;
    const value=$('url').value.trim();
    if (!value || /^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) throw Error('Enter a media link or search phrase.');
    const target=/^https?:\/\//i.test(value)?value:/^(?:(?:www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(value)?'https://'+value:'ytsearch1:'+value;
    const info=await native('info',{url:target});
    activeUrl=info.webpage_url?.startsWith('http')?info.webpage_url:target;
    $('title').textContent=info.title || 'Media';
    $('author').textContent=[info.uploader,info.duration && Math.round(info.duration)+' seconds'].filter(Boolean).join(' · ');
    $('image').hidden=!info.thumbnail?.startsWith('https://');
    if (!$('image').hidden) $('image').src=info.thumbnail;
    const select=$('format');
    select.replaceChildren(new Option(ios?'Best single stream':'Best available','best'), new Option('Best audio','bestaudio'));
    if (android) select.add(new Option('MP3 audio','mp3'));
    for (const f of [...(info.formats||[])].reverse()) {
      if (!/^[A-Za-z0-9_.-]+$/.test(f.format_id||'') || f.ext==='mhtml' || f.has_drm) continue;
      const size=f.filesize||f.filesize_approx;
      const kind=f.vcodec==='none'?'audio':f.acodec==='none'?'video only':'';
      select.add(new Option([f.ext,f.height?f.height+'p':f.abr?Math.round(f.abr)+' kbps':'',kind,size?(size/1048576).toFixed(1)+' MB':''].filter(Boolean).join(' · '),f.format_id));
    }
    $('result').hidden=false;
  });
};
$('download').onclick=()=>job('Downloading…',async()=>{
  const name=await native('download',{url:activeUrl,format:$('format').value});
  note('Saved '+name);
  await library();
  $('library').scrollIntoView({behavior:'smooth'});
});
$('cancel').onclick=()=>native('cancel').catch(e=>note(errorText(e)));
for(const event of ['online','focus','pageshow']) window.addEventListener(event,()=>{if(enabled) check('check',{},true);});
setInterval(()=>{if(enabled) check('check',{},true);},5*60000);
check();

// Only a signed manifest for this platform can offer an update. Android's
// package installer also checks the signing identity against the installed app.
async function checkUpdate() {
  try {
    const {payload,signature}=JSON.parse(await native('latest'));
    if (!ed25519.verify(bytes(signature),encode(payload),bytes(publicKey).slice(-32))) return;
    const release=JSON.parse(new TextDecoder().decode(bytes(payload)));
    if (release.kind!=='lenlu-dlp-update-v1' || release.platform!==(android?'android':'ios')) return;
    if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(release.version)) return;
    const rank=v=>v.split('.').reduce((n,x)=>n*100000+Number(x),0);
    if (rank(release.version)<=rank('4.6.0')) return;
    const update=$('update');
    update.hidden=false;
    update.textContent='Update to '+release.version;
    if (android) {
      native('stage',release).then(ready=>{
        if (ready) update.textContent='Install verified update '+release.version;
      }).catch(()=>{}); // Allow foreground retry even when prefetch is unavailable.
    }
    update.onclick=async()=>{
      if (busy) return note('Finish the current download before updating.');
      if (ios) return native('update',{url:release.url}).catch(e=>note(errorText(e)));
      update.disabled=true;
      note('Downloading and verifying the update…');
      try { await native('update',release); note('Confirm the installation in Android.'); }
      catch(e){note(errorText(e));}
      finally{update.disabled=false;}
    };
  } catch { /* The update service must never block an app launch. */ }
}
checkUpdate();
setInterval(checkUpdate,6*3600000);
