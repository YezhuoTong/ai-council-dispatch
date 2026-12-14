import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveredAdvice, orderedAdvice } from '../src/renderer/advice-pair.ts';

function fixture() {
  const c='conversation';
  const parent={id:'parent',conversationId:c,spec:{independent:true},allowed:['idea','audit']};
  const children=['audit','idea'].map(roleId=>({id:'job-'+roleId,parentId:parent.id,roleId,conversationId:c}));
  const event=(type,taskId,seq,attemptId,payload)=>({id:type+seq,type,taskId,seq,attemptId,payload,conversationId:c});
  const inbox=event('inbox',parent.id,10,'continuation',{children:children.map(t=>t.id)});
  const byTask=new Map(children.map((t,i)=>{
    const payload={summary:'同标题，不同原文 '+t.roleId,checks:['检查'],unresolved:i===0?['待人工核实']:[]};
    return [t.id,[
      event('receipt',t.id,1,'incomplete-'+t.id,{summary:'被中断的上一轮',checks:[],unresolved:[]}),
      event('receipt',t.id,3+i,'accepted-'+t.id,payload),
      event('result',t.id,6+i,'accepted-'+t.id,{...payload,state:i===0?'needs_review':'completed'}),
    ]];
  }));
  return {parent,inbox,children,byTask,pair:()=>deliveredAdvice(parent,inbox,children,byTask),
    resolve:saved=>orderedAdvice(parent,inbox,children,byTask,saved)};
}

test('旧批次只取与终态匹配的两份原生回执，按盲选编号呈现，忽略授权和接回顺序',()=>{
  const {byTask,pair,children}=fixture();
  byTask.get(children[0].id).push({...byTask.get(children[0].id)[1],seq:17,id:'later',payload:{summary:'接回之后的新轮次'}});
  children.reverse();
  const [audit,idea]=pair();
  assert.equal(idea.task.roleId,'idea');
  assert.equal(audit.receipt.id,'receipt3');
  assert.deepEqual(audit.unresolved,['待人工核实']);
  assert.deepEqual(idea.checks,['检查']);
});

function ballot({inbox, parent}, choice='b') {
  const receiptIds=['receipt3','receipt4'];
  return {id:'decision',type:'advice_choice',conversationId:parent.conversationId,seq:12,taskId:parent.id,
    attemptId:null,runtime:null,payload:{actor:'user',inboxId:inbox.id,choice,receiptIds,
      selectedReceiptIds:choice==='both'?receiptIds.slice():choice==='neither'?[]:[choice==='b'?receiptIds[1]:receiptIds[0]]}};
}

test('盲选前、揭晓时和重启后按同一组原生回执编号取出原文，支持同名方案与历史记录',()=>{
  for (const legacy of [true,false]) for (const choice of ['a','b','both','neither']) {
    const data=fixture();
    const {parent,inbox,byTask,children,resolve}=data;
    const record=ballot(data,choice);
    if (legacy) inbox.payload.children.reverse();
    else inbox.payload.receiptIds=record.payload.receiptIds.slice();
    children.reverse();
    const first='标题相同\n\n甲的具体内容', second='标题相同\n\n乙的具体内容';
    for (const t of children) for (const event of byTask.get(t.id).slice(1))
      event.payload.summary=t.roleId==='audit'?first:second;
    const blind=resolve();
    assert.equal(blind.record,null);
    assert.deepEqual(blind.pair.map(a=>a.summary),[first,second]);
    const saved=resolve(record);
    assert.equal(saved.record,record);
    assert.deepEqual(saved.pair,blind.pair);
    byTask.set(parent.id,[inbox,structuredClone(record)]);
    children.reverse(); parent.allowed.reverse();
    const reopened=resolve();
    assert.deepEqual(reopened,saved);
    assert.deepEqual(reopened.pair.filter(a=>record.payload.selectedReceiptIds.includes(a.receipt.id)).map(a=>a.summary),
      {a:[first], b:[second], both:[first,second], neither:[]}[choice]);
  }
});

test('独立建议存在错位编号、跨批回执或冲突的选择时禁止揭晓和引用',()=>{
  for (const corrupt of [
    ({inbox})=>inbox.payload.children.reverse(),
    ({inbox})=>inbox.payload.receiptIds.reverse(),
    ({inbox})=>{inbox.payload.receiptIds=null;},
    ({inbox})=>{inbox.payload.receiptIds[0]='receipt4';},
    ({record})=>{record.payload.selectedReceiptIds=['receipt3'];},
    ({record})=>{record.payload.choice='unknown';},
    ({record})=>{record.payload.receiptIds=['receipt4','receipt3'];record.payload.selectedReceiptIds=['receipt3'];},
    ({record})=>{record.payload.actor='agent';},
    ({record})=>{record.conversationId='other';},
    ({record})=>{record.taskId='other';},
    ({record})=>{record.attemptId='another';},
    ({record})=>{record.seq=9;},
    ({byTask,parent,record})=>byTask.get(parent.id).push({...record,id:'conflicting-choice'}),
    ({byTask})=>{byTask.get('job-idea')[1].taskId='job-audit';},
    ({byTask})=>{byTask.get('job-idea')[1].conversationId='other';},
    ({byTask})=>{byTask.get('job-idea')[1].id='receipt3';},
    ({byTask})=>{byTask.get('job-idea').push({...byTask.get('job-idea')[1],id:'another-receipt'});},
    ({byTask})=>{byTask.get('job-idea')[2].taskId='job-audit';},
    ({byTask})=>{byTask.get('job-idea')[2].conversationId='other';},
  ]) {
    const data=fixture();
    const record=ballot(data);
    data.inbox.payload.receiptIds=record.payload.receiptIds.slice();
    data.byTask.set(data.parent.id,[data.inbox,record]);
    corrupt({...data,record});
    assert.equal(data.resolve(),null,String(corrupt));
  }
});

test('普通派工、同职位、缺失结果、失败候选、跨任务和错轮次都不配为独立意见',()=>{
  const invalid=[
    ({parent})=>{parent.spec.independent=false;},
    ({children})=>{children[0].roleId=children[1].roleId;},
    ({inbox})=>{inbox.payload.children.pop();},
    ({byTask,children})=>{byTask.get(children[0].id).pop();},
    ({byTask,children})=>{byTask.get(children[0].id).at(-1).payload.state='failed';},
    ({children})=>{children[1].parentId='another-round';},
    ({children})=>{children[1].conversationId='another-chat';},
    ({byTask,children})=>{byTask.get(children[0].id).at(-1).attemptId='another-attempt';},
    ({byTask,children})=>{byTask.get(children[0].id).at(-1).payload.summary='随后改写的内容';},
  ];
  for (const change of invalid) {
    const scenario=fixture(); change(scenario); assert.equal(scenario.pair(),null);
  }
});
