import test from 'node:test';
import assert from 'node:assert/strict';
import event from '../dist/suiatsu.js';
import { aggregateMemberObservations, getMemberObservationComparison, summarizeObservedMemberPattern } from '../dist/wave-member-observations.js';

const options = {event,startDateTime:'2026-11-28T12:00',utcOffsetMinutes:540};
const row = (id, extra={}) => ({ id,eventId:event.id,member:'Lee Know',prize:'个人击掌会',venue:'关东 · 涩谷',
  reportedAt:'2026-11-28T15:00:00+09:00',appliedAt:null,entries:null,wins:null,outcome:'win',source:'manual evidence',...extra });

test('member observation bridge reuses image deduplication without inventing winner counts or denominators',()=>{
  const hash='a'.repeat(64);
  const result=aggregateMemberObservations([
    row('one',{attachmentHash:hash}),row('copy',{attachmentHash:hash}),row('forward',{forwarded:true}),
    row('loss',{outcome:'loss',wins:0,entries:12}),row('outside',{eventId:'other-activity'}),
  ],options);
  assert.equal(result.totals['Lee Know'].winningReportRows,1);
  assert.equal(result.totals['Lee Know'].losingReportRows,1);
  assert.equal(result.totals['Lee Know'].knownWins,0);
  assert.equal(result.totals['Lee Know'].unknownWinRows,1);
  assert.equal(result.totals['Lee Know'].knownEntries,12);
  assert.equal(result.totals['Lee Know'].populationWinRate,null);
  assert.equal(result.populationWinRate,null);
  assert.equal(result.excluded.length,3);
  assert.equal(result.bins[0].start,180);
});

test('configured group reports are fractionally attributed once or shown separately, never multiplied into several wins',()=>{
  const rows=[row('group',{member:'Unit A · Bang Chan / Lee Know',prize:'组合击掌会',wins:2,entries:10})];
  const fraction=aggregateMemberObservations(rows,options);
  assert.equal(fraction.totals['Lee Know'].winningReportRows,.5);
  assert.equal(fraction.totals['Bang Chan'].winningReportRows,.5);
  assert.equal(Object.values(fraction.totals).reduce((n,x)=>n+x.knownWins,0),2);
  const separate=aggregateMemberObservations(rows,{...options,groupAttribution:'separate'});
  assert.equal(separate.totals['group:unit-a'].winningReportRows,1);
  assert.equal(separate.totals['Lee Know'],undefined);
  const filtered=aggregateMemberObservations(rows,{...options,memberIds:['Lee Know']});
  assert.equal(filtered.totals['Lee Know'].winningReportRows,.5);
});

test('unknown identities and dates remain unplaced and time basis never substitutes report time for an unknown application time',()=>{
  const rows=[row('unknown',{member:'unreadable'}),row('no-time',{reportedAt:null}),row('known')];
  const reported=aggregateMemberObservations(rows,options);
  assert.equal(reported.unresolved.length,2);
  assert.equal(reported.placed.length,1);
  assert.equal(reported.records[0].row.member,'unreadable');
  const applied=aggregateMemberObservations(rows,{...options,timeBasis:'appliedAt'});
  assert.equal(applied.placed.length,0);
  assert.equal(applied.unresolved.length,3);
});

test('official multilingual labels resolve from configured data while inconsistent or ambiguous categories remain unknown',()=>{
  const result=aggregateMemberObservations([
    row('english',{prize:'Individual hi-touch',venue:'Kanto · Shibuya'}),
    row('japanese',{prize:'個別ハイタッチ会',venue:'関東 · 渋谷'}),
    row('conflict',{prize:'组合击掌会'}),
  ],{...options,prizeIds:['hi-touch']});
  assert.equal(result.totals['Lee Know'].winningReportRows,2);
  const inconsistent=aggregateMemberObservations([row('conflict',{prize:'组合击掌会'})],options);
  assert.equal(inconsistent.placed.length,0);
  assert.ok(inconsistent.unresolved[0].reasons.includes('inconsistent-member-prize-or-venue'));
  const ambiguous={id:'different',pools:[{id:'p1',member:'Same name',memberIds:['id1'],prizeId:'p',prizeName:'P',venue:'V'},
    {id:'p2',member:'Same name',memberIds:['id2'],prizeId:'p',prizeName:'P',venue:'V'}]};
  assert.equal(aggregateMemberObservations([row('ambiguous',{eventId:'different',member:'Same name',prize:'P',venue:'V'})],{...options,event:ambiguous}).unresolved.length,1);
});

test('observed rotation describes exact report-time windows without assigning a model probability',()=>{
  const rows=[row('a'),row('b',{member:'HAN',reportedAt:'2026-11-28T18:00:00+09:00'}),row('c',{member:'Bang Chan',reportedAt:'2026-11-28T20:30:00+09:00'})];
  const pattern={strictLead:true,windows:[{memberId:'Lee Know',start:180,end:270,minReports:1,minShare:.5},
    {memberId:'HAN',start:360,end:420,minReports:1,minShare:.5},{memberId:'Bang Chan',start:510,end:570,minReports:1,minShare:.5}]};
  const result=getMemberObservationComparison(rows,{event,config:options,pattern});
  assert.equal(result.pattern.sampleMatches,true);
  assert.equal(result.pattern.modelProbability,null);
  assert.equal(result.pattern.frequency,null);
  assert.equal(result.pattern.populationWinRate,null);
  const incomplete=aggregateMemberObservations([...rows,row('unknown',{member:''})],options);
  assert.equal(summarizeObservedMemberPattern(incomplete,pattern).sampleMatches,null);
  assert.equal(getMemberObservationComparison([],{event,config:options,pattern}).pattern.sampleMatches,null);
});

test('member labels resembling object properties remain ordinary evidence labels',()=>{
  const configured={id:'safe',pools:[{id:'safe-pool',member:'constructor',memberIds:['constructor'],prizeId:'p',prizeName:'P',venue:'V'}]};
  const result=aggregateMemberObservations([row('safe',{eventId:'safe',member:'constructor',prize:'P',venue:'V'})],{...options,event:configured});
  assert.equal(result.totals.constructor.winningReportRows,1);
  assert.equal(Object.prototype.winningReportRows,undefined);
  assert.equal(Object.winningReportRows,undefined);
});
