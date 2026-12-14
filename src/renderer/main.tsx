import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { Act, Role, Snapshot, Template, TemplateContent, activeStates, api, basename, roleReason } from './model';
import { Avatar, IB, Icon, LocalPreviewContext, Mark, Modal, PortraitContext } from './elements';
import { Chat } from './Chat';
import { draftExists, draftKey as chatDraftKey, migrateProfileDrafts, templateDraftKey } from './drafts';
import { readSession, writeSession } from './session';
import { PreviewPane } from './PreviewPane';
import { Material, MaterialScope, serializeMaterials } from './materials';
import { History } from './History';
import { TurnDirectory } from './TurnDirectory';
import { reviewedHistory } from './review-state';
import { resolutionHistory } from './resolution-history';
import { AwayBriefing } from './AwayBriefing';
import { Binding, RoleEditor, Roles, blankRole } from './Roles';
import { Plugins, SaveTemplate, SettingsPage, Templates } from './Pages';
import { Search } from './Search';
import './style.css';
import './portrait-library.css';
import { PortraitControls } from './PortraitLibrary';
import { safeTheme } from './portraits';
const nav = [
  ['chat', '新任务', 'plus'],
  ['search', '搜索', 'search'],
  ['roles', '职位', 'team'],
  ['templates', '自动化', 'repeat'],
  ['plugins', '插件', 'plug'],
] as const;
type Page = (typeof nav)[number][0] | 'settings';
function App() {
  const [s, setS] = useState<Snapshot | null>(null),
    [page, setPage] = useState<Page>('chat'),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [retry, setRetry] = useState(0);
  const [id, setId] = useState(() => readSession('dispatch:conversation')),
    [focus, setFocus] = useState(''),
    [draftKey, setDraftKey] = useState(0),
    [chosen, setChosen] = useState('');
  const [initial, setInitial] = useState<Template>(),
    [edit, setEdit] = useState<Role | null>(null),
    [binding, setBinding] = useState(false),
    [template, setTemplate] = useState<TemplateContent | null>(null),
    [offer, setOffer] = useState<Template | null>(null);
  const [env, setEnv] = useState(() => window.innerWidth > 1000),
    [sidebar, setSidebar] = useState(false),
    [panel, setPanel] = useState<'process' | 'files' | 'library' | null>(null),
    [showPreview, setShowPreview] = useState(false),
    [previewLink, setPreviewLink] = useState<{ url: string } | null>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width:950px)');
    const resize = () => {
      if (narrow.matches) setEnv(false);
    };
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  }, []);
  const queue = useRef<() => void>(() => {});
  useEffect(() => {
    let mounted = true,
      dirty = false,
      reading = false;
    async function refresh() {
      dirty = true;
      if (reading) return;
      reading = true;
      while (dirty && mounted) {
        dirty = false;
        try {
          const next = await api('snapshot');
          if (mounted) {
            migrateProfileDrafts(next.dataDir,next.legacyDataDirs);
            setS(next);
            setLoadError('');
          }
        } catch (e) {
          if (mounted) setLoadError(e instanceof Error ? e.message : String(e));
        }
      }
      reading = false;
    }
    queue.current = refresh;
    void refresh();
    const off = window.dispatch?.onChange(refresh);
    return () => {
      mounted = false;
      off?.();
    };
  }, [retry]);
  const act: Act = async (action) => {
    try {
      setError('');
      const v = await action();
      queue.current();
      return v;
    } catch (e) {
      setError(
        (e instanceof Error ? e.message : String(e)).replace(
          /^Error invoking remote method '[^']+': (Error: )?/,
          '',
        ),
      );
      return undefined;
    }
  };
  useEffect(() => {
    writeSession('dispatch:conversation', id);
  }, [id]);
  function newChat(t?: Template) {
    setShowPreview(false);
    setPreviewLink(null);
    setPage('chat');
    setId('');
    setFocus('');
    setInitial(t);
    setChosen(t?.roleId || '');
    setDraftKey((v) => v + 1);
    setPanel(null);
    setSidebar(false);
  }
  function openChat(cid: string, eid = '') {
    if (cid !== id) {
      setShowPreview(false);
      setPreviewLink(null);
      setDraftKey((v) => v + 1);
    }
    setPage('chat');
    setId(cid);
    setFocus(eid);
    setInitial(undefined);
    setChosen('');
    setPanel(null);
    setSidebar(false);
  }
  function go(p: Page) {
    if (p === 'chat') newChat();
    else {
      setPreviewLink(null);
      setPage(p);
      setSidebar(false);
      setPanel(null);
    }
  }
  useEffect(() => {
    function searchShortcut(e: KeyboardEvent) {
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.isComposing || e.key.toLowerCase() !== 'k') return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      setPage('search');
      setSidebar(false);
      setPanel(null);
      document.querySelector<HTMLInputElement>('.searchbox input')?.focus();
    }
    window.addEventListener('keydown', searchShortcut);
    return () => window.removeEventListener('keydown', searchShortcut);
  }, []);
  const records = useMemo(() => s ? resolutionHistory(s) : [], [s]);
  const history = useMemo(() => s ? reviewedHistory(s, records)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) : [], [s, records]);
  if (!s)
    return (
      <div className="loading">
        <Mark />
        <h2>Dispatch</h2>
        <p>{loadError || '正在读取本地工作台…'}</p>
        {loadError && (
          <button className="light" onClick={() => setRetry((v) => v + 1)}>
            重试
          </button>
        )}
      </div>
    );
  const c = history.find((x) => x.id === id),
    role =
      s.roles.find((r) => r.id === (chosen || c?.roleId || s.settings.defaultRoleId)) ||
      s.roles.find((r) => r.enabled);
  const pick = () => void act(() => api('project.pick'));
  const title =
    page === 'chat'
      ? c?.title || (initial ? '模板副本 · ' + initial.name : '新任务')
      : page === 'settings'
        ? '设置'
        : nav.find((n) => n[0] === page)?.[1];
  async function send(text: string, mentions: string[], refs: string[], independent: boolean, materials: Material[]) {
    if (!s || !role) throw Error('请选择可用的主职位');
    if (c && activeStates.includes(c.status)) {
      if (materials.length) throw Error('派工材料已保存在草稿里。请等当前轮结束后发送。');
      // Interrupts only carry text. Never consume a saved next-turn draft
      // that contains files or requests an independent advice workflow.
      if (refs.length) throw Error('插话不能附带项目文件。请移除文件或等当前轮结束后发送。');
      if (independent) throw Error('独立建议已保存在草稿里。请等当前轮结束后发送。');
      const current = s.tasks.filter(task => task.conversationId === c.id && !task.parentId).at(-1);
      if (mentions.some(id => !current?.allowed?.includes(id)))
        throw Error('正在执行的任务不能追加职位授权。请在当前轮结束后发送。');
      await api('conversation.interrupt', { id: c.id, text });
      return;
    }
    const reason = roleReason(role, s.runtimes);
    if (reason) throw Error(role.name + '：' + reason + '。请在设置中检测并配置运行时。');
    if (mentions.length && !role.canDelegate)
      throw Error('当前主职位不能派工。请切换到项目经理，或从草稿中移除协作者。');
    if (mentions.includes(role.id)) throw Error('主职位不能给自己派工。请移除重复的职位，或切换主职位。');
    for (const id of mentions) {
      const person = s.roles.find(r => r.id === id);
      const unavailable = roleReason(person, s.runtimes);
      if (unavailable) throw Error((person?.name || '协作者') + '暂时无法接单。' + unavailable + '，请重新选择。');
    }
    if (
      independent &&
      (!role.canDelegate ||
        mentions.length !== 2 ||
        mentions.includes(role.id) ||
        mentions.some((id) => s.roles.find((r) => r.id === id)?.access !== 'read-only'))
    )
      throw Error('独立建议需要可委派的主职位，以及两个其他只读职位。请用 @ 选中两位建议者。');
    if (!s.project && !c) {
      const path = await api('project.pick');
      if (!path) throw Error('请选择本地项目后发送。');
    }
    const cid = await api('conversation.send', {
      text,
      roleId: role.id,
      mentions,
      refs,
      independent,
      materials: serializeMaterials(materials),
      conversationId: c?.id,
    });
    setId(cid);
    setInitial(undefined);
    setFocus('');
  }
  const portraitTheme = safeTheme(s.settings.portraitTheme);
  return (
    <PortraitContext.Provider value={{theme: portraitTheme, compact: s.settings.compactRiders !== false,
      athleticPose: s.settings.athleticPose ?? 'wide'}}>
    <div className={'shell' + (sidebar ? ' sidebarOpen' : '')}>
      <aside className="sidebar">
        <div className="brand">
          <Mark />
          <div>
            <b>Dispatch</b>
            <span>AI Council Studio</span>
          </div>
        </div>
        <nav aria-label="工作台导航">
          {nav.map(([key, label, icon]) => (
            <button
              key={key}
              className={page === key ? 'current' : ''}
              title={key === 'search' ? '搜索 (Ctrl+K)' : undefined}
              aria-keyshortcuts={key === 'search' ? 'Control+k' : undefined}
              aria-current={page === key ? 'page' : undefined}
              onClick={() => go(key)}
            >
              <Icon name={icon} size={17} />
              {label}
            </button>
          ))}
        </nav>
        <div className="sideScroll">
          {page === 'roles' ? (
            <>
              <div className="sideLabel">
                职位 <small>{s.roles.length}</small>
              </div>
              {s.roles.map((r) => (
                <button className="miniRole" key={r.id} onClick={() => setEdit(r)}>
                  <Avatar role={r} size={30} />
                  <span>
                    <b>{r.name}</b>
                    <small>{r.description}</small>
                  </span>
                </button>
              ))}
            </>
          ) : (
            <History items={history} selected={page === 'chat' ? id : ''} open={openChat} />
          )}
        </div>
        <button
          className={'settingsNav' + (page === 'settings' ? ' current' : '')}
          onClick={() => go('settings')}
        >
          <Icon name="settings" size={17} />
          设置
        </button>
      </aside>
      {sidebar && <button className="sideScrim" aria-label="收起导航" onClick={() => setSidebar(false)} />}
      <section className="workspace">
        <header className="top">
          <button className="mobileMenu ib" aria-label="打开导航" onClick={() => setSidebar(true)}>
            <Icon name="menu" />
          </button>
          <h1>{title}</h1>
          {page === 'chat' && c && <TurnDirectory key={c.id} chat={c} snapshot={s} records={records}
            go={anchor => {
              setFocus('');
              requestAnimationFrame(() => setFocus(anchor));
            }}/>}
          {page === 'chat' && c && s.tasks.some(t => t.conversationId === c.id && t.spec?.independent) &&
            <button className="roundCount libraryButton" aria-label="方案库" aria-haspopup="dialog"
              title="查看盲选记录、组合原文和追踪派工" onClick={() => setPanel('library')}>
              <Icon name="book" size={14}/><span>方案库</span>
            </button>}
          {page === 'roles' && <small>{s.roles.length} 位</small>}
          <span className="spacer" />
          {page === 'roles' && <PortraitControls s={s} act={act}/>}
          {page === 'roles' && (
            <button className="light" onClick={() => setEdit(blankRole(s))}>
              <Icon name="plus" size={15} />
              新建职位
            </button>
          )}
          {page === 'chat' && (
            <>
              <AwayBriefing key={c?.project || s.project || 'no-project'} project={c?.project||s.project||''} conversationId={c?.id}
                jump={(cid,item)=>{
                  const {taskId:tid,target}=item;
                  let anchor=item.parentId?'task-'+tid:s.events.find(e=>e.taskId===tid && e.type==='user')?.id;
                  if(target==='permission') {
                    const approval=s.decisions.find(d=>d.taskId===tid && d.status==='pending');
                    if(approval) anchor='task-permission-'+approval.id;
                  }
                  if(!item.parentId && target==='result') {
                    const result=s.events.find(e=>e.id===item.eventId),r=result?.payload;
                    if(result && r && (r.partial || r.state==='needs_review' || (Array.isArray(r.checks)&&r.checks.length) ||
                        (Array.isArray(r.unresolved)&&r.unresolved.length))) anchor='task-result-'+result.id;
                    else if(result) anchor=s.events.find(e=>e.taskId===tid && e.attemptId===result.attemptId &&
                      ['text','answer','error'].includes(e.type))?.id || anchor;
                  }
                  setFocus('');
                  requestAnimationFrame(()=>openChat(cid,anchor));
                }}/>
              <IB icon="layers" label="运行过程" onClick={() => setPanel('process')} />
              <IB icon="file" label="任务产物" onClick={() => setPanel('files')} />
              <button className="ib" ref={previewButton} title="本地页面预览" aria-label="本地页面预览"
                aria-controls="local-preview" aria-expanded={showPreview} onClick={() => setShowPreview(!showPreview)}>
                <Icon name="globe" />
              </button>
              <IB icon="panel" label={env && !showPreview ? '收起环境栏' : '展开环境栏'} onClick={() => {
                if (showPreview) { setShowPreview(false); setEnv(true); }
                else setEnv(!env);
              }} />
            </>
          )}
        </header>
        {page === 'chat' && (
          <div className={'chatSplit' + (showPreview ? ' withPreview' : '')}>
          <MaterialScope key={JSON.stringify([s.dataDir, c?.project, c?.id])}
            conversationId={c?.id || ''} storageKey={'dispatch:materials:v1:' + JSON.stringify([s.dataDir, c?.project, c?.id])}>
          <LocalPreviewContext.Provider value={(url) => {
            setPreviewLink({ url });
            setShowPreview(true);
          }}>
          <Chat
            key={id || 'new' + draftKey}
            s={s}
            conversation={c}
            openChat={openChat}
            records={records}
            role={role}
            showEnv={env && !showPreview}
            hideEnv={() => setEnv(false)}
            initial={initial}
            act={act}
            onSend={send}
            binding={() => {
              if (c && activeStates.includes(c.status)) setError('本轮结束后可切换主职位和运行配置。');
              else setBinding(true);
            }}
            editRole={setEdit}
            pick={pick}
            save={setTemplate}
            focus={focus}
            panel={panel}
            closePanel={() => setPanel(null)}
            openRuntime={() => go('settings')}
          />
          </LocalPreviewContext.Provider>
          <PreviewPane key={draftKey + ':' + (c?.project || s.project || '')} open={showPreview}
            conversationId={c?.id || ''} request={previewLink}
            close={() => { setShowPreview(false); previewButton.current?.focus(); }} />
          </MaterialScope>
          </div>
        )}
        {page === 'roles' && <Roles s={s} edit={setEdit} />}{' '}
        {page === 'search' && <Search s={s} open={openChat} />}{' '}
        {page === 'templates' && (
          <Templates s={s} use={t => {
            if (draftExists(chatDraftKey(s.dataDir,s.project || ''))) setOffer(t);
            else newChat(t);
          }} save={() => setTemplate({ text: '', mentions: [] })} act={act} />
        )}
        {page === 'plugins' && <Plugins s={s} act={act} />}{' '}
        {page === 'settings' && <SettingsPage s={s} act={act} pick={pick} />}
      </section>
      {edit && (
        <RoleEditor
          key={edit.id}
          s={s}
          role={edit}
          close={() => setEdit(null)}
          act={act}
          duplicate={setEdit}
        />
      )}
      {binding && role && (
        <Binding s={s} role={role} act={act} close={() => setBinding(false)} choose={setChosen} />
      )}
      {offer && (
        <Modal title="保留现有草稿" close={() => setOffer(null)}>
          <div className="modalBody form">
            <p>新任务里有未发送的草稿。正文、附件和已选职位都会保留。</p>
            <p className="hint">
              {draftExists(templateDraftKey(s.dataDir,s.project || '',offer.id))
                ? '会继续上次编辑的模板副本。'
                : '将单独打开「' + offer.name + '」的副本。'}
              点击「新任务」可随时返回原草稿。
            </p>
            <footer>
              <span/>
              <button className="light" onClick={()=>{setOffer(null);newChat();}}>返回草稿</button>
              <button className="primary" onClick={()=>{setOffer(null);newChat(offer);}}>使用模板副本</button>
            </footer>
          </div>
        </Modal>
      )}
      {template && (
        <SaveTemplate
          {...template}
          roleId={role?.id || s.settings.defaultRoleId}
          close={() => setTemplate(null)}
          act={act}
        />
      )}
      {(error || loadError) &&
        createPortal(
          <div className="toast" role="alert">
            <span>{error || loadError}</span>
            {!error && loadError && <button className="light" onClick={() => setRetry(v => v + 1)}>重试</button>}
            <IB
              icon="close"
              label="关闭提示"
              onClick={() => {
                setError('');
                setLoadError('');
              }}
            />
          </div>,
          Array.from(document.querySelectorAll('dialog[open]')).at(-1) || document.body,
        )}
    </div>
    </PortraitContext.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
