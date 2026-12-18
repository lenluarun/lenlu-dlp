import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {terminal} from './terminal.mjs';
import { extractor } from './tools.mjs';

const {version}=JSON.parse(fs.readFileSync('package.json'));
const win=process.platform==='win32', mac=process.platform==='darwin';
if ((!mac && process.arch!=='x64') || !['win32','darwin','linux'].includes(process.platform)) throw Error('Unsupported host');
const root=mac?'dist/Lenlu-DLP.app/Contents':'dist';
const app=path.join(root,mac?'Resources':'resources','app');
const bin=path.join(app,'bin');
const dir=mac?path.join(root,'MacOS'):root;
const launch=path.join(dir,win?'Lenlu-DLP.exe':'Lenlu-DLP');
fs.mkdirSync(bin,{recursive:true});
fs.mkdirSync(dir,{recursive:true});
fs.mkdirSync(path.join(app,'mobile/web'),{recursive:true});
fs.copyFileSync('mobile/web/logo.png',path.join(app,'mobile/web/logo.png'));
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'lenlu-dlp',version}));
fs.copyFileSync('desktop/terms.txt',path.join(app,'terms.txt'));
fs.copyFileSync('desktop/THIRD-PARTY.txt',path.join(app,'THIRD-PARTY.txt'));
fs.copyFileSync('desktop/target/release/lenlu-dlp'+(win?'.exe':''),launch);
fs.copyFileSync(process.execPath,path.join(bin,win?'node.exe':'node'));
// Local UI runtime only. The server, file actions, licensing and downloads run in Rust.
const web=path.join(app,'web');
fs.cpSync('desktop/web',web,{recursive:true});
fs.copyFileSync('mobile/web/logo.png',path.join(web,'logo.png'));
terminal(web);
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve('dist/cache/playwright');
const {chromium}=await import('playwright-core');
const chrome=chromium.executablePath();
if (!fs.existsSync(chrome))execFileSync(process.execPath,['node_modules/playwright-core/cli.js','install','chromium','--no-shell'],{stdio:'inherit'});
const renderer=path.join(app,'renderer');
const input=mac?path.resolve(chrome,'../../../..'):path.dirname(chrome);
if (!fs.existsSync(chrome))throw Error('Renderer unavailable');
fs.cpSync(input,renderer,{recursive:true,verbatimSymlinks:true});
const tool=win?'yt-dlp.exe':mac?'yt-dlp_macos':'yt-dlp_linux';
const target=path.join(bin,win?'yt-dlp.exe':'yt-dlp');
extractor(tool,target);
execFileSync(target,['--version'],{stdio:'inherit'});
const hashes=JSON.parse(fs.readFileSync('scripts/media-hashes.json'));
for (const name of ['ffmpeg','ffprobe','LICENSE']) {
  const host=process.platform+'-'+process.arch;
  const source=name==='LICENSE'?host+'.LICENSE.gz':name+'-'+host+'.gz';
  const cache=path.resolve('dist/cache',source);
  fs.mkdirSync(path.dirname(cache),{recursive:true});
  if(!fs.existsSync(cache)) execFileSync('curl',['-fsSL','--retry','3','--proto','=https','-o',cache,
    'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/'+source]);
  const data=fs.readFileSync(cache);
  if(createHash('sha256').update(data).digest('hex')!==hashes[source]) throw Error('Checksum mismatch for '+name);
  fs.writeFileSync(path.join(bin,name==='LICENSE'?'FFmpeg-LICENSE.txt':name+(win?'.exe':'')),gunzipSync(data),{mode:0o755});
}
execFileSync(path.resolve(launch),['--check-tools'],{stdio:'inherit'});
if (!win) {
  if (mac) {
    const iconset='dist/Lenlu-DLP.iconset';
    fs.mkdirSync(iconset,{recursive:true});
    for(const size of [16,32,128,256,512]) for(const scale of [1,2]){
      execFileSync('sips',['-z',String(size*scale),String(size*scale),'ios/Assets.xcassets/AppIcon.appiconset/AppIcon.png',
        '--out',iconset+'/icon_'+size+'x'+size+(scale===2?'@2x':'')+'.png']);
    }
    execFileSync('iconutil',['-c','icns',iconset,'-o',root+'/Resources/Lenlu-DLP.icns']);
    fs.writeFileSync(root+'/Info.plist',`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Lenlu-DLP</string>
<key>CFBundleIdentifier</key><string>com.lenlu.dlp</string>
<key>CFBundleIconFile</key><string>Lenlu-DLP.icns</string>
<key>CFBundleName</key><string>LENLU DLP</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>460</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`);
    execFileSync('codesign',['--force','--deep','--sign','-','dist/Lenlu-DLP.app']);
    execFileSync('ditto',['-c','-k','--keepParent','dist/Lenlu-DLP.app',`dist/Lenlu-DLP-${version}-macOS-${process.arch}.zip`]);
  } else {
    execFileSync('tar',['-czf',`dist/Lenlu-DLP-${version}-Linux-x64.tar.gz`,'-C',root,'Lenlu-DLP','resources']);
  }
}
