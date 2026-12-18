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
let frame,release;
const send=message=>frame?.contentWindow?.postMessage(message,'*');
window.progress=value=>send({kind:'progress',value});
function lock(){
  frame?.remove();frame=null;
  if(busy)native('cancel').catch(()=>{});
  enabled=false;
}
function native(action, data={}) {
  return new Promise((resolve,reject)=>{
    const message={...data,action,id:++next};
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
let busy=false, enabled=false, checking=false, initialized=false;
function view(id) {
  for (const section of document.querySelectorAll('section')) section.hidden=section.id!==id;
  if(frame)frame.hidden=id!=='home';
  document.body.classList.toggle('running',id==='home');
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
    if (!enabled) {lock();return signIn();}
    $('expiry').textContent='Valid through '+new Date(state.expiresAt).toLocaleString()+' · Verified online';
    if (background) return;
    if (!initialized) {
      note('Preparing the media engine…');
      await native('init');
      initialized=true;
    }
    if(!frame){
      frame=document.createElement('iframe');
      frame.title='LENLU DLP';
      frame.id='terminal';
      frame.src='terminal.html#'+(ios?'ios':'android');
      document.body.append(frame);
    }
    view('home');
    note('');
  } catch (error) {
    if (action==='check'||action==='accept') {
      lock();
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

$('review').onclick=()=>view('agreement');
$('renew').onclick=()=>signIn();
$('back').onclick=()=>check();

const actions=new Set(['cookies','info','download','cancel','remove','library','share','play','notify','permission','paste','exportLog','instagram','contact','reinstall']);
const get=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))||fallback}catch{return fallback}};
window.addEventListener('message',async event=>{
  if(!frame||event.source!==frame.contentWindow||!enabled)return;
  const {id,action,data={}}=event.data;
  try{
    if(!access.status().usable && action!=='cancel'){
      await check('check',{},true);
      if(!access.status().usable)throw Error('Recheck your license.');
    }
    let value=true;
    switch(action){
      case 'ready':value={base:android?'https://appassets.androidplatform.net':'',version:release?.version,license:access.status().reminder?'renew':'active'};break;
      case 'account':view('details');break;
      case 'latest':value=await checkUpdate(true);break;
      case 'update':
        if(busy||!release)throw Error('Finish the current job and check for updates.');
        value=await native('update',release);
        break;
      case 'readUI':value=get('ui',{});break;
      case 'writeUI':localStorage.setItem('ui',JSON.stringify(data.ui));break;
      case 'settings':value=get('prefs',{outtmpl:'Downloads/%(title)s.%(ext)s',format:'best'});break;
      case 'configure':localStorage.setItem('prefs',JSON.stringify(data.settings));break;
      default:
        if(!actions.has(action))throw Error('Unsupported action.');
        const work=action==='download'||action==='info';
        if((work||action==='cookies')&&busy)throw Error('Wait for the active task to finish.');
        if(work)busy=true;
        try{value=await native(action,data)}
        finally{if(work)busy=false}
    }
    send({kind:'response',id,value});
  }catch(e){send({kind:'response',id,error:e.message})}
});
for(const event of ['online','focus','pageshow']) window.addEventListener(event,()=>{if(enabled) check('check',{},true);});
setInterval(()=>{if(enabled) check('check',{},true);},5*60000);
check();

// Only a signed manifest for this platform can offer an update. Android's
// package installer also checks the signing identity against the installed app.
async function checkUpdate(manual=false) {
  try {
    const {payload,signature}=JSON.parse(await native('latest'));
    if (!ed25519.verify(bytes(signature),encode(payload),bytes(publicKey).slice(-32))) return;
    const candidate=JSON.parse(new TextDecoder().decode(bytes(payload)));
    if (candidate.kind!=='lenlu-dlp-update-v1' || candidate.platform!==(android?'android':'ios')) return;
    if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(candidate.version)) return;
    const rank=v=>v.split('.').reduce((n,x)=>n*100000+Number(x),0);
    if (rank(candidate.version)<=rank('4.6.0')) return;
    release=candidate;
    if(!manual)send({kind:'update',version:release.version});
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
    return release.version;
  } catch { if(manual)throw Error("Update service unavailable."); }
}
checkUpdate();
setInterval(checkUpdate,6*3600000);
