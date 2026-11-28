import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { replayWave, manualWaveDraw, migrateWaveState } from '../dist/wave-engine.js';

const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/wave-v2-before-members.json',import.meta.url),'utf8'));
for(const saved of fixture.states){
  test(`saved pre-member V2 model ${saved.config.model} replays byte-for-byte and can continue`,()=>{
    const before=structuredClone(saved);
    const replay=replayWave(saved);
    assert.equal(replay.valid,true,JSON.stringify(replay.mismatches));
    assert.deepEqual(replay.state,saved);
    const migrated=migrateWaveState(saved);
    assert.deepEqual(migrated,saved);
    const continued=manualWaveDraw(saved,'a',{advanceSeconds:5});
    assert.deepEqual(continued.manual.history.slice(0,-1),saved.manual.history);
    assert.equal(continued.manual.count,saved.manual.count+1);
    assert.equal(replayWave(continued).valid,true);
    assert.deepEqual(saved,before);
  });
}
