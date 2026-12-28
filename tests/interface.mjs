import { chromium } from 'playwright-core';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {terminal} from '../scripts/terminal.mjs';

const base=path.resolve('dist/interface-check');
fs.mkdirSync(base,{recursive:true});
terminal(base);
const browser=await chromium.launch({executablePath:process.env.TEST_CHROME||chromium.executablePath(),args:['--no-sandbox']});
const files=[{name:'Example.mp4',size:20520,modified:1723950554}];
const tests=['download','matrix','batch','queue','console','library','stats','settings'];
try{
for (const width of [320,360,375,390,412,430,768,844,1024,1366]){
  const page=await browser.newPage({viewport:{width,height:812}});
  const errors=[];
  page.setDefaultTimeout(35000);
  const env=width===1366?'desktop':width===390?'ios':'android';
  const shell=env==='desktop'?'':fs.readFileSync('mobile/web/style.css','utf8');
  page.on('pageerror',e=>{console.error(e);errors.push(e.message)});
  page.on('console',msg=>{if(msg.type()==='error')console.log(msg.text().slice(0,140))});
  await page.route('**/*',async route=>{
    const file=new URL(route.request().url()).pathname;
    if(file==='/')return route.fulfill({contentType:'text/html',body:`<!doctype html><style>body{margin:0}iframe{border:0;width:100%;height:100vh}${shell}</style><body class="running"><iframe id="terminal" src="terminal.html#${env}"></iframe>
      <script>onmessage=async e=>{const {action,id,data}=e.data;try{const value=await host(action,data);e.source.postMessage({id,value,kind:'response'},'*')}catch(error){e.source.postMessage({id,error:error.message,kind:'response'},'*')}}</script>`});
    if(file.includes('/api/play/'))return route.fulfill({status:204});
    return route.fulfill({path:path.join(base,file)});
  });
  let stats={},notified=0;
  await page.exposeFunction('host',async(action,data)=>{
    switch(action){
      case 'ready':return {base:'https://device.invalid',version:null};
      case 'settings':return {outtmpl:'Downloads/%(title)s.%(ext)s',format:'best'};
      case 'library':return files;
      case 'readUI':return stats;
      case 'writeUI':stats=data.ui;return true;
      case 'info':return {title:'A test track',uploader:'Local test',duration:2,formats:[
        {format_id:'18',acodec:'aac',vcodec:'avc1',height:360,ext:'mp4',resolution:'640x360',fps:30},
        {format_id:'140',acodec:'aac',vcodec:'none',abr:128,ext:'m4a',resolution:'audio only'}]};
      case 'download': {
        const send=value=>page.evaluate(value=>frames[0].postMessage({kind:'progress',value},'*'),value);
        await send('LENLU|video|1024|NA|NA|NA|NA|1');
        await f.waitForFunction(()=>document.querySelector('#live-bytes')?.textContent.includes('Unknown')&&document.querySelector('#progress-percent').textContent==='—');
        await send('LENLU|video|2048|2048|NA|NA|0|2');
        await send('LENLU|audio|1024|NA|2048|1200|1|3');
        await f.waitForFunction(()=>document.querySelector('#live-bytes')?.textContent.includes('~')&&document.querySelector('#progress-percent').textContent==='75.0%');
        return files[0].name;
      }
      case 'permission':return true;
      case 'notify':notified++;return true;
      default:return null;
    }
  });
  await page.goto('https://device.invalid/',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>frames.length===1);
  const f=page.frames()[1];
  await f.waitForFunction(()=>document.querySelector('#status-conn')?.textContent==='ONLINE'&&document.querySelector('#manage-license')&&!document.querySelector('.license-control'));
  if(env!=='desktop'){
    const frame=await page.locator('#terminal').boundingBox();
    assert.equal(frame.y,0,'native safe area must not be added again inside the frame');
    assert.equal(frame.y+frame.height,812,'bottom controls stay inside phone');
    const header=await f.locator('.terminal-header').boundingBox();
    assert.ok(header.y>=0);
    const logo=await f.locator('#header-logo-slider-btn').boundingBox();
    assert.ok(logo.y>=10,'header should preserve its own inner padding');
  }
  if ([320,390,768].includes(width)) {
    // Change the same frame through rotation, reduced keyboard space and back.
    // Native code has already subtracted the unsafe part of each screen.
    const input=f.locator('#video-url');
    await input.fill('draft to preserve');
    for(const [w,h] of [[812,width],[width,418],[width,812]]){
      await page.setViewportSize({width:w,height:h});
      await f.waitForFunction(([w,h])=>innerHeight===h&&innerWidth===w,[w,h]);
      const box=await page.locator('#terminal').boundingBox();
      assert.deepEqual(box,{x:0,y:0,width:w,height:h});
      const header=await f.locator('.terminal-header').boundingBox();
      assert.ok(header.y>=0&&header.y+header.height<h);
      const nav=await f.locator('.rail-btn[data-tab="tab-download"]').boundingBox();
      assert.ok(nav.y>=0 && nav.y+nav.height<=h+1,JSON.stringify({w,h,nav}));
      assert.equal(await input.inputValue(),'draft to preserve');
    }
    await input.fill('');
  }
  if(process.env.SHOTS){await page.waitForTimeout(550);await page.screenshot({path:path.join(process.env.SHOTS,'home-'+width+'.png')});}
  if(width<768){
    await f.click('#header-logo-slider-btn');
    await f.click('.drawer-nav-item[data-tab="tab-queue"]');
    await f.waitForSelector('#tab-queue.active');
    await f.click('.rail-btn[data-tab="tab-download"]');
  }
  await f.fill('#video-url','https://example.invalid/fixture');
  await f.click('#btn-fetch');
  await f.waitForSelector('#metadata-card:not(.hidden)');
  const warnings={};
  for(const tab of tests){
    await f.evaluate(t=>switchTab('tab-'+t),tab);
    await page.waitForTimeout(160);
    const failures=await f.evaluate(()=>{
      const view=document.querySelector('.tab-panel.active');
      return [...view.querySelectorAll('button,input[type="text"],textarea,select,.terminal-checkbox')].filter(el=>{
        const r=el.getBoundingClientRect();
        return r.width>0&&(r.left< -1||r.right>innerWidth+1||r.width<26||el.scrollWidth>el.clientWidth+4&&el.tagName==='BUTTON');
      }).map(el=>el.id||el.textContent.trim().slice(0,22));
    });
    if(failures.length)warnings[tab]=failures;
    if(process.env.SHOTS && (width===360||width===1366))await page.screenshot({path:path.join(process.env.SHOTS,env+'-'+tab+'.png')});
  }
  console.log(width,'layout',warnings);
  assert.deepEqual(warnings,{});
  await f.click('.bell');
  await f.locator('#alert-system').evaluate(el=>el.click());
  await f.waitForFunction(()=>document.querySelector('#alert-system').checked);
  await f.click('#alert-test');
  await f.evaluate(()=>switchTab('tab-download'));
  await f.click('#btn-download-selected');
  await f.waitForFunction(()=>document.querySelector('#progress-percent').textContent.startsWith('100'));
  for(let i=0;i<50&&!stats.stats;i++)await page.waitForTimeout(30);
  assert.equal(stats.stats.successful_downloads,1);
  assert.ok(notified>=1);
  if(width===360){
    await f.evaluate(()=>switchTab('tab-batch'));
    await f.fill('#batch-url-input','https://example.invalid/a\n https://example.invalid/a \n\nhttps://example.invalid/b');
    assert.equal(await f.textContent('#batch-summary'),'3 to run · 1 repeated');
    await f.check('#batch-unique');
    assert.equal(await f.textContent('#batch-summary'),'2 to run · 1 repeated');
    assert.deepEqual(await f.evaluate(() => batchLines(' a\nA\na\nb?x=1\nb?x=2')), ['a','A','b?x=1','b?x=2']);
    await f.uncheck('#batch-unique');
    assert.equal(await f.textContent('#batch-summary'),'3 to run · 1 repeated');
    await f.check('#batch-unique');
    await f.click('#btn-start-batch');
    for(let i=0;i<160 && stats.stats.successful_downloads<3;i++)await page.waitForTimeout(100);
    assert.equal(stats.stats.successful_downloads,3);
    await f.evaluate(()=>switchTab('tab-queue'));
    await f.fill('#queue-url-input','https://example.invalid/next');
    await f.click('#btn-queue-add');
    await f.click('#btn-queue-run');
    for(let i=0;i<100 && stats.stats.successful_downloads<4;i++)await page.waitForTimeout(100);
    assert.equal(stats.stats.successful_downloads,4);
  }
  assert.deepEqual(errors,[]);
  await page.close();
}
}finally{await browser.close()}
