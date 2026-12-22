import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {signApp,signDisk} from './sign-macos.mjs';
import {createDiskImage} from './disk-image.mjs';
import {fileURLToPath} from 'node:url';

export async function packageMac(production){
    if(process.platform!=='darwin')throw Error('A macOS runner is required');
    const {version}=JSON.parse(fs.readFileSync('package.json'));
    const bin='dist/Lenlu-DLP.app/Contents/Resources/app/bin';
    if(production){
      signApp('dist/Lenlu-DLP.app',bin);
    } else execFileSync('codesign',['--force','--deep','--sign','-','dist/Lenlu-DLP.app']);
    const dmgRoot=fs.mkdtempSync(path.resolve('dist','dmg-'));
    const disk=`dist/Lenlu-DLP-${version}-macOS-${process.arch}.dmg`;
    try {
      execFileSync('ditto',['dist/Lenlu-DLP.app',path.join(dmgRoot,'Lenlu-DLP.app')]);
      fs.symlinkSync('/Applications',path.join(dmgRoot,'Applications'));
      await createDiskImage(dmgRoot,disk);
    } finally {fs.rmSync(dmgRoot,{recursive:true,force:true})}
    if(production)signDisk(disk);
    execFileSync('ditto',['-c','-k','--keepParent','dist/Lenlu-DLP.app',`dist/Lenlu-DLP-${version}-macOS-${process.arch}.zip`]);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await packageMac(true);
