import test from 'node:test';
import assert from 'node:assert/strict';
import { planMix,filterGroups,asQuote,assertVerifiedPicks } from '../src/renderer/decision-mix.ts';

function data() {
  const origins=new Map();
  const groups=[1,2,3].map(number=>{
    const inboxId='i'+number;
    const entries=['A','B'].map(slot=>{
      const id=slot+number;
      const origin={inboxId,groupNumber:number,receiptId:id};
      for(const key of [id,'result'+id]) origins.set(key,origin);
      const source={receipt:{id},task:{id:'task'+id,role:{name:'作者'+id}},summary:'同标题\n相同的正文'};
      return {source,slot,selected:number===1?slot==='A':number===2,deliveries:[]};
    });
    return {number,inbox:{id:inboxId},question:'需求'+number,record:{payload:{reason:'理由'+number}},entries};
  });
  const a=groups.map(group=>({group,entry:group.entries[0]}));
  const citations=a.map(c=>({...asQuote(c),advice:{...origins.get(c.entry.source.receipt.id),selected:c.entry.selected,slot:'A'}}));
  return {groups,origins,a,citations};
}
test('勾选顺序与组号独立，重复勾选、同文异源、结果别名、节选分别处理',()=>{
  const {groups,origins,citations}=data();
  const mix=(items,requested)=>planMix(groups,origins,items,requested);
  const picked=mix([],['A2','A1','A2']);
  assert.deepEqual(picked.picks.map(x=>asQuote(x).eventId),['A2','A1']);
  const existing={...citations[1],eventId:'resultA2'};
  assert.deepEqual(mix([existing],['A1','A2']).picks.map(x=>asQuote(x).eventId),['A1']);
  assert.match(mix([{...existing,text:'同标题'}],['A2']).error,/节选/);
  assert.match(mix([citations[2]],['A2']).error,/未选/);
  assert.ok(mix([],['B1']).error);
  assert.ok(mix([],['forged']).error);
});
test('超限提示在写入前覆盖单项、总长和值为16的边界',()=>{
  const {groups,origins}=data();
  const mix=(items,requested)=>planMix(groups,origins,items,requested);
  groups[0].entries[0].source.summary='文'.repeat(16000);
  groups[1].entries[0].source.summary='人'.repeat(16000);
  assert.equal(mix([],['A1','A2']).error,'');
  assert.match(mix([{kind:'check',summary:'验'}],['A1','A2']).error,/32000/);
  groups[0].entries[0].source.summary+='字';
  assert.match(mix([],['A1']).error,/16000/);
  const old=Array.from({length:15},(_,i)=>({kind:'quote',eventId:'plain'+i,text:'片段'}));
  assert.equal(mix(old,['A2']).error,'');
  assert.match(mix(old,['A2','B2']).error,/16 项/);
});
test('只读核对逐项保护旧草稿与新加入的组合，调换同文、错作者或无取舍均拒绝',()=>{
  const {a,citations:[first,second,other],origins}=data();
  const check=(prior,items,source=origins)=>assertVerifiedPicks([a[1]],items,prior,source);
  check([first],[first,second]);
  const plain={kind:'quote',text:'原文',eventId:'x',taskId:'t',roleName:'人'};
  check([plain],[plain,{...second,advice:{...second.advice,groupNumber:undefined}}]);
  assert.throws(()=>check([first],[second,first]));
  assert.throws(()=>check([first],[first,{...second,advice:{...second.advice,groupNumber:1}}]));
  assert.throws(()=>check([{...first,roleName:'假作者'}],[first,second]));
  assert.throws(()=>check([first],[first,second],new Map()));
  assert.throws(()=>check([other],[other,second]));
  assert.throws(()=>check([first],[first,first]));
  assert.throws(()=>check([first],[first]));
});
test('未揭晓作者和内容不能被搜索探知，多个关键词仅共同命中同一方案',()=>{
  const {groups}=data();
  groups[2].record=null;
  assert.equal(filterGroups(groups,'all','作者A3').length,0);
  assert.equal(filterGroups(groups,'open','同标题').length,0);
  assert.equal(filterGroups(groups,'open','需求3').length,1);
  assert.equal(filterGroups(groups,'chosen','需求1 作者B1').length,0);
  assert.equal(filterGroups(groups,'idle','理由2 作者B2').length,1);
  assert.equal(filterGroups(groups,'all','作者A1 作者B1').length,0);
});
