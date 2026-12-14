import test from 'node:test';
import assert from 'node:assert/strict';
import { adviceIndex, managerDisplay, proposalTitle, replyBallot } from '../src/renderer/advice-summary.ts';

const ballot={pair:[{summary:'### 行内速比\n先选两条。'},{summary:'先看价差，点名找样例\n点青松。'}],record:null};

test('旧版经理的标题、正文、比较表和推荐一起恢复盲选顺序，不改回执',()=>{
  const text=[
    '已收齐两份建议。','','## 方案 A｜先看价差，点名找样例','点青松。','---',
    '## 方案 B｜行内速比','先选两条。','---','## 比较',
    '| 维度 | 方案 A | 方案 B |','|---|---|---|','| 阅读方式 | 直接 | 勾选 |',
    '优先选择方案 A，吸收方案 B 的优点。保留 AAPL 和 B2B。'
  ].join('\n');
  const before=JSON.stringify(ballot);
  const view=managerDisplay(text,ballot);
  assert.equal(view.mode,'corrected');
  assert.match(view.text,/方案 A｜行内速比\n先选两条。[\s\S]+方案 B｜先看价差，点名找样例\n点青松。/);
  assert.match(view.text,/\| 维度 \| 方案 A \| 方案 B \|[\s\S]*\| 阅读方式 \| 勾选 \| 直接 \|/);
  assert.match(view.text,/优先选择方案 B，吸收方案 A 的优点。保留 AAPL 和 B2B。/);
  assert.ok(text.includes('## 方案 A｜先看价差'));
  assert.equal(JSON.stringify(ballot),before);
  assert.equal(managerDisplay(view.text,ballot).text,view.text);
});

test('编号一致时不改写，同名、标题不全、含混字母和代码不猜测',()=>{
  const text='## 方案 A｜行内速比\n甲\n## 方案 B｜先看价差，点名找样例\n乙';
  const backwards='## 方案 A｜先看价差，点名找样例\n乙\n## 方案 B｜行内速比\n甲';
  assert.equal(proposalTitle(ballot.pair[0]),'行内速比');
  assert.deepEqual(managerDisplay(text,ballot),{mode:'normal',text});
  assert.equal(managerDisplay(backwards).text,backwards);
  for(const candidate of [text.split('\n')[0], '选 A', '方案 A｜不明\n方案 B｜行内速比',
    backwards+'\n## 比较\n选 B',backwards+'\n## 说明\n'+String.fromCharCode(96).repeat(3)+'js']) {
    assert.equal(managerDisplay(candidate,ballot).mode,'original');
  }
  assert.equal(managerDisplay(text,{pair:[ballot.pair[0],ballot.pair[0]]}).mode,'original');
});

test('同一会话多轮、同名标题、相同片段的引用按接回批次和回执分别找 A/B',()=>{
  const timeline={taskById:new Map(),byTask:new Map(),entries:[]};
  for (const n of ['1','2']) {
    const parent={id:'p'+n,conversationId:'conv',spec:{independent:true}};
    const inbox={id:'in'+n,seq:7,taskId:parent.id,conversationId:'conv',type:'inbox',attemptId:'join'+n,payload:{children:['y'+n,'x'+n]}};
    const children=['y','x'].map((roleId,i)=>{
      const task={id:roleId+n,parentId:parent.id,roleId,conversationId:'conv'};
      const receipt={id:(i?'a':'b')+n,seq:1,attemptId:task.id,taskId:task.id,conversationId:'conv',type:'receipt',payload:{summary:'相同片段'}};
      timeline.byTask.set(task.id,[receipt,{...receipt,type:'result',id:'r'+receipt.id,seq:2,payload:{summary:'相同片段',state:'completed'}}]);
      return task;
    });
    timeline.entries.push({kind:'inbox',event:inbox,children});
    timeline.taskById.set(parent.id,parent);
    const choice=n==='1'?'b':'a';
    timeline.byTask.set(parent.id,[{id:'choice'+n,type:'advice_choice',seq:8,taskId:parent.id,conversationId:'conv',
      payload:{inboxId:inbox.id,choice,receiptIds:['a'+n,'b'+n],selectedReceiptIds:[choice+n],actor:'user'}}]);
  }
  const index=adviceIndex(timeline);
  assert.equal(replyBallot({attemptId:'join1'},index).record.payload.choice,'b');
  assert.equal(replyBallot({attemptId:'join2'},index).record.payload.choice,'a');
  assert.equal(replyBallot({attemptId:'other'},index),undefined);
  assert.deepEqual(index.quotes.get('rb1'),{slot:'B',selected:true});
  assert.deepEqual(index.quotes.get('b2'),{slot:'B',selected:false});
  assert.deepEqual(index.quotes.get('a2'),{slot:'A',selected:true});
});
