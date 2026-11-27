import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const dom=new JSDOM('<!doctype html><html><head><title>Initial</title><meta name="description" content="initial"></head><body></body></html>',{url:'https://raffle.test/'});
Object.assign(globalThis,{document:dom.window.document,localStorage:dom.window.localStorage});
const {t,getLocale,setLocale,localeNumber,localeTag,applyLocaleMetadata}=await import('../dist/i18n.js');

await test('all supported locales translate UI keys and interpolate dynamic parameters',()=>{
 const results=new Set();
 for(const lang of ['zh','ja','en']){
  assert.equal(setLocale(lang),true);assert.equal(getLocale(),lang);
  const title=t('抽选模拟器');results.add(title);assert.ok(title);
  const dynamic=t('{count} 个奖池',{count:53});assert.match(dynamic,/53/);assert.doesNotMatch(dynamic,/\{count\}/);
  if(lang!=='zh'){assert.notEqual(title,'抽选模拟器');assert.notEqual(dynamic,'53 个奖池');}
 }
 assert.equal(results.size,3);
 assert.equal(t('unknown-key:{value}',{value:42}),'unknown-key:42');
});

await test('metadata and numeric formatting follow locale without changing data values',()=>{
 for(const lang of ['zh','ja','en']){
  setLocale(lang);applyLocaleMetadata();assert.equal(document.documentElement.lang,localeTag());
  assert.match(document.title,/Raffle Lab/);assert.ok(document.querySelector('meta[name="description"]').content.length>15);
  assert.equal(localeNumber(12345.6,{maximumFractionDigits:1}),new Intl.NumberFormat(localeTag(),{maximumFractionDigits:1}).format(12345.6));
  if(lang==='en')assert.doesNotMatch(document.title+document.querySelector('meta[name="description"]').content,/[\u3400-\u9fff\u3040-\u30ff]/);
 }
});

await test('saved locale reloads and unsupported locale does not corrupt preference',async()=>{
 setLocale('ja');assert.equal(localStorage.getItem('raffle-lab-locale'),'ja');assert.equal(setLocale('xx'),false);assert.equal(getLocale(),'ja');
 const reload=await import('../dist/i18n.js?reload=ja');assert.equal(reload.getLocale(),'ja');
 localStorage.setItem('raffle-lab-locale','unsupported');const fallback=await import('../dist/i18n.js?reload=invalid');assert.equal(fallback.getLocale(),'zh');
});
