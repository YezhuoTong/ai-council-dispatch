import React, { useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { Act, Role, Snapshot, Template, TemplateContent, api, displayRuntime, modelLabel, roleReason } from './model';
import { IB, Icon, PortraitContext, PortraitImage } from './elements';
import { resolvePortrait, scaledPortrait, tilePosition } from './portraits';
import { MentionPreview, useMentionPreview } from './MentionPreview';
import { matchMentions } from './mention-search';
import { clearSubmittedDraft, draftKey, templateDraftKey, restoreDraft, roleChip, saveDraft } from './drafts';
import { resolveTemplateMentions, type MentionSpan } from '../main/template-mentions.mjs';
import { Material, MaterialList, useMaterialDraft } from './materials';
import { MaterialInspector } from './MaterialInspector';
import { CollaborationGuide } from './CollaborationGuide';
import { collaborationReason, editorRange, editorText, mentionStarts, plainMentions } from './plain-mentions';
import { activeMention, duplicateNumbers, stepMention } from './mention-menu';
import './plain-mentions.css';
import './mention-menu.css';
import './compact-composer.css';

type Props = {
  conversationId?: string;
  state: Snapshot;
  role?: Role;
  active: boolean;
  canSteer: boolean;
  initial?: Template;
  act: Act;
  onBinding: () => void;
  onStop: () => void;
  onSend: (text: string, mentions: string[], refs: string[], independent: boolean, materials: Material[]) => Promise<void>;
  onRole: (r: Role) => void;
  onTemplate: (content: TemplateContent) => void;
};
function draftText(node: HTMLElement) {
  return node.innerText.replaceAll('\u00a0', ' ').replaceAll('\u200b', '').trim();
}
function roleDetails(role: Role, number?: number) {
  return [number && '同名 ' + number, modelLabel(role), displayRuntime(role.runtime)].filter(Boolean).join(' · ');
}
const roleAccess = (role: Role) => role.access === 'workspace-write' ? '项目可写' : '只读';
function trailingAt(text: string) {
  const at = text.lastIndexOf('@');
  return at >= 0 && /(?:^|[\s\ufffc])@\s*$/u.test(text) && mentionStarts(text).includes(at) ? at : -1;
}
function hasBody(text: string) {
  const at = trailingAt(text);
  return Boolean((at === -1 ? text : text.slice(0, at)).replace(/[\ufffc\u200b]/g, '').trim());
}
function templateFragment(t: Template, roles: Role[]) {
  const frag = document.createDocumentFragment();
  let cursor = 0;
  for (const {start,end,roleId} of resolveTemplateMentions(t,roles)) {
    const role = roles.find(r=>r.id===roleId);
    if (!role) continue;
    frag.append(t.text.slice(cursor,start),roleChip(role));
    cursor = end;
  }
  frag.append(t.text.slice(cursor));
  return frag;
}

// Use a disposable rendered copy so Chromium applies identical line-break and
// whitespace rules. A pasted plain @label cannot borrow another chip's identity.
function captureTemplate(root: HTMLElement, independent: boolean): TemplateContent {
  const text = draftText(root);
  const raw = {text,independent,mentions:[],mentionSpans:[]};
  if (!root.querySelector('.mention[data-role-id]')) return raw;
  const copy = root.cloneNode(true) as HTMLElement;
  const chips = Array.from(copy.querySelectorAll<HTMLElement>('span.mention[data-role-id][contenteditable=false]'));
  let marker = '\uE000dispatch\uE001';
  while (text.includes(marker)) marker += '\uE001';
  for (const chip of chips) chip.textContent = marker + chip.textContent + marker;
  copy.inert = true;
  copy.style.cssText = 'position:fixed;left:-200vw;opacity:0;pointer-events:none';
  root.after(copy);
  try {
    const parts = draftText(copy).split(marker);
    if (parts.length !== chips.length*2+1 || parts.join('') !== text) return raw;
    const mentionSpans: MentionSpan[] = [];
    let cursor = 0;
    for (const [i,chip] of chips.entries()) {
      cursor += parts[i*2].length;
      const end = cursor + parts[i*2+1].length;
      mentionSpans.push({roleId:chip.dataset.roleId!,start:cursor,end});
      cursor = end;
    }
    return {text,independent,mentions:[...new Set(mentionSpans.map(m=>m.roleId))],mentionSpans};
  } finally { copy.remove(); }
}
export function Composer(p: Props) {
  const project = p.state.conversations.find((c) => c.id === p.conversationId)?.project ?? p.state.project;
  const [selectingFirstProject, setSelectingFirstProject] = useState(false);
  const scope = selectingFirstProject ? '' : project;
  const scopedKey = (project: string) => p.initial?.id && !p.conversationId
    ? templateDraftKey(p.state.dataDir,project,p.initial.id)
    : draftKey(p.state.dataDir,project,p.conversationId);
  const storageKey = scopedKey(scope);
  const previous = useRef({ project: scope, dataDir: p.state.dataDir });
  const unassignedKey = !p.conversationId && scope && !previous.current.project &&
    previous.current.dataDir === p.state.dataDir ? scopedKey('') : undefined;
  useLayoutEffect(() => {
    previous.current = { project: scope, dataDir: p.state.dataDir };
  }, [scope, p.state.dataDir]);
  return <ScopedComposer key={storageKey} {...p} storageKey={storageKey}
    unassignedKey={unassignedKey} onSubmitting={project ? undefined : setSelectingFirstProject} />;
}

function ScopedComposer(p: Props & {
  storageKey: string; unassignedKey?: string; onSubmitting?: (busy: boolean) => void;
}) {
  const materials = useMaterialDraft();
  const menuId = useId();
  const ed = useRef<HTMLDivElement>(null),
    match = useRef<Range | null>(null),
    list = useRef<HTMLDivElement>(null),
    composing = useRef(false),
    sendingLock = useRef(false),
    editorChanges = useRef<MutationObserver | null>(null);
  const [query, setQuery] = useState<string | null>(null),
    [picked, setPicked] = useState<{ id: string; keyboard: boolean } | null>(null),
    [refs, setRefs] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [filled, setFilled] = useState(false),
    [independent, setIndependent] = useState(false),
    [draft, setDraft] = useState<{ text: string; selectedIds: string[] }>({ text: '', selectedIds: [] }),
    [inComposition, setInComposition] = useState(false),
    [persisted, setPersisted] = useState(true);
  const { theme, compact } = React.useContext(PortraitContext);
  const duplicates = React.useMemo(() => duplicateNumbers(p.state.roles), [p.state.roles]);
  const rows = query === null ? [] : matchMentions(p.state.roles,query,theme,compact)
    .map(role => ({ role, reason: unavailable([role], draft.selectedIds, true) }));
  const showChoiceHint = rows.some(({ role }) => duplicates.has(role.id));
  // Hovering a namesake should allow a preview, but never arm Enter. Clicking
  // that specific option, or selecting it with the arrow keys, is deliberate.
  const selected = picked && !picked.keyboard && duplicates.has(picked.id)
    ? -1 : activeMention(rows, query ?? '', picked?.id ?? null, duplicates);
  const peek = useMentionPreview(query,rows[selected]?.role.id);
  const peekIndex = peek.id ? rows.findIndex(r=>r.role.id===peek.id) : -1;
  const runtime = p.state.runtimes.find((rt) => rt.id === p.role?.runtime);
  const mayWrite = p.role?.access === 'workspace-write';
  const permission = runtime?.available && p.role?.enabled &&
    runtime.capabilities?.[mayWrite ? 'workspaceWrite' : 'readOnly'] === true
    ? (mayWrite ? '项目可写' : '只读') : '权限待配置';
  const mentionIds = () => [
    ...new Set(
      Array.from(ed.current!.querySelectorAll<HTMLElement>('.mention[data-role-id]')).map(
        (el) => el.dataset.roleId!,
      ),
    ),
  ];
  function syncEditor(root: HTMLElement) {
    const view = editorText(root);
    setFilled(Boolean(draftText(root)));
    setDraft({ text: view.text, selectedIds: mentionIds() });
    return view;
  }
  function inspect() {
    if (!ed.current) return;
    const view = syncEditor(ed.current);
    const sel = window.getSelection();
    if (
      !sel ||
      !sel.isCollapsed ||
      !ed.current.contains(sel.focusNode) ||
      sel.focusNode?.nodeType !== Node.TEXT_NODE
    ) {
      setQuery(null);
      return;
    }
    const node = sel.focusNode,
      text = node.textContent?.slice(0, sel.focusOffset) || '',
      m = text.match(/@([^\s@,，。；;！!?？、（）()\n]{0,32})$/u);
    const run = m && view.runs.find(r => r.node === node);
    if (!m || !run || !mentionStarts(view.text).includes(run.start + sel.focusOffset - m[0].length) ||
        (p.state.roles.some(r => m[1].startsWith(r.name)) &&
          !matchMentions(p.state.roles, m[1], theme, compact).length)) {
      setQuery(null);
      return;
    }
    const range = document.createRange();
    range.setStart(node, sel.focusOffset - m[0].length);
    range.setEnd(node, sel.focusOffset);
    match.current = range;
    if (query !== m[1]) setPicked(null);
    setQuery(m[1]);
  }
  function remember(nextRefs = refs, nextIndependent = independent) {
    if (!ed.current) return null;
    // The normal input and chip handlers have already consumed these edits.
    editorChanges.current?.takeRecords();
    const saved = saveDraft(p.storageKey, ed.current, nextRefs, nextIndependent);
    setPersisted(saved.persisted);
    return saved.value;
  }
  const onExternalEdit = useEffectEvent(() => {
    if (composing.current || sendingLock.current || !ed.current) return;
    inspect();
    remember();
  });
  // Keep the editable label and miniature in sync by stable ID. A decorative
  // pseudo-element is never part of the task text or stored draft.
  useLayoutEffect(() => {
    const root = ed.current;
    if (!root || inComposition || busy) return;
    for (const chip of root.querySelectorAll<HTMLElement>('span.mention[contenteditable=false][data-role-id]')) {
      const role = p.state.roles.find(r => r.id === chip.dataset.roleId);
      if (!role) {
        chip.removeAttribute('data-sheet');
        chip.removeAttribute('title');
        chip.removeAttribute('aria-label');
        continue;
      }
      const name = '@' + role.name;
      if (chip.textContent !== name) chip.textContent = name;
      const label = [name, roleDetails(role, duplicates.get(role.id)), roleAccess(role),
        roleReason(role, p.state.runtimes)].filter(Boolean).join(' · ');
      if (chip.title !== label) chip.title = label;
      if (chip.getAttribute('aria-label') !== label) chip.setAttribute('aria-label', label);
      const {sheet,position} = tilePosition(scaledPortrait(resolvePortrait(role,theme),16,compact));
      if (chip.dataset.sheet !== sheet) chip.dataset.sheet = sheet;
      if (chip.style.getPropertyValue('--portrait-pos') !== position) chip.style.setProperty('--portrait-pos',position);
    }
  },[draft,p.state.roles,p.state.runtimes,duplicates,theme,compact,busy,inComposition]);
  useLayoutEffect(() => {
    const root = ed.current;
    if (!root) return;
    let saved = restoreDraft(p.storageKey, root, p.state.roles);
    // Move only the first unassigned draft to a newly selected project.
    if (!saved && p.unassignedKey) {
      saved = restoreDraft(p.unassignedKey, root, p.state.roles);
      if (saved) {
        saved.persisted = saveDraft(p.storageKey, root, saved.refs, saved.independent).persisted;
        if (saved.persisted) clearSubmittedDraft(p.unassignedKey, saved.value);
      }
    }
    if (p.initial && !saved) {
      root.replaceChildren(templateFragment(p.initial, p.state.roles));
      setRefs([]);
      setIndependent(!!p.initial.independent);
      remember([], !!p.initial.independent);
    } else {
      setRefs(saved?.refs ?? []);
      setIndependent(saved?.independent ?? false);
      setPersisted(saved?.persisted ?? true);
    }
    syncEditor(root);
    setQuery(null);
    // Windows accessibility APIs can replace the editable contents without
    // dispatching an input event. Observe just this restored draft's editor.
    const observer = new MutationObserver(onExternalEdit);
    editorChanges.current = observer;
    observer.observe(root, {childList:true, characterData:true, subtree:true, attributes:true, attributeFilter:['data-role-id','class']});
    return () => { observer.disconnect(); editorChanges.current = null; };
  }, []);
  useLayoutEffect(() => {
    const menu = list.current;
    if (!menu) return;
    const row = menu.querySelector<HTMLElement>('[aria-selected=true]');
    if (!row) {
      if (!picked) menu.scrollTop = 0;
      return;
    }
    // Keep the option visible even in a narrow split view, without moving the editor.
    const reveal = () => {
      const top = row.offsetTop, bottom = top + row.offsetHeight;
      if (top < menu.scrollTop) menu.scrollTop = top;
      else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [selected, query, showChoiceHint, p.state.settings.largeMentionFaces]);
  function insert(r: Role) {
    if (!ed.current || composing.current || sendingLock.current || unavailable([r], mentionIds(), true) || !match.current) return;
    const range = match.current;
    if (!ed.current.contains(range.startContainer) || query === null || range.toString() !== '@' + query) return;
    range.deleteContents();
    const chip = roleChip(r),
      space = document.createTextNode('\u00a0');
    range.insertNode(chip);
    chip.after(space);
    range.setStart(space, 1);
    finishInsertion(ed.current, range, independent);
  }
  function unavailable(matches: Role[], ids: string[], fromMenu = false) {
    if (matches.length !== 1 || (!fromMenu && duplicates.has(matches[0].id)))
      return '有同名职位，请用 @ 菜单选择';
    const [role] = matches;
    return roleReason(role, p.state.runtimes) || collaborationReason(role, p.role, ids, independent);
  }
  function promote(name: string, roleId: string) {
    const root = ed.current;
    if (!root || p.active || composing.current || sendingLock.current) return;
    // Resolve from the current editor again. A restored draft or an external
    // edit must never turn a stale suggestion into authority for another role.
    const view = editorText(root), ids = mentionIds();
    const hit = plainMentions(view.text, p.state.roles, ids).find(h => h.name === name);
    if (!hit || hit.matches[0]?.id !== roleId || unavailable(hit.matches, ids)) return;
    const range = editorRange(view, hit.start, hit.start + name.length + 1);
    if (!range || range.toString().replaceAll('\u00a0', ' ') !== '@' + name) return;
    const chip = roleChip(hit.matches[0]);
    range.deleteContents();
    range.insertNode(chip);
    range.setStartAfter(chip);
    finishInsertion(root, range, independent);
  }
  function finishInsertion(root: HTMLElement, range: Range, mode: boolean) {
    range.collapse(true);
    root.focus({preventScroll:true});
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    setQuery(null);
    setIndependent(mode);
    syncEditor(root);
    remember(refs, mode);
    // A selected chip can move the caret to a new line in a long, narrow draft.
    // Scroll only the editor, without moving the conversation or the preview.
    requestAnimationFrame(() => {
      if (document.activeElement !== root || !sel?.isCollapsed || !sel.rangeCount ||
        sel.getRangeAt(0) !== range || !root.contains(range.startContainer)) return;
      const box = root.getBoundingClientRect();
      const caret = range.getBoundingClientRect();
      const prior = range.startContainer === root ? root.childNodes[range.startOffset - 1] : undefined;
      const rect = caret.height ? caret : prior instanceof HTMLElement ? prior.getBoundingClientRect() : null;
      if (!rect || !rect.height) return;
      if (rect.bottom > box.bottom - 3) root.scrollTop += Math.ceil(rect.bottom - box.bottom) + 4;
      else if (rect.top < box.top + 3) root.scrollTop -= Math.ceil(box.top - rect.top) + 4;
    });
  }
  function applyGuide({ parts, independent: mode = independent }: {
    parts: (string | { roleId: string })[]; independent?: boolean;
  }) {
    const root = ed.current;
    if (!root || p.active || composing.current || sendingLock.current) return;
    const ids = new Set(mentionIds()), fragment = document.createDocumentFragment();
    for (const part of parts) {
      if (typeof part === 'string') fragment.append(part);
      else {
        const role = p.state.roles.find(r => r.id === part.roleId);
        if (!role || roleReason(role, p.state.runtimes) || !p.role?.canDelegate || role.id === p.role.id) return;
        fragment.append(ids.has(role.id) ? role.name : roleChip(role));
        ids.add(role.id);
      }
    }
    const view = editorText(root), at = trailingAt(view.text);
    if (at >= 0) editorRange(view, at, at + 1)?.deleteContents();
    if (!draftText(root)) root.replaceChildren();
    else root.append(hasBody(view.text) ? '\n\n' : ' ');
    root.append(fragment);
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    finishInsertion(root, range, mode);
    // Closing a native modal restores focus to its launch button after the
    // click handler. Put the caret at the end once that restoration is done.
    requestAnimationFrame(() => {
      if (ed.current !== root || sendingLock.current || composing.current) return;
      if (document.activeElement !== root) {
        root.focus();
        window.getSelection()?.collapse(root, root.childNodes.length);
      }
      root.scrollTop = root.scrollHeight;
    });
  }
  async function send() {
    if (!ed.current || sendingLock.current || composing.current) return;
    const text = draftText(ed.current);
    if (!text) return;
    sendingLock.current = true;
    p.onSubmitting?.(true);
    setBusy(true);
    setQuery(null);
    const submitted = remember();
    try {
      await p.act(async () => {
        await p.onSend(text, mentionIds(), refs, independent, materials.items);
        materials.clearSent(materials.items);
        clearSubmittedDraft(p.storageKey, submitted);
        setIndependent(false);
        setDraft({ text: '', selectedIds: [] });
        ed.current?.replaceChildren();
        editorChanges.current?.takeRecords();
        setFilled(false);
        setRefs([]);
      });
    } finally {
      sendingLock.current = false;
      p.onSubmitting?.(false);
      setBusy(false);
    }
  }
  function atMenu() {
    const root = ed.current;
    if (!root) return;
    root.focus();
    let sel = window.getSelection();
    if (!sel?.rangeCount || !root.contains(sel.anchorNode)) {
      const r = document.createRange();
      r.selectNodeContents(root);
      r.collapse(false);
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    const before = document.createRange();
    before.selectNodeContents(root);
    if (sel?.rangeCount) {
      const { startContainer, startOffset } = sel.getRangeAt(0);
      before.setEnd(startContainer, startOffset);
    }
    const text = before.toString();
    document.execCommand('insertText', false, mentionStarts(text + '@').includes(text.length) ? '@' : ' @');
    inspect();
  }
  const { selectedIds } = draft;
  const showHints = !p.active && !busy && !inComposition && query === null;
  const hints = showHints ? plainMentions(draft.text, p.state.roles, selectedIds) : [];
  const stale = showHints ? p.state.roles.filter(r => selectedIds.includes(r.id) && roleReason(r, p.state.runtimes)) : [];
  return (
    <div className="composerArea">
      {peekIndex !== -1 && <MentionPreview anchorId={menuId + '-' + peekIndex}
        role={rows[peekIndex].role} reason={rows[peekIndex].reason} number={duplicates.get(rows[peekIndex].role.id)}/>}
      {query !== null && (
        <div
          className="mentionMenu"
          data-large={p.state.settings.largeMentionFaces === true}
          id={menuId}
          role="listbox"
          aria-label="选择职位"
          ref={list}
          onScroll={() => { if (!peek.key) peek.close(); }}
          data-testid="mention-menu"
        >
          {showChoiceHint && <p className="mentionChoiceHint" role="status" id={menuId + '-hint'}>
            同名职位请点选，或用 ↑↓ 选择后按回车
          </p>}
          {rows.map(({ role: r, reason }, i) => {
            const details = roleDetails(r, duplicates.get(r.id));
            const access = roleAccess(r);
            return (
              <button
                key={r.id}
                id={menuId + '-' + i}
                type="button"
                tabIndex={-1}
                role="option"
                aria-selected={selected === i}
                aria-disabled={!!reason}
                aria-description={r.description}
                title={[r.name, details, reason || access, r.description].filter(Boolean).join('\n')}
                onPointerOver={e => {
                  if (e.pointerType === 'mouse' && (e.target as Element).classList.contains('avatar')) peek.hover(r.id);
                }}
                onPointerOut={e => {
                  if ((e.target as Element).classList.contains('avatar')) peek.close();
                }}
                className={selected === i ? 'focus' : ''}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(r)}
                onPointerMove={e => {
                  // Keyboard scrolling can move a row under a stationary mouse.
                  if (e.pointerType === 'mouse' && (e.movementX || e.movementY) &&
                      (!picked || picked.id !== r.id || picked.keyboard)) setPicked({ id: r.id, keyboard: false });
                }}
              >
                <PortraitImage portrait={scaledPortrait(resolvePortrait(r,theme),32,compact)}
                  size={p.state.settings.largeMentionFaces === true ? 44 : 32} tooltip={false} />
                <b>{r.name}</b>
                <span className="mentionModel">{details}</span>
                <small data-access={reason ? undefined : r.access}>{reason || access}</small>
              </button>
            );
          })}
          {!rows.length && <p role="status">没有匹配的职位，试试职位名、拼音首字母或模型名</p>}
        </div>
      )}
      {independent && (
        <div className="independentHint">
          独立建议 · 已选择 {selectedIds.length} / 2 位。请选择两位只读职位，双方结束后由主职位汇总。
        </div>
      )}
      <div className="composerBox">
        {!!materials.items.length && <MaterialInspector primary={p.role} disabled={busy}
          peers={selectedIds.flatMap(id=>p.state.roles.filter(r=>r.id===id))} text={draft.text}/>}
        <MaterialList items={materials.items} draft disabled={busy}/>
        {materials.items.some((m) => m.kind === 'capture') &&
          (p.role?.runtime !== 'codex' || (ed.current && mentionIds().some((id) =>
            p.state.roles.find((r) => r.id === id)?.runtime !== 'codex'))) &&
          <p className="materialWarning">Codex 接收截图和留言，其他运行时接收页面地址和留言。</p>}
        {refs.length > 0 && (
          <div className="refList">
            {refs.map((path) => (
              <button
                key={path}
                disabled={busy}
                onClick={() => {
                  const remaining = refs.filter((x) => x !== path);
                  setRefs(remaining);
                  remember(remaining);
                }}
                title={'移除 ' + path}
              >
                <Icon name="file" size={13} />
                {path} ×
              </button>
            ))}
          </div>
        )}
        <div
          role="textbox"
          aria-multiline="true"
          aria-label="任务输入"
          aria-autocomplete="list"
          aria-controls={query !== null ? menuId : undefined}
          aria-describedby={showChoiceHint ? menuId + '-hint' : undefined}
          aria-activedescendant={selected >= 0 ? menuId + '-' + selected : undefined}
          data-testid="composer"
          ref={ed}
          contentEditable={!busy}
          suppressContentEditableWarning
          className="editor"
          data-placeholder={p.active ? '补充任务要求…' : materials.items.length ? '说明如何处理这些材料，输入 @ 选择职位…' : '描述任务，输入 @ 选择职位…'}
          onInput={() => {
            if (composing.current || sendingLock.current) return;
            inspect();
            if (!editorChanges.current || editorChanges.current.takeRecords().length) remember();
          }}
          onBlur={(e) => {
            if (!list.current?.contains(e.relatedTarget as Node)) setQuery(null);
          }}
          onCompositionStart={() => {
            composing.current = true;
            setInComposition(true);
            setQuery(null);
          }}
          onCompositionEnd={() => {
            composing.current = false;
            setInComposition(false);
            if (sendingLock.current) return;
            inspect();
            remember();
          }}
          onClick={(e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>('[data-role-id]');
            const role = p.state.roles.find((r) => r.id === el?.dataset.roleId);
            if (role) p.onRole(role);
            else inspect();
          }}
          onPaste={(e) => {
            e.preventDefault();
            if (sendingLock.current) return;
            document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
            if (!composing.current && ed.current) {
              syncEditor(ed.current);
              if (!editorChanges.current || editorChanges.current.takeRecords().length) remember();
              // Enter after a paste must not silently select the first role.
              setQuery(null);
            }
          }}
          onDrop={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (query !== null && e.key === 'F1') {
              e.preventDefault();
              if (!e.repeat) peek.keyboard();
              return;
            }
            if (query !== null && ['ArrowDown', 'ArrowUp', 'Escape', 'Enter'].includes(e.key)) {
              e.preventDefault();
              if (e.key === 'Escape') {
                peek.close();
                setQuery(null);
                return;
              }
              if (e.key === 'Enter') {
                if (rows[selected]) insert(rows[selected].role);
                return;
              }
              const next = stepMention(rows, selected, e.key === 'ArrowDown' ? 1 : -1);
              if (!peek.key) peek.close();
              if (next >= 0) setPicked({ id: rows[next].role.id, keyboard: true });
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            } else if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key))
              requestAnimationFrame(inspect);
          }}
        />
        {(hints.length > 0 || stale.length > 0) && (
          <div className="plainMentions" role="group" aria-label="草稿中的职位">
            {stale.map(r => <span key={r.id}>@{r.name} · {roleReason(r, p.state.runtimes)}，请重新选择</span>)}
            {hints.map(({ name, matches }) => {
              const reason = unavailable(matches, selectedIds);
              return <span key={'plain-' + name} role="group" aria-label={'@' + name}>
                <span>@{name} {reason || '目前是文字'}</span>
                {!reason && <button type="button" onMouseDown={e => e.preventDefault()}
                  onClick={() => promote(name, matches[0].id)}>选为协作者</button>}
              </span>;
            })}
          </div>
        )}
        <div className="composeTools">
          <div>
            <IB
              icon="clip"
              label="引用项目文件"
              disabled={busy || p.active}
              onClick={() =>
                p.act(async () => {
                  const files = await api('refs.pick', { conversationId: p.conversationId });
                  if (Array.isArray(files) && ed.current) {
                    const selected = [...new Set([...refs, ...files])];
                    setRefs(selected);
                    remember(selected);
                  }
                })
              }
            />
            <button
              className="ib at"
              aria-label="提及职位"
              title="提及职位 · 支持拼音首字母，停在头像上或按 F1 看大图"
              disabled={busy || p.active}
              onClick={atMenu}
            >
              @
            </button>
            {!p.active && <CollaborationGuide state={p.state} role={p.role} selectedIds={selectedIds}
              independent={independent} hasDraft={hasBody(draft.text)} disabled={busy || inComposition}
              onApply={applyGuide} />}
            {!p.active && (
              <button
                className={'ib independent' + (independent ? ' checked' : '')}
                aria-label="独立建议"
                title="由两位只读职位独立提出建议"
                aria-pressed={independent}
                disabled={busy}
                onClick={() => {
                  setIndependent(!independent);
                  remember(refs, !independent);
                }}
              >
                <Icon name="branch" size={17} />
              </button>
            )}
            <IB
              icon="book"
              label="将草稿保存为模板"
              disabled={!filled}
              onClick={() => p.onTemplate(captureTemplate(ed.current!, independent))}
            />
          </div>
          <div>
            {p.active && (
              <button className="subtle" disabled={busy || !filled} onClick={send}>
                {p.canSteer ? '插话' : '排队发送'}
              </button>
            )}
            {p.active ? (
              <button className="send stop" aria-label="停止任务" title="停止任务与子任务" onClick={p.onStop}>
                <Icon name="stop" size={16} />
              </button>
            ) : (
              <button
                className="send"
                disabled={busy || !filled}
                title="发送任务"
                aria-label="发送任务"
                onClick={send}
              >
                <Icon name="send" size={17} />
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="composerFoot">
        <span>
          <span className="dot" />
          {filled || refs.length || independent || materials.items.length
            ? (persisted && materials.persisted ? '草稿已保存' : '草稿暂存于当前窗口') : '本地工作台'}
        </span>
        <button onClick={p.onBinding} title={'选择主职位及运行配置 · ' + permission}>
          <Icon name="terminal" size={13} />
          {displayRuntime(p.role?.runtime)} · {modelLabel(p.role)}
          {p.role?.effort ? ' · ' + p.role.effort : ''}
          <span className="composerPermission">· {permission}</span>
          <Icon name="down" size={12} />
        </button>
      </div>
    </div>
  );
}
