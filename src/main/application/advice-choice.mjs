// The same receipt ordering applies before the inbox is consumed, on reveal,
// and to older inboxes that predate the explicit A/B mapping.
function deliveredPair(db, parent, children, consumedBy = null, beforeSeq = Number.MAX_SAFE_INTEGER) {
  if (!parent?.spec?.independent || !Array.isArray(children) || children.length !== 2 || new Set(children).size !== 2)
    return null;
  const sources = db.rows(`SELECT t.id AS taskId,t.roleId,a.id AS attemptId,source.id AS receiptId
    FROM inbox i JOIN tasks t ON t.id=i.childId
    JOIN events result ON result.taskId=t.id AND result.conversationId=t.conversationId AND result.type='result'
    JOIN attempts a ON a.id=result.attemptId AND a.taskId=t.id AND a.state='completed'
    JOIN receipts r ON r.attemptId=a.id
    JOIN events source ON source.attemptId=a.id AND source.taskId=t.id AND source.type='receipt'
    WHERE i.parentId=? AND t.parentId=i.parentId AND t.conversationId=? AND i.consumedBy IS ?
    AND source.conversationId=t.conversationId AND json_extract(i.resultJson,'$.task_id')=t.id
    AND source.seq<result.seq AND result.seq<? AND json_extract(i.resultJson,'$.state') IN ('completed','needs_review')
    AND json_extract(i.resultJson,'$.state')=json_extract(result.payloadJson,'$.state')
    AND json_extract(i.resultJson,'$.summary')=json_extract(r.receiptJson,'$.summary')
    AND json_extract(result.payloadJson,'$.summary')=json_extract(r.receiptJson,'$.summary')
    AND json_extract(source.payloadJson,'$.summary')=json_extract(r.receiptJson,'$.summary')
    ORDER BY source.id COLLATE BINARY`,parent.id,parent.conversationId,consumedBy,beforeSeq);
  if (sources.length !== 2 || sources[0].roleId === sources[1].roleId ||
      !children.every(taskId => sources.some(s => s.taskId === taskId))) return null;
  return sources;
}

export function prepareAdvice(db, parent, results) {
  const sources = deliveredPair(db,parent,results.map(r => r.task_id));
  if (!sources) return null;
  return sources.map(({taskId,receiptId},index) => {
    const result = results.find(r => r.task_id === taskId);
    const title = result.summary.trim().split(/\r?\n/)[0].trim().slice(0,80);
    return {...result,slot:index ? 'B' : 'A',receiptId,title};
  });
}

function sourcesForInbox(db, conversationId, inboxId, allowUnnumbered = false) {
  const inbox = db.one(`SELECT e.* FROM events e JOIN attempts a ON a.id=e.attemptId AND a.taskId=e.taskId
    WHERE e.id=? AND e.conversationId=? AND e.type='inbox' AND a.purpose='inbox'`,inboxId,conversationId);
  const parent = inbox && db.task(inbox.taskId);
  if (!parent?.spec?.independent || parent.conversationId !== conversationId)
    throw Error('请选择本次会话中已共同交回的两份独立建议');
  const {children,receiptIds} = inbox.payload;
  const sources = deliveredPair(db,parent,children,inbox.attemptId,inbox.seq);
  // An incomplete pair can still supply an ordinary, unnumbered receipt.
  if (!sources && allowUnnumbered && receiptIds === undefined) return null;
  if (!sources) throw Error('这批建议缺少已交付的原生回执');
  if (receiptIds !== undefined && (!Array.isArray(receiptIds) || receiptIds.length !== 2 ||
      sources.some((s,i) => receiptIds[i] !== s.receiptId || children[i] !== s.taskId)))
    throw Error('这批建议的盲选编号与原生回执不一致');
  return {parent,sources,inbox};
}

function selectedIds(choice, ids) {
  if (choice === 'both') return ids;
  if (choice === 'neither') return [];
  if (choice === 'a' || choice === 'b') return [ids[choice === 'a' ? 0 : 1]];
  throw Error('盲选记录中的取舍无效');
}

function savedChoice(db, inbox, ids) {
  const [saved,duplicate] = db.rows(`SELECT * FROM events WHERE conversationId=? AND taskId=? AND type='advice_choice'
    AND json_extract(payloadJson,'$.inboxId')=? LIMIT 2`,inbox.conversationId,inbox.taskId,inbox.id);
  if (!saved) return null;
  if (duplicate || saved.seq <= inbox.seq || saved.attemptId !== null || saved.runtime !== null || saved.payload.actor !== 'user' ||
      JSON.stringify(saved.payload.receiptIds) !== JSON.stringify(ids) ||
      JSON.stringify(saved.payload.selectedReceiptIds) !== JSON.stringify(selectedIds(saved.payload.choice,ids)))
    throw Error('保存的盲选编号与原生回执不一致');
  return saved;
}

// Quotes can point at either a receipt or its result event. Resolve by the
// actual delivered attempt, never by title, copied text, or a client label.
export function adviceForReceipt(db,conversationId,taskId,attemptId) {
  const [delivery,duplicate] = db.rows(`SELECT e.id FROM inbox i JOIN tasks p ON p.id=i.parentId
    JOIN events e ON e.taskId=p.id AND e.attemptId=i.consumedBy AND e.type='inbox'
    WHERE i.childId=? AND e.conversationId=? AND json_extract(p.specJson,'$.independent')=1 LIMIT 2`,taskId,conversationId);
  if (duplicate) throw Error('这份回执对应多条接回记录，无法确认方案组别');
  if (!delivery) return null;
  const pair = sourcesForInbox(db,conversationId,delivery.id,true);
  if (!pair) return null;
  const {sources,inbox} = pair;
  const index = sources.findIndex(s => s.taskId === taskId && s.attemptId === attemptId);
  if (index < 0) return null;
  const {receiptId} = sources[index];
  const saved = savedChoice(db,inbox,sources.map(s => s.receiptId));
  return {inboxId:inbox.id,receiptId,slot:index ? 'B' : 'A',
    selected:saved ? saved.payload.selectedReceiptIds.includes(receiptId) : null};
}

// Mirror adviceNumbers in the renderer. Count even an incomplete two-person
// delivery so a later repair or vote never shifts the following groups.
export function adviceGroupNumbers(db,conversationId) {
  const rows = db.rows(`SELECT e.id FROM events e JOIN tasks p ON p.id=e.taskId AND p.conversationId=e.conversationId
    WHERE e.conversationId=? AND e.type='inbox' AND json_extract(p.specJson,'$.independent')=1
      AND json_array_length(e.payloadJson,'$.children')=2 ORDER BY e.seq`,conversationId);
  return new Map(rows.map(({id},index) => [id,index+1]));
}

export function recordAdviceChoice(db, input) {
  const {conversationId,inboxId,choice,reason=''} = input || {};
  if (typeof conversationId !== 'string' || typeof inboxId !== 'string' ||
      Object.keys(input).some(k => !['conversationId','inboxId','choice','reason'].includes(k)) ||
      !['a','b','both','neither'].includes(choice) || typeof reason !== 'string' || reason.length > 1000)
    throw Error('请选择一项取舍，理由最多 1000 字');
  return db.tx(() => {
    const {parent,sources,inbox} = sourcesForInbox(db,conversationId,inboxId);
    const receiptIds = sources.map(s => s.receiptId);
    const existing = () => savedChoice(db,inbox,receiptIds);
    const prior = existing();
    if (prior) {
      if (prior.payload.choice === choice && prior.payload.reason === reason.trim()) return prior;
      throw Error('该批次已经保存过盲读取舍，请查看原记录');
    }
    const selected = selectedIds(choice,receiptIds);
    db.event({...parent,runtime:null,sessionId:null},null,'advice_choice',
      {actor:'user',inboxId,choice,reason:reason.trim(),receiptIds,selectedReceiptIds:selected});
    return existing();
  });
}
