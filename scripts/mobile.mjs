import { terminal } from "./terminal.mjs";
terminal("mobile/web");
import { build } from 'esbuild';
import { extractor } from './tools.mjs';
import { copyFileSync, readFileSync } from 'node:fs';

for(const name of ['curves','hashes']){
  copyFileSync('node_modules/@noble/'+name+'/LICENSE','mobile/web/terminal/noble-'+name+'-LICENSE.txt');
}
copyFileSync('desktop/notices/yt-dlp.txt','mobile/web/terminal/yt-dlp-LICENSE.txt');
if (!process.argv.includes('--ios')) extractor('yt-dlp','android/app/src/main/res/raw/ytdlp');
await build({
  entryPoints:['mobile/src/app.js'], bundle:true, target:['chrome90','safari15'],
  outfile:'mobile/web/app.js', legalComments:'eof',
  define:{ TERMS:JSON.stringify(readFileSync('desktop/terms.txt','utf8')) }
});
