import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';

// On shared builders DiskImages can briefly fail to allocate a device.
// Retry only that condition. A corrupt image or a signing failure is fatal.
export async function createDiskImage(folder,file,run=execFileSync,wait=sleep) {
  const options={encoding:'utf8',env:{...process.env,LC_ALL:'C'},stdio:['ignore','pipe','pipe']};
  for(let attempt=0;;attempt++){
    try{
      run('/usr/bin/hdiutil',['create','-volname','LENLU DLP','-srcfolder',folder,'-format','UDZO','-ov',file],options);
      break;
    }catch(error){
      if(attempt>=3||!String(error.stderr).includes('Resource busy'))throw error;
      await wait(2000 * 2**attempt);
    }
  }
  run('/usr/bin/hdiutil',['verify',file],options);
}
