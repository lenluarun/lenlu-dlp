// Adapt the existing terminal to an application-owned, authenticated media engine.
// No network listener is used on either mobile platform.
const device = (() => {
  const el = id => document.getElementById(id);
  const mobile=location.hash!=='#desktop', ios=location.hash==='#ios';
  const pending=new Map(), alerts={complete:true,error:true,license:true,update:true,system:false};
  let serial=0, options={}, task={running:false,status:'idle'}, saved={}, update, boot, classic=false, automatic=false;
  const call=(action,data={})=>new Promise((resolve,reject)=>{
    const id=++serial;
    pending.set(id,{resolve,reject});
    parent.postMessage({id,action,data},'*');
  });
  addEventListener('message',event=>{
    if(event.source!==parent)return;
    const {kind,id,value,error,version,message}=event.data;
    if(kind==='exportWarning')showMessageModal('EXPORT','Saved to the app library. Check free space or choose the folder again to restore access.','warning');
    if(kind==='progress')progress(value);
    if(kind==='updateProgress')el('update-status-title').textContent=event.data.percent===100?'Verifying Windows publisher…':'Downloading update · '+event.data.percent+'%';
    if(kind==='updateFailed')el('update-status-title').textContent='Update service unavailable. Try again later.';
    if(kind==='update'){
      if(!version){
        update=null;
        el('btn-download-update').disabled=true;
        el('update-status-title').textContent='LENLU DLP is up to date.';
      }else offer(version,event.data.automatic);
    }
    if(kind==='reminder')notify('license',message);
    if(kind!=='response'||!pending.has(id))return;
    const p=pending.get(id);
    pending.delete(id);
    if(error)p.reject(Error(error));else p.resolve(value);
  });
  const persist=()=>{
    saved.alerts=alerts;
    return call('writeUI',{ui:saved}).catch(()=>showToast('Could not save preferences.','warn'));
  };
  const notify=(channel,message)=>{
    if(!alerts[channel])return;
    showToast(message,channel==='error'?'error':channel==='complete'?'ok':'info');
    if(alerts.system)call('notify',{message}).catch(()=>showToast('Check notification permission.','warn'));
  };
  function offer(v,staged=automatic) {
    if(!v)return;
    const changed=v!==update||automatic!==staged;
    automatic=!!staged;
    if(classic)el('btn-download-update').textContent=automatic?'INSTALL & RESTART':'OPEN OGD INSTALLER';
    update=v;
    el('update-latest-version').textContent=v;
    el('btn-download-update').disabled=false;
    el('update-status-title').textContent='Verified update available · '+v;
    el('update-status-notes').textContent=classic?(automatic?'Windows verified the publisher. Save your work before restarting.':'Use OGD to install the signed Classic edition before enabling automatic updates.'):ios?'Open the Apple distribution page.':mobile?'Confirm installation in Android.':'Save your work before restarting.';
    if(changed)notify('update','Update '+v+' available in Settings.');
  }
  async function checkUpdate(){
    el('update-status-title').textContent='Checking for updates…';
    try{
      const v=await call('latest');
      if(v){update=null;offer(v)}
      else el('update-status-title').textContent='LENLU DLP is up to date.';
    }catch(e){el('update-status-title').textContent='Update service unavailable. Try again later.'}
  }
  async function install(){
    if(task.running)return showToast('Finish the current job before updating.','warn');
    if(!update)return checkUpdate();
    if(!await showConfirmModal('UPDATE',classic&&!automatic?'Open OGD for the signed Windows Classic installer?':'Install LENLU DLP '+update+'?','info','Continue'))return;
    if(classic&&!automatic)return call('reinstall').catch(e=>showToast(e.message,'error'));
    call('update',classic?{version:update}:{}).catch(e=>showToast(e.message,'error'));
  }
  function showAlerts(){
    switchTab('tab-settings');
    el('notifications').scrollIntoView({block:'center',behavior:'smooth'});
  }
  async function configureUI(){
    saved=await call('readUI')||{};
    Object.assign(alerts,saved.alerts||{});
    for(const name of Object.keys(alerts)){
      const box=el('alert-'+name);
      box.checked=alerts[name];
      box.onchange=async()=>{
        if(name==='system' && box.checked && !(await call('permission').catch(()=>false))){
          box.checked=false;
          showToast('Allow notifications for LENLU DLP in system settings.','warn');
        }
        alerts[name]=box.checked;
        persist();
      };
    }
    el('alert-test').onclick=async()=>{
      showToast('Notification test · LENLU DLP','ok');
      if(alerts.system){
        if(await call('permission').catch(()=>false))call('notify',{message:'Notifications are enabled.'}).catch(()=>{});
        else showToast('Enable system notifications in Settings.','warn');
      }
    };
    el('manage-license').onclick=()=>call('account');
    document.querySelectorAll('.rail-btn').forEach((b,i)=>{b.dataset.short=['Home','Formats','Batch','Library','Settings'][i]});
    const prefs=['lenlu_dlp_theme','lenlu_custom_wallpaper','lenlu_wallpaper_blur'];
    for(const k of prefs)if(saved[k])localStorage.setItem(k,saved[k]);
    if(saved.lenlu_dlp_theme){
      applyThemeClass(saved.lenlu_dlp_theme);
      themeSelector.value=saved.lenlu_dlp_theme;
    }
    if(saved.lenlu_custom_wallpaper){
      document.querySelector('.scene').classList.add('has-custom-wallpaper');
      document.querySelector('.scene').style.setProperty('background-image','url("'+saved.lenlu_custom_wallpaper.replaceAll('"','%22')+'")');
      document.querySelector('.scene').style.setProperty('--wallpaper-blur',(Number(saved.lenlu_wallpaper_blur)||0)+'px');
    }
    let timeout;
    for(const event of ['change','input','click'])document.addEventListener(event,()=>{
      clearTimeout(timeout);
      timeout=setTimeout(()=>{
        if(!prefs.some(k=>(saved[k]||null)!==localStorage.getItem(k)))return;
        for(const k of prefs)saved[k]=localStorage.getItem(k);
        persist();
      },400);
    });
    document.addEventListener('keydown',e=>{
      if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.code==='KeyL'){e.preventDefault();call('account')}
    });
    document.addEventListener('click',e=>{
      const link=e.target.closest('a[href]');
      if(!link||!(/^(https?:|mailto:)/.test(link.getAttribute('href'))))return;
      e.preventDefault();
      call(link.href.includes('instagram.com')?'instagram':link.href.startsWith('mailto:')?'contact':'reinstall').catch(()=>{});
    });
    if(mobile){
      settingsDir.readOnly=true;
      settingsCookiesBrowser.closest('.form-group').hidden=true;
      const group=settingsCookies.closest('.form-group');
      group.querySelector('label').textContent='Cookies file · optional';
      settingsCookies.readOnly=true;
      settingsCookies.placeholder='No file selected';
      const picker=document.createElement('input');
      picker.type='file';
      picker.accept='.txt,text/plain';
      picker.hidden=true;
      const row=document.createElement('div');
      row.className='action-buttons';
      for(const [label,handler] of [['Import file',()=>picker.click()],['Remove',()=>saveCookies('')]]){
        const b=document.createElement('button');
        b.className='terminal-btn secondary';
        b.textContent=label;
        b.onclick=handler;
        row.append(b);
      }
      const hint=document.createElement('small');
      hint.textContent='Import your own Netscape cookies.txt for protected media. Stored privately on this device.';
      group.append(picker,row,hint);
      async function saveCookies(text){
        try{
          await call('cookies',{text});
          const settings={...options,cookiefile:text?'cookies.txt':null};
          await call('configure',{settings});
          currentSettings.default_options=options=settings;
          settingsCookies.value=settings.cookiefile||'';
          showToast(text?'Imported cookies.txt.':'Removed cookies.txt.','ok');
        }catch(e){showToast(e.message,'error')}
      }
      picker.onchange=async()=>{
        const file=picker.files[0];picker.value='';
        if(!file)return;
        try{
          if(file.size>1048576)throw Error('Choose a cookies.txt file under 1 MB.');
          const text=await file.text();
          if(!/^# (Netscape )?HTTP Cookie File/.test(text))throw Error('Choose a Netscape cookies.txt file.');
          await saveCookies(text);
        }catch(e){showToast(e.message,'error')}
      };
      const command=document.createElement('button');
      command.className='terminal-btn secondary';
      command.textContent='Command console';
      command.onclick=()=>{toggleMobileDrawer(false);setCommandDrawerOpen(true)};
      document.querySelector('.drawer-nav-list').append(command);

      btnSelectFolder.textContent=ios?'Export files':'Choose folder';
      settingsDir.closest('.form-group').querySelector('small').textContent='Downloads stay on this device. Use Share in the Library to export.';
      const resetFolder=el('btn-use-site-folder');
      resetFolder.hidden=ios;
      if(!ios){
        resetFolder.textContent='Use app storage';
        resetFolder.addEventListener('click',async e=>{
          e.preventDefault();e.stopImmediatePropagation();
          try {await call('clearFolder');settingsDir.value='App storage'}catch(err){showToast(err.message,'error')}
        },true);
        settingsDir.closest('.form-group').querySelector('small').textContent='A copy of each new download is saved in the chosen folder. The Library manages the app copy.';
        call('folderState').then(s=>{settingsDir.value=s||'App storage'}).catch(()=>{});
      }
      const camera=el('wallpaper-file-input');
      if(camera)camera.setAttribute('accept','image/*');
    }
    settingsDeployedUrl.closest('.form-group').hidden=true;
    el('settings-open-browser').parentNode.lastChild.textContent=mobile?'SHARE AFTER DOWNLOAD':'OPEN AFTER DOWNLOAD';
    el('btn-download-update').disabled=!update;
    el('btn-download-update').textContent=classic&&!automatic?'OPEN OGD INSTALLER':ios?'OPEN APP UPDATE':mobile?'INSTALL UPDATE':'INSTALL & RESTART';
    el('update-status-notes').textContent='Automatic checks run on launch and every six hours.';
    el('btn-open-release-page').textContent='OGD installer';
    el('btn-download-browser').textContent=mobile?'Download & share':'Download & export';
    el('btn-stop-batch').addEventListener('click',()=>cancel());
    el('btn-queue-stop').addEventListener('click',()=>cancel());
    const table=el('library-table-body');
    new MutationObserver(()=>{
      for(const row of table.querySelectorAll('tr[data-filename]')){
        if(row.querySelector('.file-export'))continue;
        const b=document.createElement('button');
        b.className='terminal-btn-compact file-export';
        b.textContent=mobile?'SHARE':'EXPORT';
        b.onclick=()=>share(row.dataset.filename);
        row.querySelector('.lib-actions').prepend(b);
      }
    }).observe(table,{childList:true});
    if(mobile)document.documentElement.classList.add('handheld');
  }
  async function startApp(){
    const start=await call('ready');
    classic=!!start.classic;
    automatic=!!start.automatic;
    localServerUrlInput.value=start.base;
    activeMode='local';
    setAppMode('local');
    apiBaseUrl=start.base;
    await configureUI();
    options=await call('settings');
    currentSettings={default_options:options,installed_version:'4.6.3'};
    syncInstalledVersionUI('4.6.3');
    populateSettingsTab();
    el('settings-open-browser').checked=!!options.open_browser;
    if(options.format && [...defaultPresetFormat.options].some(o=>o.value===options.format))defaultPresetFormat.value=options.format;
    settingsInitialized=true;
    setConnectionStatus('ONLINE','ok');
    matrixContainer.classList.add('hidden');
    logToTerminal('[system] Local media engine ready.','info');
    if(start.version)offer(start.version);
    if(['renew','grace'].includes(start.license))notify('license',start.license==='grace'?'License grace period · renew in Settings.':'Your license expires in less than two days.');
    await Promise.all([fetchLibrary(),fetchRealStats()]);
    return true;
  }
  function start(){return boot??=startApp().catch(e=>{boot=null;throw e})}
  function target(input){
    const s=String(input||'').trim();
    if(!s||s.length>8192||/[\r\n]/.test(s))throw Error('Enter one media URL or a search phrase.');
    if(/^https?:\/\//i.test(s))return s;
    if(s.includes('://'))throw Error('Only HTTP and HTTPS links are supported.');
    if(/^(?:(?:www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(s))return 'https://'+s;
    return 'ytsearch1:'+s;
  }
  function progress(raw){
    if(!task.running)return;
    const line=String(raw);
    if(line.includes('LENLU|')){
      const [id,n,t,estimate,speed,eta,elapsed]=line.split('LENLU|').at(-1).split('|');
      if(!/^\d+$/.test(n))return;
      const parts=task.parts??=Object.create(null);
      parts[id]={bytes:Number(n),total:Number(t)||Number(estimate)||null,estimated:!Number(t)&&!!Number(estimate)};
      const streams=Object.values(parts);
      const got=streams.reduce((a,b)=>a+b.bytes,0);
      const total=streams.every(p=>p.total)?streams.reduce((a,b)=>a+b.total,0):null;
      const approx=streams.some(p=>p.estimated);
      const size=total?(approx?'~':'')+formatBytes(total):'Unknown';
      Object.assign(task,{downloaded_bytes:got,total_bytes:total,estimated:approx,
        percent:total?Math.min(100,got*100/total):null,
        speed_str:Number(speed)>0?formatBytes(Number(speed))+'/s':'—',
        eta_str:/^\d+$/.test(eta)?eta+' s':'—',
        _size:formatBytes(got)+' / '+size});
      handleProgressUpdate(task);
      if(!total)progressPercent.textContent='—';
      if(queueRunning){const item=downloadQueue.find(x=>x.status==='running');if(item){item.progress=task.percent||0;renderQueue()}}
      const details=el('live-bytes');
      if(details)details.textContent=task._size+(total?' · '+formatBytes(Math.max(0,total-got))+' left':'')+
        (Number.isFinite(Number(elapsed))?' · '+Math.floor(Number(elapsed))+' s elapsed':'');
      return;
    }
    const value=typeof raw==='number'?raw:parseFloat((line.match(/([.\d]+)%/)||[])[1]);
    if(!Number.isFinite(value))return;
    const pct=Math.max(0,Math.min(value,100));
    if(pct===task.percent)return;
    Object.assign(task,{percent:pct,speed_str:line.match(/ at\s+(\S+)/)?.[1],eta_str:line.match(/ ETA\s+(\S+)/)?.[1],_size:line.match(/ of\s+~?\s*(\S+)/)?.[1]});
    handleProgressUpdate(task);
    if(queueRunning) {const item=downloadQueue.find(x=>x.status==='running');if(item){item.progress=pct;renderQueue()}}
    if(typeof raw==='string')logToTerminal(line,'debug');
  }
  function record(name,format,success,size=0){
    const stats=saved.stats??={recent:[]};
    const count=(k,n=1)=>{stats[k]=(stats[k]||0)+n};
    count('total_downloads');count(success?'successful_downloads':'failed_downloads');
    count('total_bytes_transferred',size);
    const type=/\.(mp3|wav|flac|m4a|opus|ogg|aac)$/i.test(name)?'audio':format==='best'?'best':format==='thumbnail'?'other':'video';
    count(type+'_count');
    stats.recent.unshift({title:name,format,success,size,speed:task.speed_str||'—'});
    stats.recent.length=Math.min(24,stats.recent.length);
    persist();
  }
  async function download(body){
    const url=target(body.url);
    let format=body.extract_audio?body.audio_format:body.format||options.format||'best';
    if(format.startsWith('stream:')){
      const id=format.slice(7);
      if(!/^[a-zA-Z0-9_.:-]{1,180}$/.test(id))throw Error('Unsupported stream ID.');
      format='b*[format_id='+id+']';
    }else if(format==='mp3-320'){
      format='mp3';
      body.audio_quality=320;
    }
    const task_id=String(++serial);
    task={running:true,task_id,status:'downloading',title:body.url,percent:0};
    handleProgressUpdate(task);
    let details=el('live-bytes');
    if(!details){details=document.createElement('div');details.id='live-bytes';progressSize.closest('.progress-container')?.append(details);if(!details.isConnected)progressSize.parentElement.after(details)}
    details.textContent='Preparing transfer…';
    const poll=mobile?null:setInterval(()=>call('progress').then(progress).catch(()=>{}),420);
    try{
      const name=await call('download',{...body,settings:options,url,format});
      const files=await call('library');
      const size=files.find(f=>f.name===name)?.size||0;
      details.textContent=size?'Saved · '+formatBytes(size):'Saved';
      record(name,format,true,size);
      task={...task,status:'success',running:false,title:name,size_bytes:size,percent:100};
      handleProgressUpdate(task);
      notify('complete','Saved '+name);
      if(body.direct_browser)await share(name);
      else if(options.open_browser)call('share',{name}).catch(e=>showToast(e.message,'warn'));
    }catch(error){
      const cancelled=task.cancelled;details.textContent=cancelled?'Cancelled':'Transfer failed';
      if(!cancelled)record(body.url,format,false);
      task={...task,running:false,status:cancelled?'cancelled':'error',message:error.message};
      handleProgressUpdate(task);
      if(!cancelled)notify('error',error.message);
    }finally {if(poll)clearInterval(poll)}
  }
  async function cancel(){
    if(!task.running)return;
    task.cancelled=true;
    await call('cancel');
  }
  const api=async(endpoint,{body,method}={})=>{
    try {
      const url=new URL(endpoint,'https://app.invalid');
      const data=body?JSON.parse(body):Object.fromEntries(url.searchParams);
      let value={};
      switch(url.pathname){
        case '/api/info':{
          value=await call('info',{url:target(data.url),settings:options});
          if(!value?.title)throw Error('No media found.');
          value.formats=(value.formats||[]).filter(f=>f&&!f.has_drm&&f.ext!=='mhtml'&&f.format_id!=null);
          for(const f of value.formats){
            f.type=f.vcodec==='none'?'audio':f.acodec==='none'?'video':'combined';
            f.resolution ||= f.height?f.height+'p':f.type==='audio'?'audio only':'—';
          }
          break;
        }
        case '/api/download':
          if(task.running)throw Error('A download is in progress. Add the next item to the queue.');
          target(data.url);
          download(data).catch(e=>{handleDownloadError(e.message);notify('error',e.message)});
          value={task_id:task.task_id};break;
        case '/api/task-status':value=task;break;
        case '/api/cancel':await cancel();break;
        case '/api/execute':{
          const match=/^lenlu-dlp -f (\S+) "([^"]+)"$/.exec(data.command);
          if(!match)throw Error('Type --help for supported media commands.');
          return api('/api/download',{body:JSON.stringify({format:match[1],url:match[2]})});
        }
        case '/api/library':value={folder:settingsDir.value,files:await call('library')};break;
        case '/api/library/clear_all':
          if(task.running)throw Error('Finish the current download first.');
          closePlayer();closeInlineLocalPlayer();
          for(const f of await call('library'))await call('remove',{name:f.name});
          break;
        case '/api/settings':
          if(method==='POST'){
            if(!data.outtmpl||data.outtmpl.startsWith('downloads/'))data.outtmpl=options.outtmpl;
            data.postprocessors=data.embedmetadata?[{key:'FFmpegMetadata'}]:[];
            await call('configure',{settings:data});
            options=currentSettings.default_options=data;
          }
          value={default_options:options};break;
        case '/api/select-download-folder':value={path:await call('folder')};break;
        case '/api/stats':value=saved.stats||{};break;
        case '/api/stats/reset':delete saved.stats;await persist();break;
        default:
          if(method==='DELETE'&&url.pathname.startsWith('/api/library/'))await call('remove',{name:decodeURIComponent(url.pathname.slice(13))});
          else throw Error('Unsupported command.');
      }
      return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
    }catch(e){return new Response(JSON.stringify({detail:e.message}),{status:400,headers:{'Content-Type':'application/json'}})}
  };
  async function share(name){
    if(mobile)return call('share',{name}).catch(e=>showToast(e.message,'error'));
    const a=document.createElement('a');a.href=apiBaseUrl+'/api/play/'+encodeURIComponent(name);a.download=name;a.click();
  }
  return {api,start,call,mobile,ios,alerts:showAlerts,checkUpdate,install,share,
    folder:async()=>{
      if(ios)return switchTab('tab-library');
      try{const path=await call('folder');if(path)settingsDir.value=path}
      catch(e){showToast(e.message,'error')}
    },
    play:name=>call('play',{name}).catch(e=>showToast(e.message,'error')),
    thumbnail:()=>{
      if(task.running)return showToast('Finish the current job first.','warn');
      if(!metaThumb.src.startsWith('https:'))return showToast('No thumbnail available.','warn');
      download({url:metaThumb.src,format:'thumbnail'});
    },
    exportLog:()=>call('exportLog',{text:el('terminal-feed').innerText.slice(-100000)}).catch(e=>showToast(e.message,'error')),
    clipboard:async()=>{try{return await(mobile?call('paste'):navigator.clipboard.readText())}catch{videoUrlInput.focus();showToast('Paste your link in the media field.','info')}}
  };
})();
