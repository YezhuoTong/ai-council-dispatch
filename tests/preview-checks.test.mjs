import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Journal } from '../src/main/storage/journal.mjs';
import { createPreviewChecks, joinedColumnsHint } from '../src/main/preview-checks.mjs';

test('合列提示只解释逐格验证过的排版，不掩盖改价、顺序或表头语义变化',()=>{
  const old={headers:['代码','名称','价格','变动'],rows:[
    ['PINE','青松样例','63.80','▲+0.20'],['LUMA','流明样例','104.25','▲+1.75']]};
  const now={headers:['名称 及代码','价格','变动'],rows:[
    ['青松样例 PINE','63.80','▲+0.20'],['流明样例 LUMA','104.25','▲+1.75']]};
  const original=structuredClone([old,now]);
  assert.match(joinedColumnsHint(old,now),/「名称」和「代码」合为一列.*2 行的内容和顺序均一致.*4 列/);
  for(const changed of [
    {rows:now.rows.toReversed()}, {rows:now.rows.slice(1)}, {rows:[]},
    {headers:['股票','价格','变动']}, {headers:['名称 及代码','市值','变动']},
    {rows:[now.rows[0],['流明样例 LUMA','104.26','▲+1.75']]},
    {rows:[now.rows[0],['流明样例 LUMA','104.25','▼−1.75']]},
    {rows:[now.rows[0],['LUMA 流明样例','104.25','▲+1.75']]},
    {rows:[now.rows[0],['流明样例 LUMA','104.25']]},
  ])assert.equal(joinedColumnsHint(old,{...now,...changed}),'');
  assert.deepEqual([old,now],original);
  assert.equal(joinedColumnsHint({...old,rows:[]},{...now,rows:[]}), '');
  const x={headers:['排名','代码','名称','价格'],rows:[['1','PINE','青松样例','63.80']]};
  const y={headers:['排名','代码 / 名称','价格'],rows:[['1','PINE 青松样例','63.80']]};
  assert.match(joinedColumnsHint(x,y),/合为一列/);
  assert.equal(joinedColumnsHint(x,{...y,rows:[['2','PINE 青松样例','63.80']]}),'');
});

// Renderer transport fixture; packaged desktop coverage uses the real local DOM.
function fixture() {
  const frameName='dispatch-preview-'+randomUUID(), main={frames:[],executeJavaScript:async()=>true};
  const page={
    url:'http://127.0.0.1:7654/行情?view=demo',name:frameName,parent:main, isDestroyed:()=>false,
    columns:['代码','价格'], rows:[['PINE','63.80'],['WAVE','82.10']], applyCount:0,
    async executeJavaScript(script) {
      const start=script.lastIndexOf(')(...');
      const [action,request]=JSON.parse(script.slice(start+5,-1));
      if(action==='inspect') return [{key:'table',label:'行情表'}];
      if(action==='apply') {this.applyCount++; assert.equal(request.controls[0].value,'asc');return {applied:true};}
      return {key:'table',label:'行情表',headers:[...this.columns],rows:structuredClone(this.rows),
        controls:[{key:'select#order',value:'asc',display:'排序 · 价格升序'}]};
    },
  };
  page.url=new URL(page.url).href;
  main.frames=[page];
  return {page,frameName,contents:{mainFrame:main}};
}

test('复验保留原始期望、顺序差异和来源，独立记录重开可读',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'Dispatch check history ')), file=path.join(root,'dispatch.sqlite');
  let db=new Journal(file);
  const cid=randomUUID(), other=randomUUID();
  const {page,frameName,contents}=fixture();
  try{
    db.run('INSERT INTO projects VALUES (?,?)',root,'now');
    for (const id of [cid,other]) db.run('INSERT INTO conversations VALUES (?,?,?,?,?,?,?)',id,root,'demo','manager','completed','now','now');
    let api=createPreviewChecks(db,()=>contents);
    const p={conversationId:cid,frameName};
    assert.deepEqual((await api.inspect(p)).tables,[{key:'table',label:'行情表'}]);
    const initial=await api.save({...p,name:'价格升序'});
    assert.deepEqual(initial.controls,['排序 · 价格升序']);
    assert.deepEqual(initial.expected,[['PINE','63.80'],['WAVE','82.10']]);
    const request={...p,id:initial.id};
    let [first,repeated]=await Promise.all([api.run(request),api.run(request)]);
    assert.equal(first.runs[0].status,'passed'); assert.deepEqual(first,repeated);assert.equal(page.applyCount,1);
    page.rows.reverse();
    const second=await api.run(request);
    assert.equal(second.runs[0].status,'different'); assert.match(second.runs[0].message,/顺序不同/);
    assert.deepEqual(second.runs[0].changes[0],{row:1,expected:initial.expected[0],actual:page.rows[0]});
    assert.deepEqual(second.expected,initial.expected);
    assert.deepEqual(api.list({conversationId:other}),[]);
    assert.throws(()=>api.run({...request,conversationId:other}),/当前会话/);
    assert.throws(()=>api.remove({...request,conversationId:other}),/当前会话/);
    page.url='http://127.0.0.1:7654/another';
    const before=page.applyCount;
    for(let i=0;i<21;i++) assert.equal((await api.run(request)).runs[0].status,'unavailable');
    assert.equal(page.applyCount,before);
    const saved=api.list(p);assert.equal(saved[0].runs.length,20);
    assert.equal(new Set(saved[0].runs.map(r=>r.id)).size,20);
    assert.deepEqual(saved[0].expected,initial.expected);
    db.close(); db=new Journal(file); api=createPreviewChecks(db,()=>contents);
    assert.deepEqual(api.list(p),saved);
    assert.equal(db.one('SELECT count(*) AS n FROM attempts').n,0);
    assert.equal(api.remove(request),true);assert.deepEqual(api.list(p),[]);
    assert.equal(db.one('SELECT count(*) AS n FROM preview_check_runs_v1').n,0);
  }finally{db.close();}
});
