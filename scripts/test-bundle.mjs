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
const server=createServer((req,res)=>{
  res.writeHead(200,{'Content-Length':data.length,'Content-Type':'video/mp4'});
  res.end(data);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
  const result=await run('cargo',['test','--locked','--release','--manifest-path','desktop/Cargo.toml','packaged_runtime','--','--ignored','--nocapture'],{
    env:{...process.env,LENLU_TEST_BIN:bin,LENLU_TEST_URL:'http://127.0.0.1:'+server.address().port+'/LENLU-test.mp4'}
  });
  console.log(result.stdout);
} catch(error) {console.error(error.stdout,error.stderr);process.exitCode=1;
} finally {server.close();await rm(fixture);}
