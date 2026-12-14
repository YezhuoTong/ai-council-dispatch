import React from 'react';
import { Act, Attempt, EventRow, Role, Runtime, Task, api, displayRuntime } from './model';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function ContextUsage({ task, attempt, events, runtime, role, act }: {
  task?: Task; attempt?: Attempt; events: EventRow[]; runtime?: Runtime; role?: Role; act: Act;
}) {
  const provider = task?.runtime;
  const entry = attempt && events.filter(e => e.attemptId === attempt.id && e.taskId === task?.id && e.type === 'usage').at(-1);
  const maintenance = events.filter(e => e.taskId === task?.id && e.type === 'context_compaction' &&
    e.payload.sourceAttemptId === attempt?.id).at(-1)?.payload;
  const compacted = maintenance?.state === 'completed';
  const report = record(compacted ? maintenance.usage : entry?.payload.usage ?? attempt?.usage);
  const canCompact = task && attempt && provider === 'codex' && ['completed', 'needs_review'].includes(task.status) &&
    runtime?.available && runtime.capabilities.compact === true && !!attempt.executable &&
    (runtime.path === attempt.executable || runtime.pathAliases?.includes(attempt.executable)) &&
    runtime.version === attempt.version && attempt.sessionId && attempt.sessionId === task.sessionId &&
    role?.enabled && role.runtime === provider && role.access === task.access && role.model === task.role?.model;
  const last = record(report.last);
  const used = count(provider === 'codex' ? last.totalTokens : provider === 'antigravity' ? report.used : null);
  const capacity = count(provider === 'codex' ? report.modelContextWindow : provider === 'antigravity' ? report.size : null);
  const ratio = used !== null && capacity ? used / capacity * 100 : null;
  const input = count(provider === 'codex' ? last.inputTokens : report.input_tokens);
  const output = count(provider === 'codex' ? last.outputTokens : report.output_tokens);
  const format = (n: number) => n.toLocaleString('zh-CN');
  const label = (n: number) => n > 0 && n < 1 ? '<1%' : Math.round(n) + '%';
  return (
    <section className="contextUsage" aria-label="主职位上下文">
      <div className="contextUsageHead">
        <h3>上下文</h3>
        {maintenance?.state === 'running' ? (
          <button className="light" onClick={() => act(() => api('conversation.stop', { id: task?.conversationId }))}>停止压缩</button>
        ) : canCompact && !compacted && maintenance?.state !== 'interrupted' && (
          <button className="light" onClick={() => act(() => api('conversation.compact', {
            id: task.conversationId, attemptId: attempt.id,
          }))}>压缩</button>
        )}
      </div>
      {maintenance && <p className="compactNotice" role="status">{maintenance.state === 'running' ? '正在压缩原生会话…'
        : compacted ? '本轮上下文已压缩' : String(maintenance.detail || '压缩未完成')}</p>}
      {used !== null ? (
        <>
          <div className="contextCounts"><strong>{ratio === null ? '已使用' : '已使用 ' + label(ratio)}</strong>
            <span>{format(used)}{capacity ? ' / ' + format(capacity) : ''}</span>
          </div>
          {ratio !== null && <progress aria-label="上下文窗口占用" value={Math.min(used, capacity!)} max={capacity!} />}
          <small>{displayRuntime(provider)} · {compacted ? '压缩后用量' : '主职位最近一次用量'}（token）</small>
        </>
      ) : (
        <p className="quiet">{compacted ? '运行时尚未报告压缩后的占用' : attempt ? '运行时尚未报告上下文占用' : '发送任务后显示主职位用量'}</p>
      )}
      {(input !== null || output !== null) && (
        <details><summary>输入与输出</summary>
          {input !== null && <div>输入 <b>{format(input)}</b></div>}
          {output !== null && <div>输出 <b>{format(output)}</b></div>}
        </details>
      )}
    </section>
  );
}
