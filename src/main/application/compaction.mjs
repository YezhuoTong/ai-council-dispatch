import { uid } from '../storage/journal.mjs';
import { supportsManualCompact } from '../runtimes/codex.mjs';
import { openRuntime } from '../runtimes/index.mjs';

// Maintenance is journalled separately from business attempts and can never contribute a child receipt.
export class Compactions {
  constructor(engine) {
    this.engine=engine;
    this.running=new Map();
  }
  recover() {
    const db=this.engine.store;
    const unfinished=db.rows(`SELECT taskId,payloadJson FROM events e WHERE type='context_compaction'
      AND json_extract(payloadJson,'$.state')='running'
      AND NOT EXISTS (SELECT 1 FROM events f WHERE f.taskId=e.taskId AND f.type=e.type AND f.seq>e.seq
        AND json_extract(f.payloadJson,'$.operationId')=json_extract(e.payloadJson,'$.operationId'))`);
    for(const entry of unfinished) db.event(db.task(entry.taskId),null,'context_compaction',{
      ...entry.payload,state:'interrupted',detail:'工作台上次中断，原生压缩结果待核对。',
    });
  }
  begin(conversationId,sourceAttemptId) {
    const engine=this.engine,db=engine.store;
    if(engine.stopping) throw Error('工作台正在关闭');
    const task=db.one('SELECT * FROM tasks WHERE conversationId=? AND parentId IS NULL ORDER BY rowid DESC LIMIT 1',conversationId);
    if(!task || task.runtime!=='codex' || !['completed','needs_review'].includes(task.status) || !engine.resumeId(task))
      throw Error('只有已结束且可原生续接的主 Codex 会话才能压缩');
    const attempt=db.one('SELECT * FROM attempts WHERE taskId=? ORDER BY rowid DESC LIMIT 1',task.id);
    if(!attempt || attempt.id!==sourceAttemptId || attempt.sessionId!==task.sessionId || attempt.state!=='completed' ||
      !attempt.executable || !supportsManualCompact(attempt.version)) throw Error('当前原生轮次已变更或不支持压缩');
    const role=engine.role(task.roleId);
    if(role.runtime!==task.runtime || role.access!==task.access || role.model!==task.role.model)
      throw Error('此职位的运行配置已变更，请先发送新一轮任务');
    const live=this.running.get(conversationId);
    if(live) return live.operationId;
    const prior=db.one("SELECT payloadJson FROM events WHERE taskId=? AND type='context_compaction' ORDER BY seq DESC LIMIT 1",task.id);
    if(prior?.payload.sourceAttemptId===attempt.id && ['completed','interrupted'].includes(prior.payload.state))
      return prior.payload.operationId;
    if(engine.active.has(task.id) || engine.active.size+this.running.size>=engine.limits.concurrent)
      throw Error('运行时仍在工作，请稍后再压缩');
    const op={operationId:uid(),sourceAttemptId:attempt.id,sessionId:task.sessionId};
    const work={...op,stopped:false,session:null};
    db.event(task,null,'context_compaction',{...op,state:'running'});
    this.running.set(conversationId,work);
    engine.changed();
    work.done=this.execute(task,attempt,op,work).catch(error=>engine.pause(error)).finally(()=>{
      this.running.delete(conversationId);
      engine.changed();
      engine.schedule();
    });
    return op.operationId;
  }
  async execute(task,attempt,op,work) {
    const engine=this.engine,db=engine.store;
    let result=null, detail='', state='failed', submitted=false;
    try {
      const open=engine.options.openRuntime || openRuntime;
      work.session=await open({
        runtime:'codex',executable:attempt.executable,model:task.role.model || undefined,
        sessionId:attempt.sessionId,cwd:attempt.cwd,access:'read-only',maintenance:true,
        onEvent:(type,payload)=>{
          if(type==='compact_native') {
            db.event(task,null,type,{operationId:op.operationId,...payload});
            engine.changed();
          }
        },
      });
      if(work.stopped) throw Error('压缩已停止');
      if(work.session.id!==attempt.sessionId || work.session.version!==attempt.version || !work.session.capabilities?.compact)
        throw Error('当前 Codex 程序与保存的原生绑定不一致');
      submitted=true;
      result=await work.session.compact();
      state='completed';
    } catch(error) {
      detail=error.message;
      state=work.stopped && !submitted ? 'cancelled' :
        submitted && (work.stopped || !error.compactionRejected) ? 'interrupted' : 'failed';
      if(state==='cancelled') detail='已停止，尚未提交原生压缩请求。';
      if(state==='interrupted') detail='压缩结果待核对。'+detail;
    } finally {
      try { await this.shutdown(work); } catch(error) { state='interrupted';detail=error.message; }
      db.event(task,null,'context_compaction',{...op,state,detail,...result});
    }
  }
  shutdown(work) {
    if(work.session) work.closing??=Promise.resolve().then(()=>work.session.close());
    return work.closing;
  }
  async stop(conversationId) {
    const work=this.running.get(conversationId);
    if(!work) return;
    work.stopped=true;
    try { await work.session?.cancel(); }
    catch { /* Closing the owned transport also terminates an unacknowledged request. */ }
    finally {
      try { await this.shutdown(work); } catch { /* execute records teardown uncertainty in the journal. */ }
      await work.done;
    }
  }
}
