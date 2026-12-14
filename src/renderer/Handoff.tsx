import React, { useState } from 'react';
import { Avatar, Icon, Markdown } from './elements';
import { displayRuntime, messageRows, states, stringify } from './model';
import type { Act, Attempt, EventRow, Role, Task } from './model';
import { acpFileRecords } from './handoff-reads';
import { ReceiptQuote } from './ReceiptQuote';
import { MaterialList, isMaterial } from './materials';
import { InputProof } from './InputProof';
import { ReviewItems } from './HumanReview';
import { reviewProgress } from './review-state';
import './handoff.css';

const eventLabels: Record<string, string> = {
  status: '状态', tool: '工具', binding: '会话绑定', receipt: '候选回执', handoff: '交接',
  inbox: '收到子结果', result: '完成记录', approval: '权限请求', approval_result: '权限决定',
  delegated: '委派', delegate: '委派', text: '回答片段', error: '错误', usage: '用量',
  answer: '回答', user: '用户消息', project_files: '查询项目文件', workspace: '工作目录',
  image_input: '原生运行时接收截图',
  integration: '整合产物', turn_completed: '原生轮次结束', human_review: '人工验收',
  task_resolution: '后续任务归档',
};

function RawEvent({ event: e }: { event: EventRow }) {
  const [open, setOpen] = useState(false);
  const label = e.payload?.text ?? e.payload?.title ?? e.payload?.name;
  return (
    <details id={'ev-' + e.id} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>
        <span>{eventLabels[e.type] || e.type}</span>
        {typeof label === 'string' && <small>{label.slice(0, 100)}</small>}
      </summary>
      {open && <pre>{stringify(e.payload)}</pre>}
    </details>
  );
}

export function Events({ events }: { events: EventRow[] }) {
  return <div className="eventLog">{events.filter((e) => e.type !== 'text')
    .map((e) => <RawEvent key={e.id} event={e} />)}</div>;
}

export function TurnTools({ events, role, focused }: { events: EventRow[]; role: string; focused: boolean }) {
  const [open, setOpen] = useState(false);
  return <details className="childTask" onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary><Icon name="terminal" size={14} />{role}的工具记录 <small>{events.length} 条</small></summary>
    {(open || focused) && <Events events={events} />}
  </details>;
}

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function latest(events: EventRow[], type: string) {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === type) return events[i];
  }
}

function NativeFile({ name, event }: { name: string; event: EventRow }) {
  const [open, setOpen] = useState(false);
  return <li><details onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary title="查看原生文件工具返回的文本">{name}</summary>
    {open && <pre>{String(event.payload.text)}</pre>}
  </details></li>;
}

type Props = {
  task: Task;
  role?: Role;
  parent: string;
  events: EventRow[];
  attempts: Map<string, Attempt>;
  delivered: boolean;
  focus?: 'task' | 'event' | 'review';
  archived?: boolean;
  act: Act;
};

export function Handoff({ task, role, parent, events, attempts, delivered, focus, act, archived }: Props) {
  const [open, setOpen] = useState(false);
  const [showNative, setShowNative] = useState(false);
  const resultEvent = latest(events, 'result');
  const result = resultEvent?.payload;
  const receiptEvent = latest(events, 'receipt');
  const lastReceipt = receiptEvent?.payload;
  // Failure may preserve a submitted candidate separately from the terminal error.
  const failed = result?.state === 'failed';
  const candidate = failed ? result?.candidate : lastReceipt;
  const receipt = result && !failed ? result
    : candidate && typeof candidate === 'object' ? candidate as Record<string, unknown> : undefined;
  const pending = !result && !!receipt;
  const status = result?.state === 'completed' ? delivered ? '已交回' : '等待接回'
    : pending && task.status === 'running' ? '回执待确认'
    : states[task.status] || task.status;
  const alert = ['failed', 'needs_review', 'interrupted'].includes(task.status);
  const spec = task.spec;
  const materials = Array.isArray(spec?.materials) ? spec.materials.filter(isMaterial) : [];
  const imageIds = new Set(events.flatMap((e) => e.type === 'image_input' && e.payload.status === 'accepted' && Array.isArray(e.payload.images)
    ? e.payload.images.flatMap((image) => typeof image?.captureId === 'string' ? [image.captureId] : []) : []));
  const details = open || !!focus;
  const readPaths = details ? [...new Set(events.flatMap((e) =>
    e.type === 'tool' && e.payload.status === 'completed' ? strings(e.payload.readPaths) : []))] : [];
  const fileRecords = details ? [...acpFileRecords(task, events, attempts)] : [];
  const checks = strings(receipt?.checks), issues = strings(receipt?.unresolved);
  const receiver = role?.name || task.roleId;
  const human = reviewProgress(resultEvent, events);
  return (
    <details className="childTask handoff" id={'task-' + task.id} data-task={task.id} data-receipt-event={receiptEvent?.id}
      onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="handoffHeader">
          <span className="handoffParties">
            <span>{parent}</span><Icon name="arrow" size={13} /><Avatar role={role} size={22} /><b>{receiver}</b>
          </span>
          <small className={'handoffState' + (alert && !human.complete && !archived ? ' issue' : '')}
            title={human.complete || archived ? '原始状态 · ' + status : undefined}>
            {human.complete && !archived ? human.label : (archived ? '原始记录 · ' : '') + status + (human.label ? ' · ' + human.label : '')}
          </small>
          <span className="handoffTitle" title={spec?.task || task.title}>{task.title}</span>
        </span>
      </summary>
      {details && <div className="handoffBody">
        <details className="handoffContract" open={!receipt || undefined}>
          <summary>派工要求与验收条件</summary>
          <dl className="handoffSpec">
          <dt>派工要求</dt><dd>{spec?.task || task.title}</dd>
          {spec?.expected_deliverable && <><dt>交付物</dt><dd>{spec.expected_deliverable}</dd></>}
          {spec?.done_when && <><dt>验收条件</dt><dd>{spec.done_when}</dd></>}
          </dl>
        </details>
        {!!spec?.input_refs?.length && <p className="handoffFiles">派工文件　{spec.input_refs.join(' · ')}</p>}
        {materials.length > 0 && <section className="handoffMaterials">
          <h4>本次派工材料</h4>
          <MaterialList items={materials} />
          <InputProof materials={materials} task={task} events={events}/>
          {imageIds.size > 0 && <small>{displayRuntime(task.runtime)} 已接收 {imageIds.size} 张框选截图</small>}
        </section>}
        {!!readPaths.length && <p className="handoffFiles">已确认读取　{readPaths.join(' · ')}</p>}
        {!!fileRecords.length && <section className="handoffReads" aria-label="原生读取记录">
          <h4>原生读取记录 <small>Antigravity 文件工具</small></h4>
          <ul>{fileRecords.map(([name, event]) => <NativeFile key={name} name={name} event={event} />)}</ul>
        </section>}
        {failed && typeof result?.summary === 'string' && <p className="handoffError">{result.summary}</p>}
        {receipt && <section className="handoffReceipt">
          <h4>{receiver}{pending || failed ? '的候选回执' : '的回执'}</h4>
          {typeof receipt.summary === 'string' && (receiptEvent?.payload.summary === receipt.summary
            ? <ReceiptQuote text={receipt.summary} act={act} eventId={receiptEvent.id} taskId={task.id} roleName={receiver} />
            : <Markdown text={receipt.summary} act={act} />)}
          {checks.length > 0 && <details className="handoffChecks humanReview">
            <summary>职位报告的检查 · {checks.length} 项</summary>
            <ReviewItems archived={archived} source={resultEvent} section="checks" items={checks} events={events} act={act} />
          </details>}
          {issues.length > 0 && <div className="checkEvidence"><b>{human.complete || archived ? '原回执的未解决项' : '未解决项'}</b>
            <ReviewItems archived={archived} source={resultEvent} section="unresolved" items={issues} events={events} act={act} />
          </div>}
        </section>}
        <details className="handoffNative" onToggle={(e) => setShowNative(e.currentTarget.open)}>
          <summary>{displayRuntime(task.runtime)} 会话与事件</summary>
          {(showNative || focus === 'event') && <>
            {task.sessionId && <p className="msgRefs">原生会话　{task.sessionId}</p>}
            {messageRows(events).map((row) => <div key={row.id} id={'msg-' + row.id}>
              <Markdown text={row.text} act={act} />
            </div>)}
            <Events events={events.filter(e => e.type !== 'human_review')} />
          </>}
        </details>
      </div>}
    </details>
  );
}
