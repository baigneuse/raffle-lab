import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { runMemberComparison } from '../dist/wave-member-analysis.js';

test('real member worker runs paired rotation experiments, reproduces seeds and recovers after cancellation',async()=>{
  const url=new URL('../dist/wave-member-worker.js',import.meta.url).href;
  const worker=new Worker(`const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:data=>parentPort.postMessage(data)};import(${JSON.stringify(url)}).then(()=>{parentPort.on('message',data=>self.onmessage({data}));parentPort.postMessage({type:'ready'});});`,{eval:true});
  const messages=[];
  worker.on('message',message=>messages.push(message));
  const waitFor=predicate=>new Promise((resolve,reject)=>{
    const previous=messages.find(predicate);if(previous)return resolve(previous);
    const cleanup=()=>{clearTimeout(timer);worker.off('message',receive);worker.off('error',failed);};
    const receive=message=>{if(predicate(message)){cleanup();resolve(message);}};
    const failed=error=>{cleanup();reject(error);};
    const timer=setTimeout(()=>failed(Error('Member worker timed out')),20000);
    worker.on('message',receive);worker.on('error',failed);
  });
  try{
    await waitFor(m=>m.type==='ready');
    const names=['A','B','C'];
    const config={eventId:'worker-members',startDateTime:'2030-01-01T12:00',utcOffsetMinutes:540,durationMinutes:6,
      model:'A',baseEntriesPerMinute:12,reportProbability:1,reportDelayMin:0,reportDelayMax:0,
      pools:names.map(id=>({id,memberIds:[id],label:id,prizeId:'hi',venue:'East',p:.3,capacity:100,weight:1})),
      memberWave:{enabled:true,releaseEnabled:true,probabilityEnabled:false,demandEnabled:true,herdingEnabled:true,
        rules:names.map((id,i)=>({id:'release-'+id,kind:'release',scope:'member',targetIds:[id],start:i*2,end:(i+1)*2,amount:100,amountMode:'count',rollover:false,groupMode:'individual'})),
        behavior:{enabled:true,plans:names.map((id,i)=>({id:'plan-'+id,start:i*2,end:(i+1)*2,mode:'redistribute',fraction:.8,from:{},to:{memberIds:[id]}})),followRules:[]}}};
    const options={trials:30,seed:'worker-rotation',scenarios:['release','follow','random','combined'],
      pattern:{strictLead:true,windows:names.map((id,i)=>({memberId:id,start:i*2,end:(i+1)*2,minReports:1,minShare:0}))}};
    const expected=runMemberComparison(config,options);
    const source=structuredClone(config);
    worker.postMessage({id:'first',type:'comparison',config,options});
    const result=await waitFor(m=>m.id==='first'&&['result','error'].includes(m.type));
    assert.equal(result.type,'result',result.error);
    assert.deepEqual(result.result,expected);
    assert.deepEqual(config,source);
    assert.equal(result.result.models.length,4);
    assert.ok(result.result.models.every(model=>model.capacity===300&&model.baselineEntriesPerMinute===12));
    assert.ok(messages.some(m=>m.id==='first'&&m.type==='progress'));
    worker.postMessage({id:'repeat',type:'comparison',config,options});
    const repeated=await waitFor(m=>m.id==='repeat'&&['result','error'].includes(m.type));
    assert.equal(repeated.type,'result',repeated.error);
    assert.deepEqual(repeated.result,result.result);
    worker.postMessage({id:'cancelled',type:'comparison',config,options:{...options,trials:10000}});
    await waitFor(m=>m.id==='cancelled'&&['progress','error'].includes(m.type));
    worker.postMessage({id:'cancelled',type:'cancel'});
    const cancelled=await waitFor(m=>m.id==='cancelled'&&['cancelled','error','result'].includes(m.type));
    assert.equal(cancelled.type,'cancelled',cancelled.error);
    worker.postMessage({id:'grid',type:'sensitivity',config,options:{...options,trials:2,parameter:'reportProbability',values:[0,1]}});
    const grid=await waitFor(m=>m.id==='grid'&&['result','error'].includes(m.type));
    assert.equal(grid.type,'result',grid.error);
    assert.equal(grid.result.rows.length,2);
    assert.ok(grid.result.rows[0].result.models.every(model=>model.frequency===0));
  }finally{await worker.terminate();}
});
