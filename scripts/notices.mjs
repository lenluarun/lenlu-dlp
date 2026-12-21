import {execFileSync} from 'node:child_process';
import {dirname,join,resolve} from 'node:path';
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';

const read=path=>readFileSync(path,'utf8').replaceAll('\r\n','\n').trim();
const cargo=(...args)=>execFileSync('cargo',[...args,...(process.argv.includes("--classic-windows") ? ["--features","classic-windows"] : []),'--locked','--manifest-path','desktop/Cargo.toml'],
  {encoding:'utf8',maxBuffer:32*1024*1024});

// Some workspaces keep their license in the repository root, outside .crate
// archives. Use reviewed copies from the revisions recorded in those archives.
const supplemental={
  'egui-0.31.1':['ecolor','eframe','egui','egui-winit','egui_glow','emath','epaint','epaint_default_fonts'].map(n=>n+'-0.31.1'),
  'objc2-0.5.3':['objc2-0.5.3','block2-0.5.1','objc-sys-0.3.5','objc2-app-kit-0.2.2','objc2-foundation-0.2.2','dispatch-0.2.0'],
  'objc2-0.6.5':['objc2-0.6.5','block2-0.6.2','objc2-encode-4.1.0','objc2-foundation-0.3.2',
    'objc2-app-kit-0.3.2','objc2-core-foundation-0.3.2','objc2-core-graphics-0.3.2','dispatch2-0.3.1']
};
function licenses(pkg,packages) {
  const root=dirname(pkg.manifest_path);
  const texts=readdirSync(root).filter(f=>/^(licen[cs]e|copying|notice|copyright)/i.test(f)).sort().map(f=>read(join(root,f)));
  const id=pkg.name+'-'+pkg.version;
  const source=Object.keys(supplemental).find(key=>supplemental[key].includes(id))||id;
  const fallback='desktop/notices/'+source+'.txt';
  if(existsSync(fallback))texts.push(read(fallback));
  if(source==='objc2-0.6.5')texts.push(read('desktop/notices/objc2-0.5.3.txt'));
  if(id==='clipboard-win-5.5.0'){
    // Both crates use Boost Software License 1.0.
    const boost=packages.find(p=>p.name==='error-code'&&p.license==='BSL-1.0');
    texts.push(read(join(dirname(boost.manifest_path),'LICENSE')));
  }
  if(id==='tinyfiledialogs-3.9.1'){
    const header=read(join(root,'libtinyfiledialogs/tinyfiledialogs.h'));
    const notice=header.match(/- License -[\s\S]*?(?=\*\/)/)?.[0];
    if(!notice)throw Error('Missing tinyfiledialogs notice');
    texts.push('tinyfiledialogs © 2014 - 2021 Guillaume Vareille\n'+notice);
  }
  if(pkg.name==='epaint_default_fonts'){
    for(const file of ['Hack-Regular.txt','OFL.txt','UFL.txt','emoji-icon-font-mit-license.txt'])
      texts.push(read(join(root,'fonts',file)));
  }
  if(!texts.length||texts.some(text=>!text))throw Error('Missing license notice for '+id);
  return texts;
}

export function rustNotices(target){
  const {packages}=JSON.parse(cargo('metadata','--format-version','1','--filter-platform',target));
  const names=new Set(cargo('tree','--target',target,'--edges','normal,no-proc-macro','--prefix','none',
    '--format','{p}').trim().split(/\r?\n/).map(s=>s.replace(/ \(.*/,'')).filter(n=>!n.startsWith('lenlu-dlp v')));
  const index=[],texts=new Map();
  for(const pkg of packages){
    if(!names.delete(pkg.name+' v'+pkg.version))continue;
    const ids=licenses(pkg,packages).map(text=>{
      if(!texts.has(text))texts.set(text,texts.size+1);
      return texts.get(text);
    });
    index.push(pkg.name+' '+pkg.version+'  '+pkg.license+'  ['+ids.join(', ')+']');
  }
  if(names.size||!index.length)throw Error('Incomplete runtime license inventory for '+target);
  return ['LENLU DLP desktop dependencies for '+target,
    'Source packages are available at https://crates.io/crates/NAME/VERSION using the listed names and versions.',
    index.join('\n'),...[...texts].map(([text,id])=>'['+id+']\n'+text)].join('\n\n')+'\n';
}

export function includeNotices(app){
  const target=execFileSync('rustc',['-vV'],{encoding:'utf8'}).match(/^host: (\S+)/m)[1];
  writeFileSync(join(app,'Rust-NOTICES.txt'),rustNotices(target));
  const bin=dirname(process.execPath);
  const license=[resolve(bin,'LICENSE'),resolve(bin,'../LICENSE')].find(f=>existsSync(f)&&read(f).startsWith('Node.js is licensed'));
  const node=license?read(license):execFileSync('curl',['-fsSL','--proto','=https','--retry','3',
    'https://raw.githubusercontent.com/nodejs/node/'+process.version+'/LICENSE'],{encoding:'utf8'});
  if(!node.startsWith('Node.js is licensed')||!node.includes('Copyright Node.js contributors'))throw Error('Missing Node.js license');
  writeFileSync(join(app,'Node-LICENSE.txt'),node);
}
