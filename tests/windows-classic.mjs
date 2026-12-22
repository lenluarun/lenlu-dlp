// Browser integration test with a local, disposable fixture. No live credentials.
import {chromium} from 'playwright-core';
import path from 'node:path';
import assert from 'node:assert/strict';

const browser=await chromium.launch(process.env.TEST_CHROME ?
  {executablePath:process.env.TEST_CHROME} : {channel:'msedge'});
try {
  const page=await browser.newPage({viewport:{width:1366,height:812}});
  page.setDefaultTimeout(10000);
  const root=path.resolve('dist/resources/app/web'), errors=[], requests=[];
  let accepted=false, active=false, latest={version:null,automatic:false};
  const actions=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if(url.origin!=='http://127.0.0.1:9000')return route.abort();
    const name=url.pathname;
    if(name!=='/invoke'){
      const target=name==='/'?'license.html':name.replace(/^\/(session\/)?/,'');
      return route.fulfill({path:path.join(root,target)});
    }
    assert.equal(req.headers()['x-lenlu-session'],'session');
    const data=req.postDataJSON();
    let value;
    if(data.action==='license'){
      requests.push(data);
      if(data.op==='accept')accepted=true;
      if(data.op==='login')active=data.value.password==='correct-test-password';
      if(data.op==='logout')active=false;
      value={name:'LENLU DLP',terms:{accepted,digest:'4.6.1',text:'Test terms'},online:true,
        expiresAt:Date.now()+86400000, graceUntil:Date.now()+194400000,
        usable:active,message:'',status:active?'active':'missing',awaitingCode:data.op==='request'};
    }else{
      assert(active);
      actions.push(data);
      value=({latest,updateProgress:0,settings:{outtmpl:'Downloads/%(title)s.%(ext)s',format:'best'},readUI:{},library:[]})[data.action]??true;
    }
    return route.fulfill({json:{value}});
  });
  await page.goto('http://127.0.0.1:9000/#session');
  await page.check('#agree');
  await page.click('#accept');
  await page.fill('#username','fixture');
  await page.fill('#password','wrong');
  await page.click('#submitLogin');
  await page.waitForSelector('#register:enabled');
  assert.equal(await page.locator('iframe').count(),0);
  for(const mode of ['register','recover']){
    await page.click('#'+mode);
    const passwords=async()=>{
      await page.fill('#password','test-password-only');
      await page.fill('#repeat','test-password-only');
    };
    if(mode==='register'){
      await page.fill('#email','fixture@example.invalid');
      await page.fill('#fullname','Local Fixture');
      await passwords();
    }
    await page.click('#submitLogin');
    await page.fill('#otp','123456');
    assert.equal(requests.at(-1).value.email,mode==='register'?'fixture@example.invalid':'');
    if(mode==='recover')await passwords();
    await page.click('#submitLogin');
    await page.click('#back');
    assert.equal(requests.at(-1).op,'activate');
    assert.equal(requests.at(-1).value.password,mode==='recover'?'test-password-only':'');
  }
  await page.fill('#password','correct-test-password');
  await page.click('#submitLogin');
  await page.waitForSelector('#terminal');
  const frame=page.frames()[1];
  // The original markup says ONLINE before the Rust bridge has initialized.
  // Wait for the license controls and the live connection badge before sending shortcuts.
  await frame.waitForFunction(()=>typeof document.querySelector('#manage-license')?.onclick === 'function'
    && document.querySelector('#status-conn.badge-val')?.textContent==='ONLINE');
  const bounds=await frame.evaluate(()=>{
    const logo=document.querySelector('.classic-credit img');
    const rect=logo.getBoundingClientRect();
    return [rect.y,document.querySelector('.terminal-container').getBoundingClientRect().bottom,
      rect.width,rect.x+rect.width/2,logo.naturalWidth];
  });
  assert(bounds[0]>=bounds[1]&&bounds[2]===46&&bounds[3]===683&&bounds[4]>0,JSON.stringify(bounds));
  if(process.env.CLASSIC_SCREENSHOT)await page.screenshot({path:process.env.CLASSIC_SCREENSHOT});
  const button=frame.locator('#btn-download-update');
  const check=async()=>frame.evaluate(()=>device.checkUpdate());
  await check();
  assert(await button.isDisabled());
  latest={version:'9.1.0',automatic:false};
  await check();
  assert.equal(await button.textContent(),'OPEN OGD INSTALLER');
  await frame.evaluate(()=>{window.showConfirmModal=async()=>true;return device.install()});
  assert.equal(actions.at(-1).action,'reinstall');
  latest={version:'9.1.0',automatic:true};
  await check();
  assert.equal(await button.textContent(),'INSTALL & RESTART');
  await frame.evaluate(()=>{window.showConfirmModal=async()=>false;return device.install()});
  assert(!actions.some(a=>a.action==='update'));
  await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/invoke') && r.request().postDataJSON().action==='update'),
    frame.evaluate(()=>{window.showConfirmModal=async()=>true;return device.install()})
  ]);
  assert.deepEqual(actions.filter(a=>a.action==='update'),[{action:'update',version:latest.version}]);
  await page.keyboard.press('Control+Shift+L');
  await page.click('#logout');
  await page.waitForSelector('#username');
  assert.equal(await page.locator('iframe').count(),0);
  assert.equal(await page.inputValue('#password'),'');
  assert.equal(requests.at(-1).op,'logout');
  assert.deepEqual(errors,[]);
  console.log('Classic terms, sign-in, account setup, password recovery, footer and logout passed.');
} finally {
  await browser.close();
}
