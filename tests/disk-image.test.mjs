import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDiskImage} from '../scripts/disk-image.mjs';

test('retry a busy disk image device, then check the image exactly once',async()=>{
  const actions=[],delays=[];
  await createDiskImage('input','out.dmg',(_tool,args)=>{
    actions.push(args[0]);
    assert.equal(args.at(-1),'out.dmg');
    if(actions.length<3)throw Object.assign(new Error(),{stderr:'create failed - Resource busy'});
  },ms=>delays.push(ms));
  assert.deepEqual(actions,['create','create','create','verify']);
  assert.deepEqual(delays,[2000,4000]);
});

test('stop on persistent contention, non-transient errors and failed verification',async()=>{
  for(const [failure,message,expected] of [['create','Resource busy',4],['create','No space left',1],['verify','Resource busy',2]]){
    let attempts=0;
    await assert.rejects(createDiskImage('input','out.dmg',(_tool,[action])=>{
      attempts++;
      if(action===failure)throw Object.assign(new Error(message),{stderr:message});
    },()=>{}),{message});
    assert.equal(attempts,expected);
  }
});
