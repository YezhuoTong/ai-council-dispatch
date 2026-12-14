import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './model';
import { useMaterialDraft } from './materials';

type Point = { x: number; y: number };
type Rectangle = Point & { width: number; height: number };
const frameTick = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function rectangle(a: Point, b: Point): Rectangle {
  return { x: Math.floor(Math.min(a.x, b.x)), y: Math.floor(Math.min(a.y, b.y)),
    width: Math.floor(Math.abs(a.x - b.x)), height: Math.floor(Math.abs(a.y - b.y)) };
}
type Props = {
  conversationId: string; page: { name: string; url: string }; annotate: boolean;
  end: () => void; loaded: () => void; error: (message: string) => void;
};
export function PreviewSurface({ conversationId, page, annotate, end, loaded, error }: Props) {
  const { add } = useMaterialDraft();
  const overlay = useRef<HTMLDivElement>(null);
  const start = useRef<Point | null>(null);
  const alive = useRef(true);
  const captureRevision = useRef(0);
  const [selected, setSelected] = useState<Rectangle | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useLayoutEffect(() => {
    start.current = null;
    setSelected(null);
    if (annotate) { captureRevision.current++; overlay.current?.focus({ preventScroll: true }); }
  }, [annotate]);

  function point(e: React.PointerEvent<HTMLDivElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: clamp(e.clientX - b.left, 0, b.width), y: clamp(e.clientY - b.top, 0, b.height) };
  }
  async function capture(rect: Rectangle) {
    if (rect.width < 8 || rect.height < 8) { error('请拖出至少 8 × 8 像素的区域。'); return; }
    const revision = ++captureRevision.current;
    end();
    try {
      // Wait until Chromium has painted the underlying page without the selection.
      await frameTick(); await frameTick();
      if (!alive.current || captureRevision.current !== revision) return;
      const saved = await api('preview.capture', { conversationId, frameName: page.name, rect });
      if (!alive.current || captureRevision.current !== revision) return;
      add({ kind: 'capture', captureId: saved.id, url: saved.url, width: saved.width,
        height: saved.height, note: '' }, saved);
      await frameTick();
      document.getElementById('capture-note-' + saved.id)?.focus({ preventScroll: true });
    } catch (reason) {
      if (alive.current) error((reason instanceof Error ? reason.message : String(reason))
        .replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  }
  return <div className="previewSurface">
    <iframe name={page.name} title="本地开发页面" src={page.url}
      sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" onLoad={loaded}/>
    {annotate && <div ref={overlay} className="captureOverlay" tabIndex={0} role="group" aria-label="框选页面区域"
      aria-description="拖动选取区域。也可用方向键移动选区，按住 Shift 加方向键调整大小，回车确认，Esc 取消。"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        const p = point(e); start.current = p;
        e.currentTarget.setPointerCapture(e.pointerId);
        setSelected(rectangle(p, p));
      }}
      onPointerMove={(e) => {
        if (e.isPrimary && start.current) setSelected(rectangle(start.current, point(e)));
      }}
      onPointerCancel={() => { start.current = null; setSelected(null); }}
      onPointerUp={(e) => {
        if (!e.isPrimary || !start.current) return;
        const rect = rectangle(start.current, point(e));
        start.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        void capture(rect);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); return; }
        if (e.key === 'Enter' && selected) { e.preventDefault(); void capture(selected); return; }
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const w = e.currentTarget.clientWidth, h = e.currentTarget.clientHeight;
        const r = selected || { x: Math.floor(w/4), y: Math.floor(h/4), width: Math.floor(w/2), height: Math.floor(h/3) };
        const dx = e.key === 'ArrowLeft' ? -8 : e.key === 'ArrowRight' ? 8 : 0;
        const dy = e.key === 'ArrowUp' ? -8 : e.key === 'ArrowDown' ? 8 : 0;
        setSelected(e.shiftKey ? {...r, width: clamp(r.width + dx, 8, w-r.x), height: clamp(r.height + dy, 8, h-r.y)}
          : {...r, x: clamp(r.x + dx, 0, w-r.width), y: clamp(r.y + dy, 0, h-r.height)});
      }}>
      {!selected && <span className="captureHelp">拖动框选 · Esc 取消</span>}
      {selected && <span className="captureOutline" style={{ left: selected.x, top: selected.y,
        width: selected.width, height: selected.height }}/>}
    </div>}
  </div>;
}
