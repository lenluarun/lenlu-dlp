// Run after npm run mobile. The fixture key only replaces the in-memory response.
import {chromium} from 'playwright-core';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import assert from 'node:assert/strict';
import {publicKey} from '../mobile/src/license.js';

const pair=generateKeyPairSync('ed25519');
const fixture=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
const app=readFileSync('mobile/web/app.js','utf8').replace(publicKey,fixture);
assert(app.includes(fixture));
// The test APK has a separate assets directory. No fixture is put in the app.
if(process.argv.includes('--instrumentation')){
  const folder='android/app/src/androidTest/assets';
  mkdirSync(folder,{recursive:true});
  const fixed='1'.repeat(64), token='c'.repeat(64), checkedAt=Date.now(), expiresAt=checkedAt+864000000;
  const payload=Buffer.from(JSON.stringify({v:1,app:'dlp',platform:'android',nonce:fixed,installation:fixed,
    credential:createHash('sha256').update(token).digest('hex'),checkedAt,expiresAt,graceUntil:expiresAt+108000000,
    status:'active'})).toString('base64url');
  const signature=sign(null,Buffer.from(payload),pair.privateKey).toString('base64url');
  const stub='('+function mockBridge(receipt){
    let vault='{}';
    window.fixtureSend=message=>{
      const {id,action,state,route}=JSON.parse(message);
      let value;
      if(action==='read')value=vault;
      else if(action==='store'){vault=state;value=true}
      else if(action==='latest')value='{}';
      else if(action==='post')value=route==='license'?receipt:'c'.repeat(64);
      else if(action==='init')throw Error('Premature media initialization');
      else return window.Lenlu.send(message);
      setTimeout(()=>window.receive(id,null,value),10);
    };
  }.toString()+')('+JSON.stringify(JSON.stringify({payload,signature}))+');\n';
  const bundle=app.replace('random: () => bytesToHex(randomBytes(32))','random: () => '+JSON.stringify(fixed))
    .replace('window.Lenlu.send(','window.fixtureSend(');
  assert(bundle.includes(fixed)&&bundle.includes('window.fixtureSend('));
  writeFileSync(folder+'/activation.js',stub+bundle);
}
const browser=await chromium.launch({executablePath:process.env.TEST_CHROME||chromium.executablePath(),args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(12000);
  let vault='{}', reject=true;
  const token='c'.repeat(64), errors=[], calls=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='appassets.androidplatform.net')return route.abort();
    if(u.pathname==='/app.js')return route.fulfill({body:app,contentType:'application/javascript'});
    return route.fulfill({path:'mobile/web'+u.pathname});
  });
  await page.exposeFunction('bridge',message=>{
    const {action,route,body,state,token:credential}=JSON.parse(message);
    calls.push(action);
    if(action==='read')return vault;
    if(action==='store'){vault=state;return true}
    if(action==='post'){
      if(route==='request')return 'a'.repeat(64);
      if(route==='renew')return token;
      assert.equal(route,'license');
      assert.equal(credential,token);
      const {installation,nonce}=Object.fromEntries(new URLSearchParams(body));
      const checkedAt=Date.now(), expiresAt=checkedAt+864000000;
      const payload=Buffer.from(JSON.stringify({v:1,app:'dlp',platform:'android',installation,nonce,
        credential:createHash('sha256').update(token).digest('hex'),checkedAt,expiresAt,graceUntil:expiresAt+108000000,
        status:'active'})).toString('base64url');
      const signature=sign(null,Buffer.from(reject?'invalid':payload),pair.privateKey).toString('base64url');
      return JSON.stringify({payload,signature});
    }
    if(action==='library')return [];
    if(action==='folderState')return '';
    if(action==='latest')return '{}';
    return false;
  });
  await page.addInitScript(()=>{
    window.Lenlu={send:msg=>window.bridge(msg).then(value=>window.receive(JSON.parse(msg).id,null,value))};
  });
  await page.goto('https://appassets.androidplatform.net/index.html');
  await page.check('#agreed');
  await page.click('#accept');
  async function login(){
    await page.fill('#username','example');
    await page.fill('#password','example-only');
    await page.click('#submit-request');
    await page.waitForSelector('#license');
  }
  const back=()=>page.evaluate(()=>window.handleBack());
  await login();
  assert.equal(await back(),true);
  await login();
  async function verify(){
    await page.fill('#license','OGD-AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD-EEEEEEEE');
    await page.click('#key button');
  }
  await verify();
  await page.getByText('Invalid OGD signature.').waitFor();
  assert.equal(await page.locator('#terminal').count(),0);
  assert.equal(JSON.parse(vault).token,undefined);
  reject=false;
  await verify();
  const home=page.frameLocator('#terminal').locator('#tab-download.active');
  await home.waitFor();
  assert.equal(await page.inputValue('#license'),'');
  assert.equal(await page.inputValue('#password'),'');
  await page.evaluate(()=>document.getElementById('terminal').contentWindow.switchTab('tab-settings'));
  assert.equal(await back(),true);
  await home.waitFor();
  assert.equal(await back(),false);
  await page.reload();
  await home.waitFor();
  await page.waitForFunction(()=>document.getElementById('terminal').contentDocument.querySelector('#manage-license')?.onclick!=null);
  assert.equal(calls.includes('init'),false);
  assert.deepEqual(errors,[]);
  console.log('Android sign-in, invalid receipt, activation, Back and saved credential reload passed.');
} finally {await browser.close()}
