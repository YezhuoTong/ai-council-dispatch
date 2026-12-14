import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { portraitIndex, riders, portraits } from '../src/renderer/portraits.ts';

const helmet = role => riders[portraitIndex(role, 'riders')].key;
test('骑士图集的顺序、职位与默认头像一一对应', () => {
  const png = readFileSync(new URL('../src/renderer/assets/riders.png',import.meta.url));
  assert.equal(png.readUInt32BE(16) / 4, png.readUInt32BE(20) / 3);
  assert.deepEqual(riders.map(r=>r.key), ['faiz-blaster','faiz-axel','faiz','kaixa','delta','psyga',
    'orga','build','double','geats','decade','kuuga']);
  assert.deepEqual(portraits.map(({role:id})=>helmet({id})), ['faiz-blaster','kaixa','faiz','build',
    'delta','faiz-axel','decade','double','geats','psyga','orga','kuuga']);
  assert.equal(helmet({id:'local-id',runtime:'claude',name:'Claude 顾问'}),'psyga');
  assert.equal(helmet({id:'claude-opus-guest',runtime:'antigravity',name:'临时Claude顾问'}),'orga');
  assert.equal(helmet(undefined),'kuuga');
});
test('自选骑士不会影响动物，互换图集时忽略不属于该图集的标识', () => {
  for (const {key} of riders) {
    const role={id:'manager',portrait:'cat',riderPortrait:key};
    assert.equal(helmet(role),key);
    assert.equal(portraits[portraitIndex(role)].key,'cat');
  }
  const bad={id:'manager',portrait:'orga',riderPortrait:'fox'};
  assert.equal(helmet(bad),'faiz-blaster');
  assert.equal(portraits[portraitIndex(bad,'animals')].key,'lion');
});
