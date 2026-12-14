import test from 'node:test';
import assert from 'node:assert/strict';
import { draftConflicts, keepPicked, sameDraftChoice } from '../src/renderer/advice-draft.ts';

function fixture(...votes) {
  const origins = new Map(), labels = new Map();
  for (const [i,vote] of votes.entries()) {
    const n = i+1;
    for (const slot of ['A','B']) {
      const receiptId = slot+n;
      for (const id of [receiptId,'result-'+receiptId]) {
        origins.set(id,{inboxId:'inbox-'+n,groupNumber:n,receiptId});
        labels.set(id,{slot,selected:vote === null ? null : vote.includes(slot)});
      }
    }
  }
  return {origins,labels,conflicts:items => draftConflicts(items,labels,origins)};
}
const quote = (eventId,text='同一段原文') => ({kind:'quote',eventId,text,taskId:'task-'+eventId,roleName:'同名职位'});
const capture = {kind:'capture',captureId:'screen',note:'原留言'};
const check = {kind:'check',runId:'check'};
function draft(items) {
  let state = items, writes = 0;
  const read = () => state;
  const write = next => {state = next; writes++;};
  return {read,write,get writes(){return writes;},apply:(view,c) => keepPicked(view,c,read,write)};
}

test('单选与草稿冲突才提示，未投票、都选、暂不选、普通引用及只含已选均安静',()=>{
  const {conflicts} = fixture('B',null,'AB','','A');
  const ok = [quote('B1'),capture,check,quote('A2'),quote('B2'),quote('A3'),quote('B3'),
    quote('A4'),quote('result-B4'),quote('A5'),quote('unknown')];
  assert.deepEqual(conflicts([]),[]);
  assert.deepEqual(conflicts(ok),[]);
  const issues = conflicts([...ok,quote('result-A1'),quote('B5')]);
  assert.deepEqual(issues.map(c=>[c.groupNumber,c.picked.slot,c.other.slot]),[[1,'B','A'],[5,'A','B']]);
});

test('只附了未选方案，即使另一组有同字母也仅提醒，不移除、不补选',()=>{
  const {conflicts} = fixture('B','B');
  const items = [quote('result-A1'),quote('B2'),quote('A1','节选')];
  const [issue] = conflicts(items), state = draft(items);
  assert.equal(issue.groupNumber,1);
  assert.equal(issue.keep.length,0);
  assert.equal(issue.drop.length,2);
  assert.equal(state.apply(items,issue),undefined);
  assert.equal(state.writes,0);
  assert.equal(state.read(),items);
});

test('按组一次移除未选的回执、结果别名及节选，保留其余引用、截图与复验的顺序，单步撤销',()=>{
  const {conflicts} = fixture('B','A');
  const items = [quote('B2'),capture,quote('A1'),quote('result-B1','节选'),check,quote('A2'),
    quote('result-A1','节选'),quote('unknown'),quote('B1')];
  const initial = structuredClone(items), state = draft(items);
  const [second,first] = conflicts(items);
  assert.equal(second.groupNumber,2);
  assert.equal(first.groupNumber,1);
  const action = state.apply(items,first);
  assert.equal(action.after,state.read());
  assert.deepEqual(action.after,[items[0],items[1],items[3],items[4],items[5],items[7],items[8]]);
  assert.deepEqual(conflicts(action.after),[second]);
  assert.deepEqual(items,initial);
  assert.equal(state.apply(items,first),undefined);
  assert.equal(action.undo(),true);
  assert.deepEqual(state.read(),initial);
  assert.notEqual(state.read(),items);
  assert.equal(action.undo(),false);
  assert.equal(state.writes,2);
});

test('修改留言、重排、删除、新增、发送清空或切换至同文草稿后，旧撤销全部失效',()=>{
  const {conflicts} = fixture('B');
  for (const change of [
    rows=>rows.map(r=>r.kind==='capture'?{...r,note:'新留言'}:r),
    rows=>[...rows].reverse(), rows=>rows.slice(1), rows=>[...rows,quote('extra')],
    ()=>[], rows=>structuredClone(rows),
  ]) {
    const items = [capture,quote('A1'),quote('B1')], state = draft(items);
    const action = state.apply(items,conflicts(items)[0]);
    const later = change(state.read());
    state.write(later);
    assert.equal(action.undo(),false);
    assert.equal(state.read(),later);
    assert.equal(state.writes,2);
  }
});

test('保留两份只对应本组当前引用，重排及无关留言不打扰，重新添加或换会话后再提示',()=>{
  const {conflicts} = fixture('B','A');
  const a = quote('A1'), b = quote('B1'), a2 = quote('A2'), b2 = quote('B2');
  const [seen] = conflicts([a,b]);
  assert.equal(sameDraftChoice(seen,conflicts([b,{...capture,note:'新'},a])[0]),true);
  for (const rows of [[{...a},b],[a,{...b}],[a,b,quote('A1','新节选')],[a],[a2,b2],structuredClone([a,b])]) {
    assert.equal(sameDraftChoice(seen,conflicts(rows)[0]),false);
  }
});

test('证据残缺、别名冲突或同组两份对应同一槽位时不推测取舍',()=>{
  for (const damage of [
    ({origins})=>origins.delete('A1'),
    ({labels})=>labels.delete('B1'),
    ({labels})=>labels.set('result-A1',{slot:'B',selected:true}),
    ({origins})=>origins.set('result-A1',{inboxId:'inbox-1',groupNumber:9,receiptId:'A1'}),
    ({labels})=>labels.set('B1',{slot:'A',selected:true}),
    ({origins,labels})=>{
      origins.set('duplicate',{inboxId:'inbox-1',groupNumber:1,receiptId:'duplicate'});
      labels.set('duplicate',{slot:'B',selected:true});
    },
  ]) {
    const data = fixture('B');
    damage(data);
    assert.deepEqual(data.conflicts([quote('result-A1'),quote('B1')]),[]);
  }
});
