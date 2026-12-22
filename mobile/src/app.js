import { validateUpdate } from './updates.js';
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
window.exportWarning=()=>send({kind:'exportWarning'});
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
  'OGD 401':'Check your username and password, or set a password for an older account.',
  'OGD 403':'Key invalid, expired or already used. Contact lenlugroups@gmail.com for renewal.',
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
  $('hint').textContent=step==='key'?'Use the key emailed after verification or your OGD renewal key. If expired, contact lenlugroups@gmail.com.':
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
    // Android loads Python and FFmpeg in MediaEngine.execute on first use.
    if (ios && !initialized) {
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
let operation='password';
function mode(value) {
  operation=value;
  const signup=value==='request',reset=value==='reset';
  $('new').hidden=$('mail').hidden=$('confirm-row').hidden=!signup;
  $('name').required=$('email').required=$('confirm').required=signup;
  $('identity-title').textContent=signup?'Username':'Username or email';
  $('password-row').hidden=reset;
  $('password').required=!reset;
  $('password').minLength=signup?12:1;
  $('password').autocomplete=signup?'new-password':'current-password';
  $('password').placeholder=signup?'At least 12 characters':'';
  $('register').textContent=signup||reset?'Back to sign in':'Create an OGD account';
  $('reset').hidden=signup||reset;
  $('submit-request').textContent=signup||reset?'Send verification code':'Sign in';
  $('setup').hidden=!reset;
  $('replacement').required=$('repeat').required=reset;
  for(const key of ['password','confirm','replacement','repeat','license','otp'])$(key).value='';
  note('');
}
$('register').onclick=()=>mode(operation==='password'?'request':'password');
$('reset').onclick=()=>mode('reset');
$('again').onclick=()=>{mode('password');signIn()};
$('logout').onclick=async()=>{lock();mode('password');await check('logout')};
for(const form of ['request','code','key']) $(form).onsubmit=async event=>{
  event.preventDefault();
  const action=form==='request'?operation:form==='code'?'activate':'renew';
  const button=$(form).querySelector('button');
  const data=form==='request'?{username:$('username').value.trim(),password:$('password').value,
    name:$('name').value.trim(),email:$('email').value.trim()}:form==='code'?
    {code:$('otp').value.trim(),password:$('replacement').value}:{key:$('license').value.trim()};
  if((action==='request'&&data.password!==$('confirm').value)||(action==='activate'&&operation==='reset'&&data.password!==$('repeat').value)){
    note('Passwords must match.');return;
  }
  button.disabled=true;
  note('Contacting OGD…');
  for(const key of ['password','confirm','replacement','repeat','license','otp'])$(key).value='';
  try {await check(action,data)} finally{button.disabled=false}
};

$('review').onclick=()=>view('agreement');
$('renew').onclick=()=>{mode('password');signIn()};
$('back').onclick=()=>check();

// Return true while navigating inside the app. Only the native shell can minimize it.
window.handleBack=()=>{
  if(checking)return true;
  if(!$('signin').hidden && ($('request').hidden || operation!=='password')){
    $('again').click();
    return true;
  }
  if(frame && enabled && access.status().usable){
    if(frame.hidden){view('home');return true;}
    const ui=frame.contentWindow, doc=ui.document;
    if(doc.querySelector('#message-modal:not(.hidden)'))ui.hideMessageModal();
    else if(doc.querySelector('#mobile-slider-drawer.open'))ui.toggleMobileDrawer(false);
    else if(doc.querySelector('.command-drawer.is-open'))ui.setCommandDrawerOpen(false);
    else if(doc.querySelector('.tab-panel.active:not(#tab-download)'))ui.switchTab('tab-download');
    else return false;
    return true;
  }
  return false;
};

const actions=new Set(['folder','folderState','clearFolder','cookies','info','download','cancel','remove','library','share','play','notify','permission','paste','exportLog','instagram','contact','reinstall']);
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
window.updateProgress=(version,percent)=>{
  if(version===release?.version) $('update').textContent=percent===100?'Verifying update…':'Downloading update '+percent+'%';
};
async function checkUpdate(manual=false) {
  try {
    const {payload,signature}=JSON.parse(await native('latest'));
    if (typeof payload!=='string'||payload.length>8192||!ed25519.verify(bytes(signature),encode(payload),bytes(publicKey).slice(-32))) throw Error('Invalid signature.');
    const candidate=JSON.parse(new TextDecoder().decode(bytes(payload)));
    if (!validateUpdate(candidate,android?'android':'ios',await native('installedVersion'))) {
      release=undefined;
      $('update').hidden=true;
      return;
    }
    release=candidate;
    if(!manual)send({kind:'update',version:release.version});
    const update=$('update');
    update.hidden=false;
    update.textContent='Update to '+release.version;
    if (android) {
      native('stage',release).then(ready=>{
        if (ready && candidate===release) update.textContent='Install verified update '+release.version;
      }).catch(()=>{if(candidate===release)update.textContent='Retry update '+candidate.version;});
    }
    update.onclick=async()=>{
      if (busy) return note('Finish the current download before updating.');
      if (ios) return native('update',{url:release.url}).catch(e=>note(errorText(e)));
      update.disabled=true;
      note('Downloading and verifying the update…');
      try { await native('update',release); note('Confirm the installation in Android.'); }
      catch(e){note(errorText(e));}
      finally{update.disabled=false;if(candidate===release)update.textContent='Update to '+candidate.version;}
    };
    return release.version;
  } catch { if(manual)throw Error("Update service unavailable."); }
}
checkUpdate();
setInterval(checkUpdate,6*3600000);
