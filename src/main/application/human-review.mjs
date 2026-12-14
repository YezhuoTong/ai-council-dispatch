function latestReview(db, source, section, index) {
  return db.one(`SELECT * FROM events WHERE conversationId=? AND taskId=? AND type='human_review'
    AND attemptId IS NULL AND runtime IS NULL AND json_extract(payloadJson,'$.actor')='user'
    AND seq>? AND json_extract(payloadJson,'$.status') IN ('verified','revision_requested')
    AND json_extract(payloadJson,'$.eventId')=? AND json_extract(payloadJson,'$.section')=?
    AND json_extract(payloadJson,'$.index')=? ORDER BY seq DESC LIMIT 1`,
    source.conversationId, source.taskId, source.seq, source.id, section, index)
}

function requestRevision(engine, source, item, note, authorize) {
  const task = engine.store.task(source.taskId)
  const root = engine.store.task(task.rootId)
  const targets = task.roleId === root.roleId ? [] : [task.roleId]
  authorize({project:root.project, roleIds:[root.roleId, ...targets]})
  if (targets.length && !engine.role(root.roleId).canDelegate) throw Error('原主职位当前无法委派返修任务')
  const instruction = targets.length ? '请将此项交回原负责职位「'+task.role.name+'」修改并收回回执。' : '请修改此项并提交新的回执。'
  const text = [instruction, '原派工：'+(task.spec.task || task.title), '回执项目：'+item, '用户给出的修改原因：'+note].join('\n')
  const materials = (task.spec.materials || []).map(m => {
    if(m.kind==='check')return {kind:'check',bookmarkId:m.bookmarkId,runId:m.runId}
    if(m.kind==='quote')return {kind:'quote',eventId:m.eventId,text:m.text}
    return {kind:'capture',captureId:m.captureId,note:m.note}
  })
  const refs = (root.spec.attachment_refs || []).filter(path => task.spec.input_refs?.includes(path))
  engine.send({project:root.project, conversationId:root.conversationId, roleId:root.roleId, mentions:targets, text, refs, materials})
  return engine.store.one('SELECT id FROM tasks WHERE conversationId=? AND parentId IS NULL ORDER BY rowid DESC LIMIT 1', root.conversationId).id
}

export function recordReview(engine, input, authorize) {
  const {conversationId, eventId, section, index, status, previousId = null} = input
  if (typeof eventId !== 'string' || typeof conversationId !== 'string' ||
      !['checks','unresolved'].includes(section) || !Number.isSafeInteger(index) || index < 0 ||
      !['verified','revision_requested'].includes(status) || (previousId !== null && typeof previousId !== 'string'))
    throw Error('人工验收项目无效')
  const note = input.note ?? ''
  if (typeof note !== 'string' || note.length > 2000 || (status === 'revision_requested' && !note.trim()))
    throw Error('请填写修改原因，最多 2000 字')
  const db = engine.store
  return db.tx(() => {
    const source = db.one("SELECT * FROM events WHERE conversationId=? AND id=? AND type='result'", conversationId, eventId)
    if (!source || !['needs_review','completed'].includes(source.payload.state)) throw Error('请在已交付的原始回执上验收')
    const list = source.payload[section]
    if (!Array.isArray(list) || typeof list[index] !== 'string') throw Error('回执中找不到这项检查')
    const current = latestReview(db, source, section, index)
    if (current?.payload.status === status && current.payload.note === note.trim() &&
        (current.id === previousId || current.payload.previousId === previousId)) return current
    if ((current?.id ?? null) !== previousId) throw Error('这项验收已有更新，请查看最新记录后再操作')
    if (status === 'revision_requested' && current?.payload.status === status) throw Error('此项已交回，请在返修会话补充说明')
    const revisionTaskId = status === 'revision_requested' ? requestRevision(engine, source, list[index], note.trim(), authorize) : null
    db.event({id:source.taskId,conversationId,runtime:null}, null, 'human_review',
      {actor:'user',eventId,section,index,text:list[index],status,note:note.trim(),previousId,revisionTaskId})
    return latestReview(db, source, section, index)
  })
}
