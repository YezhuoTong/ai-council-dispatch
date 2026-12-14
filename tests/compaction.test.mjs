import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Engine } from '../src/main/application/engine.mjs';
import { openCodex } from '../src/main/runtimes/codex.mjs';

const version = 'codex-cli 0.174.0-alpha.17';
const executable = process.execPath;
const role = { id: 'manager', name: '项目经理', description: '管理', enabled: true, canDelegate: true,
  runtime: 'codex', access: 'workspace-write', model: 'test-model' };
const deferred = () => Promise.withResolvers();

test('维护与业务分离：重复请求、并发发送、停止和中断恢复', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'Dispatch 压缩回归 '));
  const project = path.join(root, '测试项目'), dbPath = path.join(root, 'data', 'dispatch.sqlite');
  await mkdir(project);
  const waiting = deferred(), entered = deferred(), opening = deferred(), allowOpen = deferred();
  let resumes = 0, submissions = 0;
  const settings = { dbPath, getRoles: () => [role], getSettings: () => ({}), openRuntime: async (opts) => {
    if (!opts.maintenance) return {
      id:'test-thread', executable, version, capabilities:{resume:true},
      prompt: async () => ({text:'任务完成'}), close: async () => {},
    };
    resumes++;
    if (resumes === 3) { opening.resolve(); await allowOpen.promise; }
    assert.equal(opts.bridge, undefined);
    assert.equal(opts.access, 'read-only');
    assert.equal(opts.sessionId, 'test-thread');
    return {
      id:opts.sessionId, executable, version, capabilities:{compact:true},
      compact: () => {
        submissions++;
        if (resumes > 1) return Promise.reject(Object.assign(Error('write EPIPE'), { code:'EPIPE' }));
        entered.resolve(); return waiting.promise;
      },
      cancel: async () => waiting.reject(Error('运行时压缩已停止')), close: async () => {},
    };
  }};
  let engine = new Engine(settings);
  t.after(() => engine.close());
  await engine.init();
  const cid = engine.send({project,text:'仅增加一个业务轮次',roleId:role.id});
  for (let n=0; n<200 && (!engine.snapshot().attempts[0]?.finishedAt || engine.active.size); n++) await delay(10);
  const attempt = engine.snapshot().attempts[0];
  assert.equal(attempt.state, 'completed');
  assert.throws(() => engine.compactions.begin(cid,'prior-attempt'), /轮次已变更/);
  const op = engine.compactions.begin(cid,attempt.id);
  assert.equal(engine.compactions.begin(cid,attempt.id),op);
  await entered.promise;
  assert.equal(resumes, 1);
  assert.throws(() => engine.send({project,text:'压缩期间',roleId:role.id,conversationId:cid}), /正在压缩/);
  await engine.stop(cid);
  let snap = engine.snapshot();
  assert.equal(snap.conversations[0].status,'completed');
  assert.equal(snap.tasks.length,1);
  assert.deepEqual(snap.attempts,[attempt]);
  assert.equal(snap.events.at(-1).payload.state,'interrupted');
  assert.equal(engine.compactions.begin(cid,attempt.id),op);
  const task = snap.tasks[0];
  engine.store.event(task,null,'context_compaction',{operationId:'crashed',sourceAttemptId:attempt.id,state:'running'});
  await engine.close();
  engine = new Engine(settings);
  await engine.init();
  snap=engine.snapshot();
  assert.equal(snap.events.at(-1).payload.operationId,'crashed');
  assert.equal(snap.events.at(-1).payload.state,'interrupted');
  assert.equal(resumes,1);
  assert.deepEqual(snap.attempts,[attempt]);
  engine.send({project,text:'确认继续',roleId:role.id,conversationId:cid});
  for (let n=0; n<200 && (!engine.snapshot().attempts[1]?.finishedAt || engine.active.size); n++) await delay(10);
  const second=engine.snapshot().attempts[1];
  const secondOp=engine.compactions.begin(cid,second.id);
  await engine.compactions.running.get(cid).done;
  assert.equal(engine.snapshot().events.at(-1).payload.state,'interrupted');
  assert.equal(engine.compactions.begin(cid,second.id),secondOp);
  assert.equal(resumes,2,'发送后连接丢失，重复点击不可再压缩');
  engine.send({project,text:'新一轮业务',roleId:role.id,conversationId:cid});
  for (let n=0; n<200 && (!engine.snapshot().attempts[2]?.finishedAt || engine.active.size); n++) await delay(10);
  const third=engine.snapshot().attempts[2];
  const openingOp=engine.compactions.begin(cid,third.id);
  await opening.promise;
  const stopping=engine.stop(cid);
  allowOpen.resolve();
  await stopping;
  assert.equal(submissions,2);
  assert.equal(engine.snapshot().events.at(-1).payload.state,'cancelled');
  assert.notEqual(engine.compactions.begin(cid,third.id),openingOp, '投递前主动取消后可手动重试');
  await engine.compactions.running.get(cid).done;
  assert.equal(submissions,3);
});

test('压缩完成记录不能保存时暂停调度，重启标记中断且不再提交', async (t) => {
  const root=await mkdtemp(path.join(tmpdir(),'Dispatch 压缩故障 '));
  const project=path.join(root,'项目');
  await mkdir(project);
  let submissions=0;
  const opts={dbPath:path.join(root,'data','test.sqlite'),getRoles:()=>[role],openRuntime:async()=>({
    id:'test-thread',executable,version,capabilities:{resume:true,compact:true},
    async prompt(){return {text:'完成'};}, async compact(){submissions++;return {};},
    async cancel(){},async close(){},
  })};
  let engine=await new Engine(opts).init();
  t.after(()=>engine.close());
  const cid=engine.send({project,text:'测试压缩',roleId:role.id});
  for(let n=0;n<200 && (!engine.snapshot().attempts[0]?.finishedAt || engine.active.size);n++)await delay(10);
  const attempt=engine.snapshot().attempts[0];
  engine.store.db.exec(`CREATE TRIGGER reject_compact BEFORE INSERT ON events WHEN NEW.type='context_compaction'
    AND json_extract(NEW.payloadJson,'$.state')='completed' BEGIN SELECT RAISE(ABORT,'compact write failure'); END;`);
  const op=engine.compactions.begin(cid,attempt.id);
  await engine.compactions.running.get(cid).done;
  assert.throws(()=>engine.snapshot(),/暂停派工/);
  engine.store.db.exec('DROP TRIGGER reject_compact');
  await engine.close();
  engine=await new Engine(opts).init();
  assert.equal(engine.snapshot().events.at(-1).payload.state,'interrupted');
  assert.equal(engine.compactions.begin(cid,attempt.id),op);
  assert.equal(submissions,1);
});

test('仅接受同一原生线程和轮次的压缩凭据；无完成项不能报告成功', async () => {
  const sessionId='thread-A', cwd=process.cwd();
  const requests=[];
  const connect=(_exe,_args,opts)=>({
    notify() {}, close:async()=>{},
    async request(method,p) {
      requests.push({method,p});
      if(method==='account/read') return {account:{}};
      if(method==='config/read') return {config:{mcp_servers:{dispatch:{},personal:{}},plugins:{user:{}}}};
      if(method==='thread/resume') return {thread:{id:sessionId,status:{type:'idle'}},cwd,sandbox:{type:'readOnly'},model:'fixture'};
      if(method==='thread/compact/start') {
        const emit=opts.onEvent;
        emit('turn/started',{threadId:sessionId,turn:{id:'T'}});
        emit('item/started',{threadId:sessionId,turnId:'T',item:{type:'contextCompaction',id:'I'}});
        emit('item/completed',{threadId:'other',turnId:'T',item:{type:'contextCompaction',id:'I'}});
        emit('item/completed',{threadId:sessionId,turnId:'other',item:{type:'contextCompaction',id:'I'}});
        emit('item/completed',{threadId:sessionId,turnId:'T',item:{type:'contextCompaction',id:'I'}});
        emit('item/started',{threadId:sessionId,turnId:'T',item:{type:'contextCompaction',id:'I2'}});
        emit('turn/completed',{threadId:sessionId,turn:{id:'T',status:'completed'}});
      }
      return {};
    },
  });
  const session = await openCodex({executable,version,cwd,access:'read-only',maintenance:true,sessionId},connect);
  try {
    await assert.rejects(session.prompt('任意业务消息'), /仅可执行上下文压缩/);
    await assert.rejects(session.compact(), /未收到匹配/);
    const resume=requests.find(r=>r.method==='thread/resume').p;
    assert.equal(resume.approvalPolicy,'never');
    assert.equal(resume.config['mcp_servers.dispatch.enabled'],false);
    assert.equal(resume.config['mcp_servers.personal.enabled'],false);
    assert.equal(resume.config['plugins.user.enabled'],false);
    assert.ok(!requests.some(r=>r.method==='thread/start' || r.method==='turn/start'));
  } finally { await session.close(); }
});
