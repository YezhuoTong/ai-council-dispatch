// Archive a particular turn, never the entire lifetime of its conversation.
// The target can be an earlier turn in a conversation that has since continued.
function sourceTurn(db, { conversationId, taskId }) {
  if (typeof conversationId !== 'string' || typeof taskId !== 'string') throw Error('请选择待处理任务')
  const task = db.one(`SELECT t.rowid AS position, t.id, t.status, t.project, t.conversationId
    FROM tasks t JOIN conversations c ON c.id=t.conversationId
    WHERE c.id=? AND t.parentId IS NULL AND t.project=c.project
    ORDER BY t.rowid DESC LIMIT 1`, conversationId)
  if (!task || task.id !== taskId || !['needs_review','failed','interrupted'].includes(task.status))
    throw Error('待处理任务已变化，请重新打开会话')
  return task
}

function latest(db, source) {
  return db.one(`SELECT id,payloadJson FROM events WHERE conversationId=? AND taskId=?
    AND type='task_resolution' AND attemptId IS NULL AND runtime IS NULL AND json_extract(payloadJson,'$.actor')='user'
    ORDER BY seq DESC LIMIT 1`, source.conversationId, source.id)
}

function candidates(db, source) {
  return db.rows(`SELECT t.id AS taskId, t.conversationId, t.title, t.createdAt,
      u.id AS userEventId, r.id AS resultId, substr(json_extract(r.payloadJson,'$.summary'),1,180) AS summary
    FROM tasks t JOIN conversations c ON c.id=t.conversationId
    JOIN events u ON u.seq=(SELECT min(seq) FROM events
      WHERE conversationId=t.conversationId AND taskId=t.id AND type='user')
    JOIN events r ON r.seq=(SELECT max(seq) FROM events
      WHERE conversationId=t.conversationId AND taskId=t.id AND type='result')
    WHERE t.project=? AND c.project=t.project AND t.rowid>? AND t.parentId IS NULL AND t.rootId=t.id
      AND t.status='completed' AND json_extract(r.payloadJson,'$.state')='completed'
      AND NOT EXISTS (SELECT 1 FROM tasks child WHERE child.rootId=t.id AND child.status<>'completed')
    ORDER BY t.rowid DESC`, source.project, source.position)
}

export function resolutionOptions(db, input) {
  const source = sourceTurn(db, input)
  return { previousId:latest(db, source)?.id ?? null, candidates:candidates(db, source) }
}

export function recordResolution(db, input) {
  const { targetTaskId, previousId = null } = input
  if (targetTaskId !== null && (typeof targetTaskId !== 'string' || !targetTaskId))
    throw Error('请选择解决本次问题的后续任务')
  return db.tx(() => {
    const source = sourceTurn(db, input)
    const prior = latest(db, source)
    if (prior && prior.payload.targetTaskId === targetTaskId &&
        (prior.payload.previousId === previousId || prior.id === previousId)) return prior
    if ((prior?.id ?? null) !== previousId) throw Error('归档记录已更新，请重新打开会话')
    if (targetTaskId === null && !prior?.payload.targetTaskId) throw Error('没有可撤销的归档')
    if (targetTaskId !== null && prior?.payload.targetTaskId) throw Error('请先撤销原有归档')
    const target = targetTaskId === null ? null : candidates(db, source).find(t => t.taskId === targetTaskId)
    if (targetTaskId !== null && !target) throw Error('请选择同一项目中后来成功完成的任务')
    db.event({ id:source.id, conversationId:source.conversationId, runtime:null }, null, 'task_resolution', {
      actor:'user', previousId, targetTaskId, targetConversationId:target?.conversationId ?? null,
      targetUserEventId:target?.userEventId ?? null, targetResultId:target?.resultId ?? null,
    })
    return latest(db, source)
  })
}
