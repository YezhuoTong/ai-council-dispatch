import { randomUUID } from 'node:crypto';

const pageSize=100;
const states={queued:'已排队',running:'执行中',waiting_children:'等待子职位回执',waiting_user:'等待操作许可',cancelling:'正在停止'};
const taskColumns=`c.id AS conversationId,c.title,t.id AS taskId,t.parentId,t.title AS taskTitle,
  coalesce(json_extract(t.roleJson,'$.name'),t.roleId) AS role`;
const joins='JOIN tasks t ON t.id=e.taskId JOIN conversations c ON c.id=t.conversationId';
const relevant=`(e.type IN ('result','approval_result') OR
  (e.type IN ('human_review','task_resolution') AND e.attemptId IS NULL AND e.runtime IS NULL
    AND json_extract(e.payloadJson,'$.actor')='user'
    AND (e.type='task_resolution' OR json_extract(e.payloadJson,'$.status') IN ('verified','revision_requested'))) OR
  (e.type='status' AND json_extract(e.payloadJson,'$.status') IN ('interrupted','cancelled')))`;
function excerpt(value){return typeof value==='string'?value.slice(0,200):'';}

export function createAwayBriefings(db) {
  db.db.exec(`CREATE TABLE IF NOT EXISTS project_away_v1(
    project TEXT PRIMARY KEY, id TEXT NOT NULL, startedAt TEXT NOT NULL,
    seenAt TEXT NOT NULL, startSeq INTEGER NOT NULL, cursorSeq INTEGER NOT NULL)`);
  const session=project=>db.one('SELECT * FROM project_away_v1 WHERE project=?',project);
  const highWater=project=>db.one('SELECT coalesce(max(e.seq),0) AS n FROM events e JOIN conversations c ON c.id=e.conversationId WHERE c.project=?',project).n;
  function get({project}) {
    const active=session(project), asOf=new Date().toISOString();
    if(!active)return {active:false,asOf};
    const last=highWater(project),groups=new Map();
    const changes=db.rows(`SELECT ${taskColumns},e.id,e.seq,e.type,e.payloadJson,e.createdAt, a.state AS attemptState,
      EXISTS (SELECT 1 FROM receipts r WHERE r.attemptId=e.attemptId) AS submitted
      FROM events e ${joins} LEFT JOIN attempts a ON a.id=e.attemptId
      WHERE c.project=? AND e.seq>? AND e.seq<=? AND ${relevant}
      ORDER BY e.seq LIMIT ?`,project,active.cursorSeq,last,pageSize+1);
    const hasMore=changes.length>pageSize;
    if(hasMore) changes.pop();
    const through=hasMore?changes.at(-1).seq:last;
    function add(row,section,label,detail,sourceId=row.id,target='task') {
      let group=groups.get(row.conversationId);
      if(!group){group={id:row.conversationId,title:row.title,changes:[],current:[]};groups.set(row.conversationId,group);}
      group[section].push({taskId:row.taskId,parentId:row.parentId,eventId:sourceId||null,target,
        role:row.role,label,detail:excerpt(detail),at:row.createdAt||null});
    }
    for (const e of changes) {
      const {payload:p}=e;
      if(e.type==='result') {
        const label=p.state==='failed'?'执行失败':p.state==='cancelled'?'已停止':
          e.submitted && e.attemptState==='completed'?'已交付原生回执':'本轮已有结束记录';
        add(e,'changes',label,e.taskTitle,e.id,'result');
      } else if(e.type==='human_review') {
        add(e,'changes',p.status==='verified'?'人工已验证':'已提出返修',p.text,p.eventId,'result');
      } else if(e.type==='task_resolution') {
        add(e,'changes',p.targetTaskId?'已由后续任务解决':'已撤销归档',e.taskTitle);
      } else if(e.type==='approval_result') {
        const label={approved:'已允许操作',denied:'已拒绝操作',expired:'操作许可已过期'};
        add(e,'changes',label[p.status] || '许可状态已更新',e.taskTitle);
      } else {
        add(e,'changes',p.status==='interrupted'?'执行中断':'已停止',e.taskTitle);
      }
    }
    const live=db.rows(`SELECT ${taskColumns},t.status FROM tasks t JOIN conversations c ON c.id=t.conversationId
      WHERE c.project=? AND t.status IN ('queued','running','waiting_user','waiting_children','cancelling') ORDER BY t.rowid`,project);
    for (const task of live) add(task,'current',states[task.status],task.taskTitle,null,task.status==='waiting_user'?'permission':'task');

    // Unresolved source items remain visible until a human confirms them or sends
    // them back. Acknowledging a briefing does not implicitly accept a task.
    const unresolved=db.rows(`SELECT ${taskColumns},e.id,e.createdAt,j.value AS item
      FROM events e ${joins} JOIN json_each(e.payloadJson,'$.unresolved') j
      WHERE c.project=? AND e.type='result' AND json_extract(e.payloadJson,'$.state')='needs_review'
      AND (SELECT json_extract(a.payloadJson,'$.targetTaskId') FROM events a
        WHERE a.conversationId=e.conversationId AND a.taskId=t.rootId AND a.type='task_resolution'
          AND a.attemptId IS NULL AND a.runtime IS NULL AND json_extract(a.payloadJson,'$.actor')='user'
        ORDER BY a.seq DESC LIMIT 1) IS NULL
      AND NOT EXISTS (SELECT 1 FROM events h WHERE h.taskId=e.taskId AND h.type='human_review'
        AND h.conversationId=e.conversationId AND h.seq>e.seq
        AND h.attemptId IS NULL AND h.runtime IS NULL AND json_extract(h.payloadJson,'$.actor')='user'
        AND json_extract(h.payloadJson,'$.eventId')=e.id AND json_extract(h.payloadJson,'$.section')='unresolved'
        AND json_extract(h.payloadJson,'$.index')=j.key AND json_extract(h.payloadJson,'$.status') IN ('verified','revision_requested'))
      ORDER BY e.seq,j.key`,project);
    for (const row of unresolved) add(row,'current','待人工核查',row.item,row.id,'result');
    return {active:true,sessionId:active.id,startedAt:active.startedAt,seenAt:active.seenAt,cursor:active.cursorSeq,
      through,hasMore,asOf,groups:[...groups.values()]};
  }
  function requireSession(project,id) {
    const s=session(project);
    if(!s || typeof id!=='string' || s.id!==id) throw Error('离席记录已更新，请重新打开简报');
    return s;
  }
  return {
    get,
    start({project}) {
      return db.tx(()=>{
        if(!session(project)) {
          const at=new Date().toISOString(),seq=highWater(project);
          db.run('INSERT INTO project_away_v1 VALUES(?,?,?,?,?,?)',project,randomUUID(),at,at,seq,seq);
        }
        return get({project});
      });
    },
    seen({project,sessionId,through}) {
      return db.tx(()=>{
        const s=requireSession(project,sessionId);
        if(!Number.isSafeInteger(through) || through<0 || through>highWater(project))
          throw Error('简报阅读位置无效');
        if(through>s.cursorSeq) {
          // A stale or forged cursor cannot skip beyond the page a user could
          // actually have reviewed, even if a busy project produced more events.
          const current=get({project});
          if(through>current.through || !db.one('SELECT 1 AS ok FROM events e JOIN conversations c ON c.id=e.conversationId WHERE c.project=? AND e.seq=?',project,through))
            throw Error('阅读位置与当前项目不符');
          db.run('UPDATE project_away_v1 SET cursorSeq=?,seenAt=? WHERE project=?',through,new Date().toISOString(),project);
        }
        return get({project});
      });
    },
    end({project,sessionId}){
      db.tx(()=>{ requireSession(project,sessionId); db.run('DELETE FROM project_away_v1 WHERE project=? AND id=?',project,sessionId); });
      return get({project});
    },
  };
}
