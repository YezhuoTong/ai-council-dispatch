import test from 'node:test';
import assert from 'node:assert/strict';
import { matchMentions, shortcutFor } from '../src/renderer/mention-search.ts';
const roles = [
  {id:'manager',name:'项目经理',model:'gpt-6.3-astra',runtime:'codex'},
  {id:'ideator',name:'点子王',model:'gemini-4-neon',runtime:'antigravity'},
  {id:'frontend',name:'前端设计师',model:'gpt-6.3-astra',runtime:'codex'},
  {id:'claude-opus-guest',name:'临时Claude顾问',model:'claude-opus-5-5',runtime:'antigravity'},
];
const ids = (q,rows=roles) => matchMentions(rows,q,'riders',true).map(r=>r.id);
test('职位名优先，支持拼音首字母、全拼与全角英文字母，改名后旧拼音失效',()=>{
  assert.deepEqual(ids('qdsjs'),['frontend']);
  assert.deepEqual(ids('ｄｚｗ'),['ideator']);
  assert.deepEqual(ids('dianziwang'),['ideator']);
  assert.deepEqual(ids('lscgw'),['claude-opus-guest']);
  assert.deepEqual(ids('dzw',[...roles,{id:'literal',name:'DZW'}]),['literal']);
  assert.deepEqual(ids('dzw',[{...roles[1],name:'临时调研员'}]),[]);
  assert.equal(shortcutFor('临时 Claude 顾问'),'lsgw');
  assert.equal(shortcutFor('constructor'),undefined);
});
test('模型和骑士名称仅查找真实候选，同名不合并，混搭随头像更新',()=>{
  assert.deepEqual(ids('faiz'),['manager','ideator','frontend']);
  assert.deepEqual(ids('秒表'),['ideator']);
  assert.deepEqual(ids('天帝'),[]);
  assert.deepEqual(ids('地帝'),['claude-opus-guest']);
  assert.deepEqual(ids('Opus5.5'),['claude-opus-guest']);
  assert.deepEqual(ids('gemini'),['ideator']);
  assert.deepEqual(ids('gpt'),['manager','frontend']);
  const mixed = roles.map(r=>({...r,riderPortrait:'animals:fox'}));
  assert.deepEqual(ids('faiz',mixed),[]);
  assert.deepEqual(ids('赤狐',mixed),roles.map(r=>r.id));
  assert.deepEqual(ids('dzw',[roles[1],{...roles[1],id:'copy'}]),['ideator','copy']);
  assert.deepEqual(ids('-'),[]);
});

test('完整姓名排在包含该姓名的职位之前，同名项维持自己的原始顺序', () => {
  const all = [roles[3], { id: 'old', name:'Claude 顾问' }, { id: 'new', name:'Claude-顾问' }];
  assert.deepEqual(ids('ＣＬＡＵＤＥ顾问', all), ['old','new','claude-opus-guest']);
  assert.deepEqual(ids('clgw', all), ['old','new']);
  assert.deepEqual(ids('claude', all), ['claude-opus-guest','old','new']);
  assert.deepEqual(ids('', all), ['claude-opus-guest','old','new']);
});
