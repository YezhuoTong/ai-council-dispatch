import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PortraitContext, PortraitImage } from './elements';
import { displayRuntime, modelLabel, type Role } from './model';
import { resolvePortrait, scaledPortrait } from './portraits';
import { shortcutFor } from './mention-search';

type Peek = { id: string; key: boolean; query: string };

export function useMentionPreview(query: string | null, roleId: string | undefined) {
  const [peek,setPeek] = useState<Peek | null>(null);
  const wait = useRef<number | undefined>(undefined);
  function close() {
    window.clearTimeout(wait.current);
    setPeek(null);
  }
  useEffect(() => {
    close();
    return () => window.clearTimeout(wait.current);
  },[query]);
  function hover(id: string) {
    close();
    if (query === null) return;
    wait.current = window.setTimeout(()=>setPeek({id,key:false,query}),400);
  }
  function keyboard() {
    window.clearTimeout(wait.current);
    if (query !== null && roleId) setPeek(old => old?.key ? null : {id:roleId,key:true,query});
  }
  return {
    id: query !== null && peek?.query === query ? (peek.key ? roleId : peek.id) : undefined,
    hover, close, keyboard, key: peek?.key === true,
  };
}

export function MentionPreview({ anchorId, role, reason, number }: {
  anchorId: string; role: Role; reason: string; number?: number;
}) {
  const {theme,compact} = useContext(PortraitContext);
  const pic = scaledPortrait(resolvePortrait(role,theme),32,compact);
  const ref = useRef<HTMLDivElement>(null);
  const shortcut = shortcutFor(role.name);
  useLayoutEffect(()=>{
    const el = ref.current, anchor = document.getElementById(anchorId);
    if (!el || !anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const bounds = anchor.parentElement!.getBoundingClientRect();
      const w = el.offsetWidth, h = el.offsetHeight;
      const toRight = innerWidth - bounds.right >= w + 16;
      const toLeft = bounds.left >= w + 16;
      // Keep the hovered portrait and the cursor unobstructed, also in split view.
      const x = toRight ? bounds.right + 8 : toLeft ? bounds.left - w - 8 : r.left + 58;
      let y = r.top + (r.height - h) / 2;
      if (!toRight && !toLeft) y = r.top > h + 18 ? r.top - h - 6 : r.bottom + 6;
      el.style.left = Math.max(8,Math.min(innerWidth-w-8,x)) + 'px';
      el.style.top = Math.max(8,Math.min(innerHeight-h-8,y)) + 'px';
    }
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(anchor);
    const menu=anchor.parentElement;
    menu?.addEventListener('scroll',place);
    window.addEventListener('resize',place);
    place();
    return () => {
      observer.disconnect();
      menu?.removeEventListener('scroll',place);
      window.removeEventListener('resize',place);
    };
  },[anchorId,role.id]);
  return createPortal(
    <div className="mentionPreview" ref={ref} aria-hidden="true" data-preview-role={role.id}>
      <PortraitImage portrait={pic} size={80} />
      <div>
        <b>{role.name}</b>
        <small>{number && '同名 ' + number + ' · '}{pic.label}</small>
        {shortcut && <kbd>@{shortcut}</kbd>}
      </div>
      <p>{role.description}</p>
      <small>{modelLabel(role)} · {displayRuntime(role.runtime)} · {reason || (role.access==='workspace-write'?'项目可写':'只读')}</small>
    </div>, document.body);
}
