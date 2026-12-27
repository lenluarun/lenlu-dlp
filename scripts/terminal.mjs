import fs from 'node:fs';
import path from 'node:path';

// The desktop and phone builds use the same markup, themes, tabs and handlers
// as the browser interface. Replace only the browser's transport and installer.
export function terminal(root) {
  const to=path.join(root,'terminal');
  fs.mkdirSync(to,{recursive:true});
  let html=fs.readFileSync('app/gui/local_host.html','utf8').replace(/\r\n?/g,'\n');
  function replace(from,to) {
    if (!html.includes(from))throw Error('Missing terminal source: '+from);
    html=html.replace(from,()=>to);
  }
  function section(start,end,code){
    const i=html.indexOf(start),j=html.indexOf(end,i+start.length);
    if (i<0||j<0)throw Error('Missing terminal boundary: '+start);
    html=html.slice(0,i)+code+'\n'+html.slice(j);
  }
  for(const name of ['dm-sans','jetbrains-mono']){
    const font=name+'-latin-wght-normal.woff2';
    fs.copyFileSync('node_modules/@fontsource-variable/'+name+'/files/'+font,path.join(to,font));
    fs.copyFileSync('node_modules/@fontsource-variable/'+name+'/LICENSE',path.join(to,name+'-LICENSE.txt'));
  }
  fs.cpSync('public/assets/aistudio',path.join(to,'assets/aistudio'),{recursive:true});
  fs.copyFileSync('landing/brand/lenlu-groups-lockup-mono.svg',path.join(to,'assets/lenlu-groups-lockup-mono.svg'));
  fs.copyFileSync('terminal/bridge.js',path.join(to,'bridge.js'));
  fs.copyFileSync('terminal/layout.css',path.join(to,'layout.css'));
  section('<link rel="preconnect"','<style>',`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; media-src 'self' blob: lenlumedia:; frame-src 'none'; form-action 'none'; base-uri 'none'">`);
  html=html.replaceAll('/assets/','terminal/assets/');
  // Add the batch controls only to the packaged application, keeping the site intact.
  const batchField = html.indexOf('<textarea id="batch-url-input"');
  const afterBatch = html.indexOf('</textarea>', batchField);
  if (batchField < 0 || afterBatch < 0) throw Error('Batch field missing');
  const at = afterBatch + '</textarea>'.length;
  html = html.slice(0, at) + `
    <div class="batch-review">
      <output id="batch-summary" aria-live="polite"></output>
      <label><input id="batch-unique" type="checkbox"> Skip duplicate lines</label>
    </div>` + html.slice(at);
  replace('function initBatch() {', `function batchLines(raw) {
    const lines = raw.split(/\\r?\\n/).map(line => line.trim()).filter(Boolean);
    const unique = [...new Set(lines)];
    const skip = document.getElementById("batch-unique").checked;
    const selected = skip ? unique : lines;
    document.getElementById("batch-summary").textContent =
      selected.length + " to run · " + (lines.length - unique.length) + " repeated";
    return selected;
  }
  function initBatch() {
    const review = () => batchLines(document.getElementById("batch-url-input").value);
    document.getElementById("batch-url-input").addEventListener("input", review);
    document.getElementById("batch-unique").addEventListener("change", review);
    review();`);
  replace('document.getElementById("batch-url-input").value = "";',
    'document.getElementById("batch-url-input").value = ""; review();');
  replace('const urls = raw.split("\\n").map(u => u.trim()).filter(u => u.length > 0);',
    'const urls = batchLines(raw);');
  replace('</head>','<link href="terminal/layout.css" rel="stylesheet"></head>');
  replace('<script>','<script src="terminal/bridge.js"></script>\n<script>');
  replace('  autoDetectMode();','  device.start().catch(e=>showMessageModal("STARTUP",e.message,"error"));');
  section('function autoDetectMode()', 'function setAppMode(mode)', '');
  section('async function apiFetch(endpoint','function normalizeVer(', 'function apiFetch(endpoint, options) { return device.api(endpoint, options); }');
  section('async function checkForUpdates()', 'function setConnectionStatus(', 'function checkForUpdates(){return device.checkUpdate()}');
  section('function openConnectionModal()', 'function renderPermissions(', `function openConnectionModal(){device.alerts()}
function closeConnectionModal(){}
function connectLocalServer(){return device.start()}
function checkSystemPermissions(){renderPermissions([{name:"MEDIA ENGINE",status:"ok",msg:"Bundled on this device."}])}`);
  section('async function downloadCurrentThumbnail()', 'function openThumbnailModal(', 'function downloadCurrentThumbnail(){return device.thumbnail()}');
  section('async function checkAppUpdates()', 'const elBtnCheck =', `function checkAppUpdates(){device.checkUpdate()}
function downloadAppUpdate(){device.install()}
function runAppInstaller(){device.install()}
function openReleasePage(){device.call("reinstall")}`);
  section('<div class="card-header">LOCAL_SERVER_MANUAL_STEPS','<div class="card-header">DOWNLOADS_MANAGEMENT',fs.readFileSync('terminal/notifications.html','utf8')+'\n</div><div class="card-border">');
  section('<label for="update-repo-name">','<div class="info-note" id="update-status-box"', '<strong>OGD · Signed updates</strong></div></div></div>');
  replace('VIEW_ON_GITHUB','OGD INSTALLER');
  replace('title="Server connection"','title="Notifications" aria-label="Notifications"');
  replace('const text = await navigator.clipboard.readText();','const text = await device.clipboard();');
  replace('if (window.AndroidNative && typeof window.AndroidNative.selectDownloadFolder', 'if (device.mobile) return device.folder();\n  if (window.AndroidNative && typeof window.AndroidNative.selectDownloadFolder');
  replace('function exportLog() {','function exportLog() {\n  if(device.mobile) return device.exportLog();');
  replace('function playInlineLocalFile(fileObj) {','function playInlineLocalFile(fileObj) {\n  if(device.mobile) return device.play(fileObj.name);');
  replace('function playMedia(encodedName, isAudio) {','function playMedia(encodedName, isAudio) {\n  if(device.mobile) return device.play(decodeURIComponent(encodedName));');
  replace('if (!activeInlineFileUrl) return;', 'if (!activeInlineFileUrl) return;\n    if(device.mobile) return device.share(activeInlineFileName);');
  replace('const openBrowserAfter = document.getElementById("settings-open-browser").checked;', 'const openBrowserAfter=false;');
  replace('const newOpts = {','const newOpts = {\n    open_browser: document.getElementById("settings-open-browser").checked,');
  replace('function switchTab(tabId) {','function switchTab(tabId) {\n  document.querySelector(".terminal-content").scrollTop=0;');
  replace('    btnFetch.disabled = false;', '    btnFetch.disabled = false; videoUrlInput.disabled=false;');
  replace('  btnFetch.disabled = true;', '  btnFetch.disabled = true; videoUrlInput.disabled=true;');
  replace('if (!apiBaseUrl) { logToTerminal("Not connected to local server.", "error"); return; }','');
  replace('showToast("Download Error.", "error");','');
  replace('settingsMetadata.checked = opts.postprocessors &&','settingsMetadata.checked = opts.embedmetadata || opts.postprocessors &&');
  replace("const opts = currentSettings.default_options;",'const opts = currentSettings.default_options; document.getElementById("settings-open-browser").checked=!!opts.open_browser;');
  replace('<span>Local Server</span>','<span>On device</span>');
  replace('Server accepted process.','Media engine started.');
  replace('Open the app from the URL printed by node server.mjs.', 'Restart LENLU DLP to reconnect the media engine.');


  replace('} else if (isVideo) {\n      thumbMarkup', '} else if (isVideo && !device.ios) {\n      thumbMarkup');
  // A stream ID can itself be "mp4", "wav", etc. Mark raw selections so
  // preset conversions only run for an explicit conversion option.
  html=html.replaceAll('opt.value = f.format_id;', 'opt.value = "stream:" + f.format_id;');
  replace('const fid = metaFormatSelect.value;', 'const fid = metaFormatSelect.value.replace(/^stream:/,"");');
  replace('downloadFormatInBrowser(row.dataset.fmtId)', 'downloadFormatInBrowser("stream:"+row.dataset.fmtId)');
  replace('initiateDownload(url, f.format_id,', 'initiateDownload(url, "stream:"+f.format_id,');
  replace('<option value="best">🌟 BEST QUALITY (Single File)', '<option value="best/bestaudio">🌟 BEST QUALITY (Single File)');
  replace('<option value="mp3-320">MP3', '<option value="mp3-320">MP3 (320 kbps)');
  // No remote URL or codec can inject markup through the metadata detail dialog.
  section('  const typeLabel = typeMap[f.type]', '  const container = document.getElementById("format-details-content")', '  const typeLabel = typeMap[f.type] || "Media";');
  const start=html.indexOf('function openFormatDetails(');
  const end=html.indexOf('function isVideoFile(',start);
  const safe=html.slice(start,end).replace(/\$\{(f\.[^{}]+)\}/g,(_,expression)=>'${escapeHtml('+expression+')}');
  html=html.slice(0,start)+safe+html.slice(end);
  html=html.replaceAll('DOWNLOAD_IN_BROWSER','DOWNLOAD & EXPORT').replaceAll('MIT License','OGD License')
    .replaceAll('Connected to local server','Media engine ready').replaceAll('via local server','on this device')
    .replaceAll('GITHUB:','OGD:').replaceAll('https://github.com/lenluarun/lenlu-dlp','https://ogd.lenlu.me/dlp');
  for(const [,code] of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) new Function(code);
  fs.writeFileSync(path.join(root,'terminal.html'),html);
}
