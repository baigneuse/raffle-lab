import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createWaveStorage, WAVE_LOCAL_LIMIT_BYTES, WAVE_STORAGE_DATABASE, WAVE_STORAGE_STORE, waveStorageErrorReason } from '../dist/wave-storage.js';
import { createWave, manualWaveDraw, replayWave } from '../dist/wave-engine.js';

const error = name => new DOMException(name, name);
function memoryStorage() {
  const map=new Map();
  return {map,writes:0,removed:[],readError:null,writeError:null,
    getItem(k){if(this.readError)throw this.readError;return map.get(k)??null;},
    setItem(k,v){this.writes++;if(this.writeError)throw this.writeError;map.set(k,String(v));},
    removeItem(k){this.removed.push(k);map.delete(k);},
  };
}
const config={eventId:'event',model:'A',durationMinutes:10,startDateTime:'2030-01-01T12:00',utcOffsetMinutes:540,baseEntriesPerMinute:0,pools:[{id:'one',p:.2,capacity:20,weight:1}]};
function record(tickets=1) {
  let state=createWave(config,'storage-test');
  for(let i=0;i<tickets;i++)state=manualWaveDraw(state,'one',{advanceSeconds:0});
  return {version:1,draft:state.config,session:state,selectedPool:'one',trace:{snapshot:{state:structuredClone(state)}},memberView:{metric:'reports'}};
}
function injectWrites(factory, controller) {
  return {open(...args){
    const request=factory.open(...args);
    request.addEventListener('success',()=>{
      const db=request.result, original=db.transaction.bind(db);
      db.transaction=(name,mode)=>{
        const tx=original(name,mode);
        if(mode==='readwrite'&&controller.error){
          const objectStore=tx.objectStore.bind(tx);
          tx.objectStore=(name)=>{const store=objectStore(name);store.put=()=>{throw controller.error;};return store;};
        }
        return tx;
      };
    });
    return request;
  }};
}
async function putRaw(factory,id,value){
  await new Promise((resolve,reject)=>{
    const req=factory.open(WAVE_STORAGE_DATABASE,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(WAVE_STORAGE_STORE);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{const db=req.result,tx=db.transaction(WAVE_STORAGE_STORE,'readwrite');tx.objectStore(WAVE_STORAGE_STORE).put(value,id);tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);};
  });
}

test('small healthy local writes commit synchronously and preserve complete legacy data',async()=>{
  const local=memoryStorage(),s=createWaveStorage('event',{indexedDB:null,localStorage:local});
  assert.equal(s.ready,true);assert.equal(s.hasDatabase,false);
  const data=record(2),promise=s.save(data);
  assert.deepEqual(JSON.parse(local.getItem('raffle-wave-v1:event')),data);
  assert.equal(await promise,true);assert.equal(s.status.state,'saved');assert.equal(s.status.backend,'local');
  assert.deepEqual(await createWaveStorage('event',{indexedDB:null,localStorage:local}).load(),data);
});

test('one-pool records survive full local storage through transactional IndexedDB migration',async()=>{
  const local=memoryStorage(),factory=new IDBFactory(),old=record();
  local.setItem('raffle-wave-v1:event',JSON.stringify(old));
  local.setItem('raffle-wave-v1:another','other-event');local.setItem('raffle-lab-v1','basic');local.setItem('raffle-lab-wave-observations-v1','evidence');
  local.writeError=error('QuotaExceededError');
  const statuses=[],s=createWaveStorage('event',{indexedDB:factory,localStorage:local,onStatus:v=>statuses.push(v)});
  assert.equal(s.ready,false);assert.deepEqual(await s.load(),old);
  const current=record(4);assert.equal(await s.save(current),true);
  assert.equal(local.getItem('raffle-wave-v1:event'),null);
  assert.deepEqual(local.removed,['raffle-wave-v1:event']);
  assert.equal(local.getItem('raffle-wave-v1:another'),'other-event');assert.equal(local.getItem('raffle-lab-v1'),'basic');assert.equal(local.getItem('raffle-lab-wave-observations-v1'),'evidence');
  const restored=await createWaveStorage('event',{indexedDB:factory,localStorage:local}).load();
  assert.deepEqual(restored,current);assert.ok(replayWave(restored.session).valid);
  assert.equal(statuses.some(v=>v.state==='error'),false);assert.equal(statuses.at(-1).backend,'indexeddb');
});

test('denied local writes use IndexedDB without falsely reporting a quota error',async()=>{
  const local=memoryStorage(),factory=new IDBFactory();local.writeError=error('SecurityError');
  const s=createWaveStorage('event',{localStorage:local,indexedDB:factory});await s.load();
  assert.equal(await s.save(record()),true);assert.deepEqual(s.status,{state:'saved',backend:'indexeddb',reason:null,errorName:null});
});

test('large histories and saved timing snapshots migrate intact instead of being truncated',async()=>{
  const local=memoryStorage(),factory=new IDBFactory(),s=createWaveStorage('event',{localStorage:local,indexedDB:factory});await s.load();
  const data=record(7);data.trace.largeSnapshotEvidence='x'.repeat(WAVE_LOCAL_LIMIT_BYTES);const exact=structuredClone(data);
  const pending=s.save(data);data.trace.largeSnapshotEvidence='changed after save';
  assert.equal(local.writes,0);assert.equal(await pending,true);
  const restored=await createWaveStorage('event',{localStorage:local,indexedDB:factory}).load();
  assert.deepEqual(restored,exact);assert.equal(restored.session.manual.history.length,7);
});

test('failed database migration retains the old local record and retries the immutable latest snapshot',async()=>{
  const local=memoryStorage(),rawFactory=new IDBFactory(),control={error:error('QuotaExceededError')},factory=injectWrites(rawFactory,control),old=record();
  local.setItem('raffle-wave-v1:event',JSON.stringify(old));local.writeError=error('QuotaExceededError');
  const s=createWaveStorage('event',{localStorage:local,indexedDB:factory});await s.load();
  const newer=record(3),expected=structuredClone(newer);
  assert.equal(await s.save(newer),false);assert.equal(s.status.reason,'quota');assert.deepEqual(JSON.parse(local.getItem('raffle-wave-v1:event')),old);assert.deepEqual(local.removed,[]);
  newer.session.manual.count=999;control.error=null;
  assert.equal(await s.retry(),true);assert.equal(local.getItem('raffle-wave-v1:event'),null);
  assert.deepEqual(await createWaveStorage('event',{localStorage:local,indexedDB:rawFactory}).load(),expected);
});

test('rapid saves coalesce in order and only the latest request announces saved',async()=>{
  const local=memoryStorage(),factory=new IDBFactory(),statuses=[];local.writeError=error('QuotaExceededError');
  const s=createWaveStorage('event',{localStorage:local,indexedDB:factory,onStatus:x=>statuses.push(x)});await s.load();statuses.length=0;
  const pending=[];
  for(let i=1;i<=100;i++)pending.push(s.save({version:1,number:i}));
  assert.ok((await Promise.all(pending)).every(Boolean));
  assert.equal(statuses.filter(x=>x.state==='saved').length,1);
  assert.deepEqual(await createWaveStorage('event',{localStorage:local,indexedDB:factory}).load(),{version:1,number:100});
});

test('a committed database record stays authoritative over a stale leftover legacy copy',async()=>{
  const local=memoryStorage(),factory=new IDBFactory(),s=createWaveStorage('event',{localStorage:local,indexedDB:factory});await s.load();
  local.writeError=error('QuotaExceededError');await s.save(record(3));local.writeError=null;
  local.setItem('raffle-wave-v1:event',JSON.stringify(record(1)));
  const second=createWaveStorage('event',{localStorage:local,indexedDB:factory});assert.equal((await second.load()).session.manual.count,3);
  await second.save(record(4));assert.equal(second.status.backend,'indexeddb');assert.equal(local.getItem('raffle-wave-v1:event'),null);
});

test('database load failure blocks every write until recovery, preserving an unseen newer record',async()=>{
  const local=memoryStorage(),factory=new IDBFactory(),latest=record(5);await putRaw(factory,'event',{version:1,serialized:JSON.stringify(latest)});
  const controller={blocked:true},wrapped={open(...args){if(controller.blocked)throw error('SecurityError');return factory.open(...args);}};
  local.setItem('raffle-wave-v1:event',JSON.stringify(record()));const original=local.getItem('raffle-wave-v1:event');
  const s=createWaveStorage('event',{localStorage:local,indexedDB:wrapped});
  await assert.rejects(s.load(),{name:'SecurityError'});assert.equal(s.ready,false);assert.equal(s.status.reason,'blocked');assert.equal(await s.save(record(2)),false);assert.equal(local.getItem('raffle-wave-v1:event'),original);
  controller.blocked=false;assert.deepEqual(await s.load(),latest);assert.equal(s.ready,true);assert.equal(await s.save(record(6)),true);
});

test('blocked, absent, serialization and unexpected failures are distinguished from capacity errors',async()=>{
  for(const [failure,reason]of [[error('SecurityError'),'blocked'],[error('QuotaExceededError'),'quota'],[new Error('broken implementation'),'unknown']]){
    const local=memoryStorage();local.writeError=failure;const s=createWaveStorage('event',{localStorage:local,indexedDB:null});
    assert.equal(await s.save(record()),false);assert.equal(s.status.reason,reason);
  }
  const missing=createWaveStorage('event',{localStorage:null,indexedDB:null});assert.equal(await missing.save(record()),false);assert.equal(missing.status.reason,'unavailable');
  const local=memoryStorage(),s=createWaveStorage('event',{localStorage:local,indexedDB:null}),circular={};circular.self=circular;
  assert.equal(await s.save(circular),false);assert.equal(s.status.reason,'serialization');assert.equal(local.writes,0);
  assert.equal(waveStorageErrorReason({code:1014}),'quota');
});

test('separate events share a database without overwriting each other',async()=>{
  const local=memoryStorage(),factory=new IDBFactory();local.writeError=error('QuotaExceededError');
  const a=createWaveStorage('event-a',{localStorage:local,indexedDB:factory}),b=createWaveStorage('event-b',{localStorage:local,indexedDB:factory});await Promise.all([a.load(),b.load()]);
  await Promise.all([a.save({version:1,marker:'a'}),b.save({version:1,marker:'b'})]);
  assert.deepEqual(await a.load(),{version:1,marker:'a'});assert.deepEqual(await b.load(),{version:1,marker:'b'});
});

test('invalid database records are preserved for recovery instead of overwritten as an empty session',async()=>{
  const local=memoryStorage(),factory=new IDBFactory();await putRaw(factory,'event',{version:99,serialized:'unknown future format'});
  const s=createWaveStorage('event',{localStorage:local,indexedDB:factory});await assert.rejects(s.load(),{name:'DataError'});
  assert.equal(s.status.reason,'serialization');assert.equal(s.ready,false);assert.equal(await s.save(record()),false);assert.equal(local.writes,0);
});


test('malformed legacy records cannot be replaced by a new empty world',async()=>{
  for(const factory of [null,new IDBFactory()]){
    const local=memoryStorage();local.setItem('raffle-wave-v1:event','{"unfinished":');
    const s=createWaveStorage('event',{localStorage:local,indexedDB:factory});
    assert.throws(()=>s.readLocal(),SyntaxError);assert.equal(s.status.reason,'serialization');
    await assert.rejects(s.load(),SyntaxError);assert.equal(s.ready,false);assert.equal(s.status.reason,'serialization');
    assert.equal(await s.save(record()),false);assert.equal(local.getItem('raffle-wave-v1:event'),' {"unfinished":'.trim());assert.deepEqual(local.removed,[]);
  }
});

test('a previously unreadable legacy record is retained after fallback saves new progress',async()=>{
  const local=memoryStorage(),factory=new IDBFactory();local.setItem('raffle-wave-v1:event',JSON.stringify(record()));local.readError=error('SecurityError');
  const s=createWaveStorage('event',{localStorage:local,indexedDB:factory});assert.equal(await s.load(),null);
  assert.equal(await s.save(record(3)),true);assert.deepEqual(local.removed,[]);
  local.readError=null;assert.equal(JSON.parse(local.getItem('raffle-wave-v1:event')).session.manual.count,1);
  assert.equal((await createWaveStorage('event',{localStorage:local,indexedDB:factory}).load()).session.manual.count,3);
});
