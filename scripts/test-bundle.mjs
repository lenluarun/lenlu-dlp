import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,rm} from 'node:fs/promises';
import path from 'node:path';

const run=promisify(execFile);
const bin=path.resolve(process.platform==='darwin'?'dist/Lenlu-DLP.app/Contents/Resources/app/bin':'dist/resources/app/bin');
const fixture='dist/LENLU-test.mp4';
await run(path.join(bin,process.platform==='win32'?'ffmpeg.exe':'ffmpeg'),
  ['-v','error','-y','-f','lavfi','-i','color=c=blue:s=320x180:r=24','-f','lavfi','-i','sine=frequency=440',
  '-t','2','-c:v','mpeg4','-c:a','aac',fixture]);
const data=await readFile(fixture);
const {stdout:poster}=await run(path.join(bin,process.platform==='win32'?'ffmpeg.exe':'ffmpeg'),
  ['-v','error','-i',fixture,'-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1'],{encoding:'buffer'});
const resources=new Map([
  ['/fixture.html',['text/html',Buffer.from('<!doctype html><title>Local media</title><video poster="cover.jpg"><source src="LENLU-test.mp4" type="video/mp4"><track kind="subtitles" srclang="en" src="en.vtt"></video>')]],
  ['/cover.jpg',['image/jpeg',poster]],
  ['/en.vtt',['text/vtt',Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nLENLU\n')]],
  ['/LENLU-test.mp4',['video/mp4',data]]
]);
const server=createServer((req,res)=>{
  if(!resources.has(req.url)){res.writeHead(404);res.end();return}
  const [type,body]=resources.get(req.url);
  res.writeHead(200,{'Content-Length':body.length,'Content-Type':type});
  res.end(body);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
  const result=await run('cargo',['test','--locked','--release','--manifest-path','desktop/Cargo.toml','packaged_runtime','--','--ignored','--nocapture'],{
    env:{...process.env,LENLU_TEST_BIN:bin,LENLU_TEST_PAGE:'http://127.0.0.1:'+server.address().port+'/fixture.html',LENLU_TEST_URL:'http://127.0.0.1:'+server.address().port+'/LENLU-test.mp4'}
  });
  console.log(result.stdout);
} catch(error) {console.error(error.stdout,error.stderr);process.exitCode=1;
} finally {server.close();await rm(fixture);}
