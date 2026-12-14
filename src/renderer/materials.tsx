import React, { useContext, useEffect, useRef, useState } from 'react';
import { api } from './model';
import { Icon, Modal } from './elements';
import './materials.css';
import type { AdviceLabel, AdviceOrigin } from './advice-summary';
import { AdviceDraftNotice } from './AdviceDraftNotice';
import { keepPicked, type DraftConflict } from './advice-draft';

export const AdviceLabels = React.createContext<ReadonlyMap<string,AdviceLabel>>(new Map());
export const AdviceOrigins = React.createContext<ReadonlyMap<string,AdviceOrigin>>(new Map());

export type Quote = { kind: 'quote'; eventId: string; taskId: string; roleName: string; text: string };
export type Capture = { kind: 'capture'; captureId: string; url: string; width: number; height: number; note: string };
export type CheckMaterial = {kind:'check';bookmarkId:string;runId:string;name:string;status:'passed'|'different'|'unavailable';at:string;summary:string};
export type Material = Quote | Capture | CheckMaterial;
type CapturePreview = { id: string; thumbnail: string };

export function isMaterial(value: unknown): value is Material {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string,unknown>;
  if(m.kind==='check')return typeof m.bookmarkId==='string' && typeof m.runId==='string' &&
    typeof m.summary==='string' && typeof m.name==='string' && typeof m.at==='string' &&
    (m.status==='passed' || m.status==='different' || m.status==='unavailable');
  if (m.kind==='capture') return typeof m.captureId === 'string' &&
    typeof m.note === 'string' && typeof m.url === 'string' && typeof m.width === 'number' && typeof m.height === 'number';
  return m.kind === 'quote' && typeof m.eventId === 'string' && typeof m.text === 'string' &&
    typeof m.taskId === 'string' && typeof m.roleName === 'string';
}

function keyOf(m: Material) {
  if(m.kind==='check')return 'check:'+m.runId;
  return m.kind === 'capture' ? m.captureId : JSON.stringify([m.eventId, m.text]);
}
const temporary = new Map<string, Material[]>();
function load(key: string) {
  if (temporary.has(key)) return temporary.get(key)!;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter(isMaterial) : [];
  } catch { return []; }
}

type MaterialDraft = {
  conversationId: string;
  items: Material[];
  persisted: boolean;
  add: (value: Material, preview?: CapturePreview) => void;
  appendQuotes: (expected: Material[], extra: Quote[]) => boolean;
  keepAdvice: (expected: Material[], conflict: DraftConflict) => ReturnType<typeof keepPicked>;
  reorder: (expected: Material[], order: number[]) => boolean;
  clearSent: (sent: Material[]) => void;
  remove: (value: Material) => void;
  updateNote: (value: Capture, note: string) => void;
  thumbnail: (id: string) => Promise<string>;
};
const Context = React.createContext<MaterialDraft | null>(null);
export function useMaterialDraft() {
  const ctx = useContext(Context);
  if (!ctx) throw Error('派工材料缺少所属会话');
  return ctx;
}

export function MaterialScope({ conversationId, storageKey, children }: {
  conversationId: string; storageKey: string; children: React.ReactNode;
}) {
  const [items, setItems] = useState<Material[]>(() => conversationId ? load(storageKey) : []);
  const [persisted, setPersisted] = useState(!temporary.has(storageKey));
  const current = useRef(items);
  const previews = useRef(new Map<string, Promise<string>>());
  function write(next: Material[]) {
    current.current = next;
    setItems(next);
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
      temporary.delete(storageKey);
      setPersisted(true);
    } catch { temporary.set(storageKey, next); setPersisted(false); }
  }
  function add(item: Material, preview?: CapturePreview) {
    if (!conversationId) return;
    if (preview) previews.current.set(preview.id, Promise.resolve(preview.thumbnail));
    if (!current.current.some((m) => keyOf(m) === keyOf(item))) write([...current.current, item]);
  }
  // An inspected selection must go in as a whole, against the inspected draft.
  function appendQuotes(expected: Material[], extra: Quote[]) {
    if (!conversationId || expected !== current.current || !extra.length) return false;
    const next = [...expected, ...extra];
    if (new Set(next.map(keyOf)).size !== next.length) return false;
    write(next);
    return true;
  }
  function reorder(expected: Material[], order: number[]) {
    if (expected !== current.current || order.length !== expected.length ||
        new Set(order).size !== order.length || order.some(i => !Number.isInteger(i) || !expected[i])) return false;
    write(order.map(i => expected[i]));
    return true;
  }
  function thumbnail(id: string) {
    const cached = previews.current.get(id);
    if (cached) return cached;
    const result = api('preview.thumbnail', { conversationId, id }).then((view: CapturePreview) => view.thumbnail as string);
    previews.current.set(id, result);
    result.catch(() => previews.current.delete(id));
    return result;
  }
  return <Context.Provider value={{ items, persisted, conversationId, add, appendQuotes, reorder, thumbnail,
    keepAdvice: (expected,conflict) => conversationId
      ? keepPicked(expected,conflict,()=>current.current,write) : undefined,
    remove: (item) => write(current.current.filter((m) => keyOf(m) !== keyOf(item))),
    updateNote: (item, note) => write(current.current.map((m) =>
      m.kind === 'capture' && m.captureId === item.captureId ? { ...m, note } : m)),
    clearSent: (sent) => write(current.current.filter((m) => !sent.includes(m))),
  }}>{children}</Context.Provider>;
}

export function serializeMaterials(items: Material[]) {
  return items.map((item) => {
    if(item.kind==='check')return {kind:item.kind,bookmarkId:item.bookmarkId,runId:item.runId};
    if(item.kind==='capture')return {kind:item.kind,captureId:item.captureId,note:item.note};
    return {kind:item.kind,eventId:item.eventId,text:item.text};
  });
}

function jumpToQuote(item: Quote) {
  const card = document.getElementById('task-' + item.taskId);
  if (!(card instanceof HTMLDetailsElement)) return;
  const live = card.dataset.receiptEvent === item.eventId;
  const observer = new MutationObserver(reveal);
  const timeout = window.setTimeout(() => observer.disconnect(), 5000);
  function reveal() {
    if (!live) {
      const archive = card?.querySelector<HTMLDetailsElement>('.handoffNative');
      if (archive) archive.open = true;
    }
    const target = document.getElementById((live ? 'quote-' : 'ev-') + item.eventId);
    if (!target) return;
    observer.disconnect();
    window.clearTimeout(timeout);
    if (target instanceof HTMLDetailsElement) target.open = true;
    target.tabIndex = -1;
    target.focus({preventScroll:true});
    target.scrollIntoView({ block: 'center' });
    target.classList.add('hit');
    window.setTimeout(() => target.classList.remove('hit'), 1600);
  }
  // Opening details schedules an asynchronous toggle event and React renders
  // the source afterwards. Its timing varies with the size of the conversation.
  observer.observe(card, {childList:true, subtree:true});
  card.open = true;
  reveal();
}

function CaptureImage({ item }: {item: Capture}) {
  const { conversationId, thumbnail } = useMaterialDraft();
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  const [inspect, setInspect] = useState(false);
  useEffect(() => {
    let active = true;
    thumbnail(item.captureId).then((value) => { if (active) setImage(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [conversationId, item.captureId]);
  return <>
    <button className="materialThumb" aria-label="查看框选截图" title="查看原始截图" onClick={() => setInspect(true)}>
      {image ? <img src={image} alt="框选的页面截图" /> :
        <span className="materialThumbFallback" title={failed ? '缩略图不可用' : '正在读取缩略图'}><Icon name="crop" /></span>}
    </button>
    {inspect && <CaptureViewer item={item} conversationId={conversationId} close={() => setInspect(false)}/>}
  </>;
}

function CaptureViewer({ item, conversationId, close }: {item: Capture; conversationId: string; close: () => void}) {
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api('preview.image', {conversationId, id:item.captureId})
      .then((view: CapturePreview) => { if (active) setSource(view.thumbnail); })
      .catch(() => { if (active) setError('原始截图读取失败。请关闭后重试。'); });
    return () => { active = false; };
  }, [conversationId, item.captureId]);
  return <Modal title="框选截图" close={close} wide>
    <div className="modalBody materialImageViewer">
      {source ? <img src={source} alt="原始框选截图" /> : <p role={error ? 'alert' : 'status'}>{error || '正在读取截图…'}</p>}
      {item.note && <p>{item.note}</p>}
      <small>{item.width} × {item.height} · {item.url}</small>
    </div>
  </Modal>;
}

export function MaterialList({ items, draft = false, disabled = false }: {items: Material[]; draft?: boolean; disabled?: boolean}) {
  const ctx = useMaterialDraft();
  const labels = useContext(AdviceLabels);
  const origins = useContext(AdviceOrigins);
  if (!items.length) return null;
  const multi = new Set(items.flatMap(m => m.kind === 'quote' && origins.has(m.eventId)
    ? [origins.get(m.eventId)!.inboxId] : [])).size > 1;
  return <>
  {draft && ctx.conversationId && <AdviceDraftNotice key={ctx.conversationId} items={items}
    labels={labels} origins={origins} disabled={disabled} keep={ctx.keepAdvice}/>}
  <ul className={'materialList' + (draft ? ' draftMaterials' : '')} aria-label={draft ? '派工草稿材料' : '本轮派工材料'}>
    {items.map((item) => <li key={keyOf(item)} className={'materialItem ' + item.kind}>
      {item.kind === 'check' ? <>
        <Icon name="shield" size={16}/>
        <details className="materialCheck"><summary>{item.name} · {{passed:'通过',different:'有差异',unavailable:'无法复验'}[item.status]}</summary>
          <pre>{item.summary}</pre></details>
      </> : item.kind === 'quote' ? <>
        <Icon name="quote" size={16} />
        <div className="materialDetail">
          <button className="materialSource" title="跳到原始回执" onClick={() => jumpToQuote(item)}>
            {labels.has(item.eventId) && <AdviceTag label={labels.get(item.eventId)!}
              group={multi ? origins.get(item.eventId)?.groupNumber : undefined}/>}
            {item.roleName}的回执 <Icon name="arrow" size={12}/></button>
          <span className="materialExcerpt" title={item.text}>{item.text}</span>
        </div>
      </> : <>
        <CaptureImage item={item} />
        <div className="materialDetail">
          <span className="materialLabel" title={item.url}>页面框选 <small>{item.width} × {item.height}</small></span>
          {draft ? <input id={'capture-note-' + item.captureId} aria-label="截图留言" placeholder="补充截图留言…" maxLength={4000} disabled={disabled}
            value={item.note} onChange={(e) => ctx.updateNote(item, e.target.value)} />
            : item.note && <span className="materialExcerpt">{item.note}</span>}
        </div>
      </>}
      {draft && <button className="materialRemove" disabled={disabled}
        aria-label={{quote:'移除回执引用',capture:'移除框选截图',check:'移除复验记录'}[item.kind]} onClick={() => ctx.remove(item)}><Icon name="close" size={13} /></button>}
    </li>)}
  </ul>
  </>;
}

function AdviceTag({label,group}: {label: AdviceLabel; group?: number}) {
  return <span className="materialSlot" data-slot={label.slot}>
    {group ? '第 ' + group + ' 组 · ' : ''}方案 {label.slot}{label.selected===null?'':label.selected?' · 已选':' · 未选'}
  </span>;
}
