import test from 'node:test';
import assert from 'node:assert/strict';
import {translateData} from '../dist/data-i18n.js';
import suiatsu from '../dist/suiatsu.js';
import {events} from '../dist/data.js';
import {draw,newSession,probability,monteCarlo} from '../dist/engine.js';

const allEvents=[suiatsu,...events];
test('all built-in event facts and evidence explanations have Japanese and English display translations',()=>{
 const before=JSON.stringify(allEvents);
 for(const event of allEvents){
  const fields=[event.description,event.mechanism,event.assumptionsNote,...event.sources.flatMap(s=>[s.title,s.note]),...event.pools.flatMap(p=>[p.prizeName,p.venue])];
  for(const source of fields){
   assert.equal(translateData(source,'zh'),source);
   for(const locale of ['ja','en']){
    const translated=translateData(source,locale);
    assert.equal(typeof translated,'string');assert.ok(translated.length>0);
    // The official Japanese place name 大阪 is already correct in Japanese.
    if(!(locale==='ja'&&source==='大阪'))assert.notEqual(translated,source,`${locale} missing: ${source}`);
   }
  }
 }
 assert.equal(JSON.stringify(allEvents),before,'display translation never rewrites event records');
});

test('translated SUIATSU facts retain uncertainty and mixed result mechanisms',()=>{
 const en=translateData(suiatsu.assumptionsNote,'en'),ja=translateData(suiatsu.assumptionsNote,'ja');
 assert.match(en,/interim/);assert.match(en,/not final first-week/);assert.match(en,/not measured popularity or official odds/);
 assert.match(ja,/速報/);assert.match(ja,/公式確率ではありません/);
 for(const locale of ['ja','en'])assert.notEqual(translateData(suiatsu.mechanism,locale),suiatsu.mechanism);
 assert.match(translateData(suiatsu.mechanism,'en'),/later notification/);
 assert.match(translateData(suiatsu.mechanism,'en'),/delivery/);
});

test('engine outcome explanations and data errors translate without changing outcome snapshots',()=>{
 const reasons=new Set();
 for(const model of ['fixed','sequence','codes','finite','time','dynamic']){
  let s=newSession('localized');const c={model,p:1,seats:1,winningCodes:['WIN'],winningNumbers:[1],windowQuota:1,windowSize:100,drift:-.2};
  for(let n=0;n<2;n++){s=draw(s,c,{code:'WIN',slot:'1'});reasons.add(s.history.at(-1).reason);}
 }
 reasons.add(probability(suiatsu,suiatsu.pools[0],{sales:0}).warning);
 reasons.add(monteCarlo({model:'codes',p:.1},{trials:1,draws:1}).warning);
 for(const source of reasons)for(const lang of ['ja','en'])assert.notEqual(translateData(source,lang),source);
 assert.equal(translateData('validRate超出范围','en'),'Valid-code ratio is out of range');
 assert.equal(translateData('场次日期须为 YYYY-MM-DD 或 null','ja'),'開催日は YYYY-MM-DD または null にしてください');
 assert.match(translateData('奖池记录包含未知键 demo-pool','en'),/demo-pool$/);
 assert.equal(translateData('第 4 抽 outcome 不一致','en'),'Entry 4: outcome does not match');
 assert.equal(translateData('记录回放验证失败','ja'),'履歴の再現検証に失敗しました');
});

test('official names, IDs, codes and manually supplied descriptions pass through unchanged',()=>{
 for(const source of ['大平祥生','川尻蓮','Bang Chan','Stray Kids','Unit A · Bang Chan / Lee Know','skz-suiatsu-sign-bang-chan-kanto','MY-CODE-123','我自己添加的来源备注','User source text','custom格式无效']){
  for(const lang of ['zh','ja','en'])assert.equal(translateData(source,lang),source);
 }
 assert.equal(translateData(null,'en'),null);assert.equal(translateData(undefined,'ja'),undefined);assert.equal(translateData(53,'en'),53);
 assert.equal(translateData('全员','unknown'),'全员');
});
