import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Snapshot,
  Role,
  Act,
  Template,
  TemplateContent,
  Artifact,
  Preview,
  EventRow,
  api,
  activeStates,
  displayRuntime,
  states,
  basename,
  stringify,
} from './model';
import { Avatar, IB, Icon, Markdown, Modal } from './elements';
import { Composer } from './Composer';
import { AdviceComparison } from './AdviceComparison';
import { Events, Handoff, TurnTools } from './Handoff';
import { conversationTimeline } from './handoff-timeline';
import { ContextUsage } from './ContextUsage';
import { AdviceLabels, AdviceOrigins, Material, MaterialList, isMaterial } from './materials';
import { DecisionLibrary } from './DecisionLibrary';
import { InputProof } from './InputProof';
import { adviceIndex, replyBallot } from './advice-summary';
import { AdviceDigest, ManagerAnswer } from './AdviceDigest';
import { ReviewItems } from './HumanReview';
import { reviewProgress, type HistoryItem } from './review-state';
import { TaskResolution, ResolutionLinks, PastResolution } from './TaskResolution';
import type { ResolutionRecord } from './resolution-history';
import { TurnGuide, type Jump } from './TurnGuide';
type Props = {
  s: Snapshot;
  conversation?: HistoryItem;
  openChat: (cid: string, eid?: string) => void;
  records: ResolutionRecord[];
  role?: Role;
  showEnv: boolean;
  hideEnv: () => void;
  initial?: Template;
  act: Act;
  onSend: (text: string, mentions: string[], refs: string[], independent: boolean, materials: Material[]) => Promise<void>;
  binding: () => void;
  editRole: (r: Role) => void;
  pick: () => void;
  save: (content: TemplateContent) => void;
  focus?: string;
  panel: 'files' | 'process' | 'library' | null;
  closePanel: () => void;
  openRuntime: () => void;
};
function ResultChecks({ event, events, act, archived }: {
  event: EventRow; events: EventRow[]; act: Act; archived: boolean;
}) {
  const result = event.payload, human = reviewProgress(event, events);
  const receipt = result.candidate && typeof result.candidate === 'object'
    ? result.candidate as Record<string,unknown> : result;
  const checks = Array.isArray(receipt.checks) ? receipt.checks : [],
    issues = Array.isArray(receipt.unresolved) ? receipt.unresolved : [];
  if (!checks.length && !issues.length && !result.partial && result.state !== 'needs_review') return null;
  const original = result.partial ? '部分结果' : issues.length || result.state === 'needs_review' ? '待核查' : 'Agent 自检';
  return (
    <details className="childTask" id={'task-result-'+event.id} open={!archived && (issues.length > 0 || result.state === 'needs_review') || undefined}>
      <summary>
        <Icon name="shield" size={15} />
        <b>{archived || human.complete ? '原始回执' : original}</b>
        <small>
          {archived || human.complete ? original : '检查 ' + checks.length + ' 项 · 待处理 ' + issues.length + ' 项'}
          {human.label && ' · ' + human.label}
        </small>
      </summary>
      {checks.length > 0 && (
        <div className="checkEvidence">
          <b>Agent 报告的检查</b>
          <ReviewItems archived={archived} source={event} section="checks" items={checks.map(stringify)} events={events} act={act} />
        </div>
      )}
      {issues.length > 0 && (
        <div className="checkEvidence">
          <b>{archived || human.complete ? '原回执的未解决项' : '未解决项'}</b>
          <ReviewItems archived={archived} source={event} section="unresolved" items={issues.map(stringify)} events={events} act={act} />
        </div>
      )}
    </details>
  );
}
export function Chat(p: Props) {
  const { s, conversation: c, role } = p,
    rt = s.runtimes.find((x) => x.id === role?.runtime);
  const events = useMemo(() => s.events.filter((e) => e.conversationId === c?.id), [s.events, c?.id]),
    tasks = useMemo(() => s.tasks.filter((t) => t.conversationId === c?.id), [s.tasks, c?.id]);
  const timeline = useMemo(() => conversationTimeline(tasks, events), [tasks, events]);
  const advice = useMemo(() => adviceIndex(timeline), [timeline]);
  const attemptById = useMemo(() => new Map((s.attempts || []).map((a) => [a.id, a])), [s.attempts]);
  const rootTasks = tasks.filter((t) => !t.parentId);
  const rootIds = new Set(rootTasks.map((t) => t.id));
  const files = s.artifacts.filter((a) => a.conversationId === c?.id);
  const roleFor = (taskId: string) => {
    const task = timeline.taskById.get(taskId);
    return task?.role || s.roles.find((r) => r.id === task?.roleId);
  };
  const active = !!c && activeStates.includes(c.status),
    pending = s.decisions.filter((d) => d.conversationId === c?.id && d.status === 'pending');
  const thread = useRef<HTMLDivElement>(null),
    pinned = useRef(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const currentAttempts = s.attempts?.filter((a) => rootIds.has(a.taskId)) || [],
    last = currentAttempts.at(-1),
    proj = c?.project || s.project;
  const previews = (a: Artifact) =>
    void p.act(async () => setPreview(await api('artifact.preview', { id: a.id })));
  useEffect(() => {
    if (pinned.current && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [events.length, c?.id]);
  useEffect(() => {
    if (!p.focus) return;
    if (p.focus === 'task-latest' && thread.current) {
      pinned.current = true;
      thread.current.scrollTop = thread.current.scrollHeight;
      return;
    }
    const node = document.getElementById('msg-' + p.focus) || document.getElementById('ev-' + p.focus) ||
      (p.focus.startsWith('task-') ? document.getElementById(p.focus) : null);
    if (node) {
      for (let d = node.closest('details'); d; d = d.parentElement?.closest('details') || null) {
        d.open = true;
      }
      node.scrollIntoView({ block: node.matches('details.handoff') ? 'start' : 'center' });
      node.classList.add('hit');
      const timer = setTimeout(() => node.classList.remove('hit'), 1700);
      return () => { clearTimeout(timer); node.classList.remove('hit'); };
    }
  }, [p.focus, c?.id]);
  const lastRoot = rootTasks.at(-1);
  const archivedRoots = useMemo(()=>new Set(p.records.filter(r => r.active && r.source.conversationId===c?.id)
    .map(r=>r.source.id)),[p.records,c?.id]);
  const old = new Map(p.records.filter(r => r.source.conversationId === c?.id).map(r => [r.source.id, r]));
  const resolved = (id: string) => {
    const task = timeline.taskById.get(id);
    return !!old.get(task?.rootId ?? task?.parentId ?? id)?.active;
  };
  const [jump, setJump] = useState<Jump>();
  const [ballotRequest, setBallotRequest] = useState<{inboxId:string}>();
  useLayoutEffect(() => {
    if (!jump) return;
    const node = document.getElementById(jump.id);
    if (!node) return;
    for (let d = node.closest('details'); d; d = d.parentElement?.closest('details') || null) d.open = true;
    node.focus({preventScroll: true});
    node.scrollIntoView({block: 'center'});
    node.classList.add('reviewHit');
    const timer = setTimeout(() => node.classList.remove('reviewHit'), 1600);
    return () => { clearTimeout(timer); node.classList.remove('reviewHit'); };
  }, [jump]);
  const mainAttempt = last?.taskId === lastRoot?.id ? last : undefined;
  const lastRunDir = mainAttempt?.cwd;
  return (
    <>
      <AdviceOrigins.Provider value={advice.origins}>
      <AdviceLabels.Provider value={advice.quotes}>
      <main className="chatMain">
        <div
          className="thread"
          ref={thread}
          onScroll={() => {
            const el = thread.current!;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
          }}
        >
          {!c && (
            <div className="welcome">
              <span className="welcomeIcon">
                <Icon name="layers" size={27} />
              </span>
              <h2>{proj ? '开始新任务' : '选择项目，开始工作'}</h2>
              <p>{proj ? '描述预期交付，或用 @ 邀请职位协作。' : '选择 Agent 可以访问的本地项目目录。'}</p>
              <button className="light" onClick={p.pick}>
                <Icon name="folder" size={16} />
                {basename(proj)}
                <Icon name="down" size={12} />
              </button>
            </div>
          )}
          {timeline.entries.map((entry) => {
            if (entry.kind === 'handoff') {
              const t = entry.task;
              return <Handoff key={t.id} task={t} role={roleFor(t.id)}
                parent={roleFor(t.parentId!)?.name || '上级职位'}
                events={timeline.byTask.get(t.id) || []} attempts={attemptById} delivered={timeline.delivered.has(t.id)}
                archived={resolved(t.id)}
                focus={jump?.reviewTaskId === t.id ? 'review' : p.focus === 'task-' + t.id ? 'task'
                  : p.focus && timeline.byId.get(p.focus)?.taskId === t.id ? 'event' : undefined} act={p.act} />;
            }
            if (entry.kind === 'inbox') {
              const ballot = advice.batches.get(entry.event.id);
              const parent = roleFor(entry.event.taskId)?.name || '上级职位';
              const sources = entry.children.map((t) => roleFor(t.id)?.name || t.roleId).join('、');
              const noDelivery = entry.children.length === 1 &&
                ['failed','interrupted','cancelled'].includes(entry.children[0].status);
              return <React.Fragment key={entry.event.id}>
              <div className="inboxLine" id={'inbox-' + entry.event.id} tabIndex={-1}>
                {ballot && advice.batches.size > 1 && <small className="decisionNumber">第 {advice.numbers.get(entry.event.id)} 组</small>}
                <Icon name="branch" size={14} /><span>{ballot ? parent + '接回了两份独立建议' : noDelivery
                  ? sources + '未能完成派工，' + parent + '已收到通知'
                  : parent + '接回了' + sources + '的结果'}</span>
                <AdviceComparison parent={timeline.taskById.get(entry.event.taskId)} inbox={entry.event} eligible={!!ballot}
                  request={ballotRequest?.inboxId === entry.event.id ? ballotRequest : undefined}
                  children={entry.children} byTask={timeline.byTask}/>
              </div>
              {ballot && <AdviceDigest ballot={ballot}/>}
              </React.Fragment>;
            }
            if (entry.kind === 'checks') return <ResultChecks key={entry.event.id} archived={resolved(entry.event.taskId)} event={entry.event} events={events} act={p.act} />;
            if (entry.kind === 'tools') return <TurnTools key={'tools-' + entry.events[0].id}
              role={roleFor(entry.events[0].taskId)?.name || '主职位'} events={entry.events}
              focused={!!p.focus && entry.events.some((e) => e.id === p.focus)} />;
            const row = entry.row;
            const task = timeline.taskById.get(row.taskId), author = roleFor(row.taskId);
            return (
              <React.Fragment key={row.id}>
              <article id={'msg-' + row.id} className={'msg ' + row.type}
                data-user-task={row.type === 'user' ? row.taskId : undefined} tabIndex={row.type === 'user' ? -1 : undefined}>
                {row.type === 'answer' && (
                  <div className="by">
                    <Avatar role={author || role} size={22} />
                    <b>{author?.name || role?.name}</b>
                    <small>{displayRuntime(task?.runtime)}</small>
                  </div>
                )}
                {row.type === 'answer' ? (
                  <ManagerAnswer text={row.text} act={p.act} ballot={replyBallot(timeline.byId.get(row.id),advice)} />
                ) : (
                  <div className="messageText">{row.text}</div>
                )}
                {row.type === 'user' &&
                  Array.isArray(row.payload.mentions) &&
                  row.payload.mentions.length > 0 && (
                    <div className="sentMentions" aria-label="本轮已授权职位">
                      {row.payload.mentions.map((id) => {
                        const assigned = s.roles.find((r) => r.id === id);
                        return assigned ? (
                          <button key={assigned.id} onClick={() => p.editRole(assigned)}>
                            <Avatar role={assigned} size={16} />
                            {assigned.name}
                          </button>
                        ) : null;
                      })}
                    </div>
                  )}
                {row.type === 'user' && Array.isArray(row.payload.refs) && row.payload.refs.length > 0 && (
                  <div className="msgRefs">{row.payload.refs.join(' · ')}</div>
                )}
                {row.type === 'user' && Array.isArray(row.payload.materials) && <>
                  <MaterialList items={row.payload.materials.filter(isMaterial)} />
                  {task && <InputProof materials={row.payload.materials.filter(isMaterial)}
                    task={task} events={timeline.byTask.get(task.id) || []}/>}
                </>}
                {row.type === 'user' && row.payload.delivery === 'queued' && <small>已排队发送</small>}
                {row.type === 'user' && row.payload.delivery === 'steered' && <small>已实时送达</small>}
              </article>
              {row.type === 'user' && <>
                {row.taskId !== lastRoot?.id && old.get(row.taskId)?.sourceUserEventId === row.id &&
                  <PastResolution record={old.get(row.taskId)} open={p.openChat} />}
                <ResolutionLinks open={p.openChat}
                  sources={p.records.filter(item => item.active?.targetUserEventId === row.id)} />
              </>}
              </React.Fragment>
            );
          })}
          {pending.map((d) => (
            <div className="approval" tabIndex={-1} key={d.id} id={'task-permission-'+d.id}>
              <b>需要确认的操作</b>
              <pre>{stringify(d.detail)}</pre>
              <div className="actions">
                <button
                  className="primary"
                  onClick={() => p.act(() => api('approval', { id: d.id, allow: true }))}
                >
                  允许本次操作
                </button>
                <button
                  className="light"
                  onClick={() => p.act(() => api('approval', { id: d.id, allow: false }))}
                >
                  拒绝
                </button>
              </div>
            </div>
          ))}
          {!!files.length && (
            <div className="fileChips">
              {files.map((a) => (
                <button key={a.id} onClick={() => previews(a)}>
                  <Icon name="file" size={14} />
                  {a.path}
                  {a.partial ? <small>部分结果</small> : null}
                </button>
              ))}
            </div>
          )}
          {c && (
            <div className="threadOutcome">
              {!c.resolution && <div className={'threadStatus' + (active ? ' live' : '')}>
                <span />
                {c.accepted ? '已验收' : states[c.status] || c.status}
              </div>}
              {lastRoot && !active && <TaskResolution key={lastRoot.id} record={old.get(lastRoot.id)} chat={c} task={lastRoot}
                open={p.openChat} act={p.act} />}
            </div>
          )}
        </div>
        {c && lastRoot && <TurnGuide key={lastRoot.id} chat={c} pending={pending} roleFor={roleFor}
          tasks={tasks.filter(t => (t.rootId ?? t.parentId ?? t.id) === lastRoot.id)} jump={setJump} />}
        <Composer
          conversationId={c?.id}
          state={s}
          role={role}
          active={active}
          canSteer={Boolean(rt?.capabilities?.steer && c?.status === 'running')}
          initial={p.initial}
          act={p.act}
          onRole={p.editRole}
          onBinding={p.binding}
          onSend={p.onSend}
          onStop={() => p.act(() => api('conversation.stop', { id: c?.id }))}
          onTemplate={p.save}
        />
      </main>
      {p.panel === 'library' && c && <DecisionLibrary timeline={timeline} index={advice} resolved={archivedRoots}
        close={p.closePanel} ballot={inboxId => {
          p.closePanel();
          setJump({id:'inbox-' + inboxId});
          setBallotRequest({inboxId});
        }} delivery={task => {
          p.closePanel();
          const user = timeline.byTask.get(task.id)?.find(e => e.type === 'user');
          setJump({id:task.parentId ? 'task-' + task.id : 'msg-' + user?.id});
        }}/>}
      </AdviceLabels.Provider>
      </AdviceOrigins.Provider>
      {p.showEnv && (
        <aside className="env">
          <div className="envHead">
            <h3>运行环境</h3>
            <IB icon="close" label="关闭环境详情" onClick={p.hideEnv} />
          </div>
          <div className="envRow">
            <Icon name="terminal" />
            <div>
              <b>{displayRuntime(lastRoot?.runtime || role?.runtime)}</b>
              <small>{mainAttempt?.version || (c ? '等待原生会话' : rt?.available ? rt.version || '已连接' : '等待连接')}</small>
            </div>
          </div>
          <div className="envRow">
            <Icon name="laptop" />
            <div>
              <b>本机</b>
              <small>Windows</small>
            </div>
          </div>
          <button className="envRow clickable" title={c ? '在文件资源管理器中打开：' + proj : proj || '选择本地目录'}
            onClick={c ? () => p.act(() => api('project.reveal', { conversationId: c.id })) : p.pick}>
            <Icon name="folder" />
            <div>
              <b>{basename(proj)}</b>
              <small>{proj || '尚未授权项目'}</small>
            </div>
          </button>
          <div className="envRow">
            <Icon name="branch" />
            <div title={lastRunDir || proj}>
              <b>{lastRunDir && lastRunDir !== proj ? '工作树' : '工作目录'}</b>
              <small>{lastRunDir || proj || '等待选择项目'}</small>
            </div>
          </div>
          <hr />
          <ContextUsage task={lastRoot} attempt={mainAttempt} events={events} act={p.act}
            runtime={s.runtimes.find(r => r.id === lastRoot?.runtime)} role={s.roles.find(r => r.id === lastRoot?.roleId)} />
          <hr />
          <h3>主职位</h3>
          {role && (
            <button className="envRow clickable" onClick={() => p.editRole(role)}>
              <Avatar role={role} size={29} />
              <div>
                <b>{role.name}</b>
                <small>{role.canDelegate ? '允许委派' : '直接执行'}</small>
              </div>
            </button>
          )}
          <button className="inlineLink envLink" onClick={p.openRuntime}>
            查看本机配置 <Icon name="arrow" size={13} />
          </button>
        </aside>
      )}
      {p.panel && p.panel !== 'library' && (
        <Modal
          wide
          title={{ files: '任务产物', process: '运行过程' }[p.panel]}
          close={p.closePanel}
        >
          <div className="modalBody">
            {p.panel === 'files' &&
              (!files.length ? (
                <p className="quiet">此任务尚无已登记产物。</p>
              ) : (
                files.map((a) => (
                  <button className="result" key={a.id} onClick={() => previews(a)}>
                    <b>{a.path} {a.partial ? <small>部分结果</small> : null}</b>
                    <span>
                      {a.size} 字节 · SHA-256 {a.sha256}
                    </span>
                  </button>
                ))
              ))}
            {p.panel === 'process' &&
              (!tasks.length ? (
                <p className="quiet">发送任务后可查看各轮的运行记录。</p>
              ) : (
                tasks.map((t) => (
                  <details key={t.id} className="proc">
                    <summary>
                      {s.roles.find((r) => r.id === t.roleId)?.name} · {states[t.status] || t.status}
                    </summary>
                    <p>{t.title}</p>
                    <details>
                      <summary>任务与尝试详情</summary>
                      <pre>
                        {stringify({ task: t, attempts: s.attempts?.filter((a) => a.taskId === t.id) })}
                      </pre>
                    </details>
                    <Events events={events.filter((e) => e.taskId === t.id)} />
                  </details>
                ))
              ))}
          </div>
        </Modal>
      )}
      {preview && (
        <Modal wide title={preview.name || '产物预览'} close={() => setPreview(null)}>
          <div className="modalBody preview">
            {preview.kind === 'image' ? (
              <img src={preview.url} alt={preview.name} />
            ) : preview.kind === 'html' || preview.kind === 'url' ? (
              <iframe
                title={preview.name}
                sandbox={preview.url ? 'allow-scripts allow-same-origin' : 'allow-scripts'}
                referrerPolicy="no-referrer"
                {...(preview.url ? { src: preview.url } : { srcDoc: preview.content })}
              />
            ) : preview.kind === 'markdown' ? (
              <Markdown text={preview.content || ''} act={p.act} />
            ) : preview.kind === 'diff' ? (
              <pre className="diff">
                {(preview.content || '').split('\n').map((l, i) => (
                  <div key={i} className={l.startsWith('+') ? 'added' : l.startsWith('-') ? 'removed' : ''}>
                    {l || ' '}
                  </div>
                ))}
              </pre>
            ) : (
              <pre>{preview.content}</pre>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
