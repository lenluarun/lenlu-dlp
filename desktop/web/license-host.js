'use strict';
// The Rust process retains the installation ID, credential, OTP challenge and signed receipt.
const key=location.hash.slice(1)||sessionStorage.getItem('lenlu.session');
sessionStorage.setItem('lenlu.session',key);
history.replaceState(null,'','/');
async function call(action,data={}) {
  const response=await fetch('/invoke',{method:'POST',headers:{'X-Lenlu-Session':key,'Content-Type':'application/json'},
    body:JSON.stringify({...data,action})});
  if(!response.ok) throw Error('Session unavailable. Restart LENLU DLP.');
  const result=await response.json();
  if(result.error)throw Error(result.error);
  return result.value;
}
let state, render, paste, terminal, checking=false, timer, lastAlert;
const send=msg=>terminal?.contentWindow?.postMessage(msg,location.origin);
function focusLicense(){
  if(terminal) terminal.hidden=true;
  document.body.classList.remove('running');
  if(state)render(state);
}
let classicUpdate, pendingCheck;
async function checkClassic(){
  if(!state?.usable)return;
  if(pendingCheck)return pendingCheck;
  const frame=terminal;
  const poll=setInterval(async()=>{
    if(frame!==terminal||!state?.usable)return;
    const percent=await call('updateProgress').catch(()=>0);
    if(pendingCheck&&percent>0&&frame===terminal)send({kind:'updateProgress',percent});
  },1000);
  pendingCheck=call('latest').then(result=>{
    if(!state?.usable||frame!==terminal)return;
    classicUpdate=result;
    send({kind:'update',...result});
    return result.version;
  }).catch(error=>{
    if(frame===terminal)send({kind:'updateFailed'});
    throw error;
  }).finally(()=>{clearInterval(poll);pendingCheck=null});
  return pendingCheck;
}
setInterval(()=>checkClassic().catch(()=>{}),6*3600000);
function continueApp(){
  if(!state?.usable)return;
  if(!terminal){
    terminal=document.createElement('iframe');
    terminal.id='terminal';
    terminal.title='LENLU DLP';
    terminal.src='/'+key+'/terminal.html#desktop';
    terminal.onload=()=>checkClassic().catch(()=>{});
    document.body.append(terminal);
  }
  terminal.hidden=false;
  document.body.classList.add('running');
  terminal.focus();
}
async function licenseAction(op='check',value) {
  if(checking)return;
  checking=true;
  clearTimeout(timer);
  if(state)render({...state,busy:true});
  const unlocked=state?.usable;
  try{
    state=await call('license',{op,value});
    render(state);
    if(!state.usable) {
      if(terminal) {terminal.remove();terminal=null;classicUpdate=null}
      focusLicense();
    } else {
      if(!unlocked)continueApp();
      if(['grace','renew'].includes(state.status)){
        const id=state.status+state.expiresAt;
        if(id!==lastAlert){ lastAlert=id;send({kind:'reminder',message:state.status==='grace'?'Your license is in its grace period.':'Your license expires in less than two days.'}); }
      }
    }
  }catch(error){
    if (state) render({...state,busy:false});
    focusLicense();
    document.querySelector('#info').textContent=error.message;
  } finally {
    checking=false;
    if(state?.terms.accepted && !state.awaitingCode)timer=setTimeout(()=>licenseAction(),Math.max(1000,state.nextCheck || (state.status==='offline'?30000:300000)));
  }
}

window.ogd={
  pasted(fn){paste=fn},
  status(fn){render=fn;licenseAction();},
  async action(op,value){
    if(op==='close' && state?.usable)return continueApp();
    if(op==='close'||op==='decline')return call('quit');
    if(op==='contact'||op==='reinstall')return call(op);
    if(op==='paste'){
      const text=(await navigator.clipboard.readText().catch(()=>'')).trim();
      return paste(/^OGD-[0-9A-F-]{44}$/i.test(text)?text:'');
    }
    return licenseAction(op,value);
  }
};
const commands=new Set(['settings','configure','folder','info','download','cancel','progress','remove','library','share','update','instagram','contact','reinstall','readUI','writeUI']);
window.addEventListener('message',async event=>{
  if(event.source!==terminal?.contentWindow || event.origin!==location.origin || !state?.usable)return;
  const {id,action,data}=event.data;
  try{
    let value;
    if(action==='account'){focusLicense();value=true}
    else if(action==='ready')value={base:'/'+key,...classicUpdate,license:state.status,classic:true};
    else if(action==='latest')value=await checkClassic();
    else if(action==='permission')value='Notification' in window && (await Notification.requestPermission())==='granted';
    else if(action==='notify'){
      if('Notification' in window && Notification.permission==='granted')new Notification('LENLU DLP',{body:data.message,icon:'logo.png'});
      value=true;
    }else if(commands.has(action))value=await call(action,data);
    else throw Error('Unknown action.');
    send({kind:'response',id,value});
  }catch(e){send({kind:'response',id,error:e.message})}
});
window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.code==='KeyL')focusLicense()});
window.addEventListener('online',()=>{if(state?.usable)licenseAction()});
