import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { runEntryComparison } from '../dist/wave-entry-analysis.js';

test('real entry-time worker matches direct paired simulations, cancels and remains usable',async()=>{
  const url=new URL('../dist/wave-entry-worker.js',import.meta.url).href;
  const worker=new Worker(`const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:data=>parentPort.postMessage(data)};import(${JSON.stringify(url)}).then(()=>{parentPort.on('message',data=>self.onmessage({data}));parentPort.postMessage({type:'ready'});});`,{eval:true});
  const messages=[];worker.on('message',message=>messages.push(message));
  const waitFor=predicate=>new Promise((resolve,reject)=>{
    const existing=messages.find(predicate);if(existing)return resolve(existing);
    const done=(error,value)=>{clearTimeout(timer);worker.off('message',receive);worker.off('error',failed);error?reject(error):resolve(value);};
    const receive=message=>{if(predicate(message))done(null,message);};
    const failed=error=>done(error);
    const timer=setTimeout(()=>failed(Error('Entry worker timed out')),20000);
    worker.on('message',receive);worker.on('error',failed);
  });
  const config={eventId:'entry-worker',startDateTime:'2033-04-05T18:00',utcOffsetMinutes:540,durationMinutes:4,model:'A',
    baseEntriesPerMinute:20,reportProbability:0,reportDelayMin:0,reportDelayMax:0,
    pools:[{id:'pool',memberIds:['member'],prizeId:'touch',venue:'east',p:.1,capacity:100,weight:1,releases:[{minute:0,amount:20},{minute:2,amount:80}]}],
    follow:{enabled:true,growthPerReport:2,delayMinutes:0,durationMinutes:2,maxMultiplier:5,responseCurve:{type:'uniform'}},
    temporal:{enabled:true,reportSignals:[{second:0,poolId:'pool',count:1,source:'test-assumption'}]}};
  const options={poolId:'pool',entryMinutes:[1,2],trials:10,tickets:8,intervalSeconds:3,seed:'entry-worker'};
  try{
    await waitFor(m=>m.type==='ready');
    const expected=runEntryComparison(config,options);
    worker.postMessage({id:'first',type:'comparison',config,options});
    const first=await waitFor(m=>m.id==='first'&&['result','error'].includes(m.type));
    assert.equal(first.type,'result',first.error);assert.deepEqual(first.result,expected);
    assert.ok(messages.some(m=>m.id==='first'&&m.type==='progress'));
    worker.postMessage({id:'repeat',type:'comparison',config,options});
    const repeated=await waitFor(m=>m.id==='repeat'&&['result','error'].includes(m.type));
    assert.equal(repeated.type,'result',repeated.error);assert.deepEqual(repeated.result,first.result);
    worker.postMessage({id:'stop',type:'comparison',config,options:{...options,trials:10000,mechanisms:['fixed-follow']}});
    await waitFor(m=>m.id==='stop'&&['progress','error'].includes(m.type));
    worker.postMessage({id:'stop',type:'cancel'});
    const stopped=await waitFor(m=>m.id==='stop'&&['result','cancelled','error'].includes(m.type));
    assert.equal(stopped.type,'cancelled',stopped.error);
    worker.postMessage({id:'after-stop',type:'comparison',config,options:{...options,trials:1,intervalSeconds:0}});
    const resumed=await waitFor(m=>m.id==='after-stop'&&['result','error'].includes(m.type));
    assert.equal(resumed.type,'result',resumed.error);
    assert.ok(resumed.result.models.every(model=>model.entries.every(entry=>entry.runs[0].otherEntries===0)));
  }finally{await worker.terminate();}
});
