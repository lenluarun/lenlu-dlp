import { terminal } from "./terminal.mjs";
terminal("mobile/web");
import { build } from 'esbuild';
import { extractor } from './tools.mjs';
import { readFileSync } from 'node:fs';

if (!process.argv.includes('--ios')) extractor('yt-dlp','android/app/src/main/res/raw/ytdlp');
await build({
  entryPoints:['mobile/src/app.js'], bundle:true, target:['chrome90','safari15'],
  outfile:'mobile/web/app.js', legalComments:'eof',
  define:{ TERMS:JSON.stringify(readFileSync('desktop/terms.txt','utf8')) }
});
