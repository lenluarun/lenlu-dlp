// Isolated throughput check. Run from the project root after building a desktop bundle.
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const run=promisify(execFile);
const bin=path.resolve(process.platform==='darwin'?'dist/Lenlu-DLP.app/Contents/Resources/app/bin':'dist/resources/app/bin');
const exe=name=>path.join(bin,name+(process.platform==='win32'?'.exe':''));
const scratch=await mkdtemp(path.join(tmpdir(),'dlp-local-'));
const input=path.join(scratch,'original.mp4');
const server=createServer();
try{
  await run(exe('ffmpeg'),['-v','error','-f','lavfi','-i','testsrc2=s=1280x720:r=24','-f','lavfi','-i','sine=frequency=880',
    '-t','6','-c:v','mpeg4','-q:v','2','-c:a','aac','-movflags','faststart',input]);
  const data=await readFile(input);
  server.on('request',(_req,res)=>{
    res.writeHead(200,{'Content-Length':data.length,'Content-Type':'video/mp4'});
    res.end(data);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/clip.mp4';
  const start=performance.now();
  const playback=run(exe('ffmpeg'),['-v','error','-re','-i',input,'-vf','fps=24,scale=1280:720','-progress','pipe:1','-f','null','-']);
  const results=await Promise.all([1,2].map(async index=>{
    const target=path.join(scratch,index+'.mp4');
    await run(exe('yt-dlp'),['--ignore-config','--no-playlist','--no-js-runtimes','--js-runtimes','node:'+exe('node'),
      '--ffmpeg-location',bin,'--no-simulate','--no-overwrites','-f','bv*+ba/b','-o',target,'--',url]);
    const elapsedMs=Math.round(performance.now()-start);
    assert.ok((await readFile(target)).equals(data));
    return elapsedMs;
  }));
  const {stdout}=await playback;
  const frames=Number([...stdout.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
  assert.equal(frames,144);
  console.log({bytesPerFile:data.length,elapsedMs:results,
    combinedMiBPerSecond:2*data.length/1048576*1000/Math.max(...results),decodedFrames:frames});
}finally{
  server.close();
  await rm(scratch,{recursive:true,force:true});
}
