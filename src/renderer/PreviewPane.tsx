import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IB, Icon } from './elements';
import { api } from './model';
import { readSession, writeSession } from './session';
import { PreviewSurface } from './PreviewSurface';
import { PreviewChecks } from './PreviewChecks';
import './preview-pane.css';

type Props = {
  open: boolean;
  conversationId: string;
  request: { url: string } | null;
  close: () => void;
};

export function PreviewPane({ open, conversationId, request, close }: Props) {
  const storageKey = conversationId ? 'dispatch:preview:' + conversationId : '';
  const [address, setAddress] = useState(() => storageKey ? readSession(storageKey) : '');
  const [page, setPage] = useState<{ url: string; name: string }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [width, setWidth] = useState(52);
  const [dragging, setDragging] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [checksOpen, setChecksOpen] = useState(false);
  const checksButton = useRef<HTMLButtonElement>(null);
  const pane = useRef<HTMLElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const restore = useRef(address);
  const lastLink = useRef<Props['request']>(null);
  function returnToPreview() {
    setChecksOpen(false);
    const frame=pane.current?.querySelector('iframe');
    (frame || checksButton.current)?.focus({preventScroll:true});
  }

  const navigate = useCallback(async (value: string) => {
    const attempt = ++revision.current;
    setError('');
    setCaptureError('');
    setAnnotating(false);
    try {
      const url: string = await api('preview.url', { url: value.trim() });
      if (revision.current !== attempt) return;
      setLoading(true);
      setLoadError('');
      setAddress(url);
      setPage({ url, name: 'dispatch-preview-' + crypto.randomUUID() });
    } catch (reason) {
      if (revision.current === attempt)
        setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(reason));
    }
  }, []);

  useEffect(() => () => { ++revision.current; }, []);
  useEffect(() => {
    if (!open) { setAnnotating(false); setChecksOpen(false); return; }
    addressField.current?.focus();
    if (request && request !== lastLink.current) {
      lastLink.current = request;
      restore.current = '';
      void navigate(request.url);
    } else if (restore.current) {
      const saved = restore.current;
      restore.current = '';
      void navigate(saved);
    }
  }, [open, request, navigate]);
  useEffect(() => {
    if (storageKey && page) writeSession(storageKey, page.url);
  }, [storageKey, page]);
  useLayoutEffect(() => {
    if (!page) return;
    return window.dispatch.onPreviewError?.((failure) => {
      if (failure.frame !== page.name) return;
      setLoading(false);
      setLoadError(failure.message);
    });
  }, [page]);

  return (
    <>
    <div className="previewDivider" role="separator" aria-label="调整预览宽度" aria-controls="local-preview"
      hidden={!open} tabIndex={0} aria-orientation="vertical" aria-valuemin={35} aria-valuemax={65}
      aria-valuenow={width} aria-valuetext={width + '%'} title="拖动或按左右键调整预览宽度，双击还原"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const bounds = e.currentTarget.parentElement!.getBoundingClientRect();
        setWidth(Math.min(65, Math.max(35, Math.round((bounds.right - e.clientX) / bounds.width * 100))));
      }}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={() => setWidth(52)}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        if (e.key === 'Home') setWidth(35);
        else if (e.key === 'End') setWidth(65);
        else setWidth(Math.min(65, Math.max(35, width + (e.key === 'ArrowLeft' ? 2 : -2))));
      }}
    />
    <aside ref={pane} className="previewPane" id="local-preview" data-conversation-id={conversationId} aria-label="本地页面预览" hidden={!open}
      data-dragging={dragging || undefined} style={{'--preview-width': width + '%'} as React.CSSProperties}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (annotating) setAnnotating(false);
          else if (checksOpen) returnToPreview();
          else close();
        }
      }}>
      <header className="previewPaneHead">
        <h2><Icon name="globe" size={16} />页面预览</h2>
        <div>
          <button ref={checksButton} className="previewCapture" aria-label="复验书签" title="保存或复验页面的表格结果"
            aria-controls="preview-checks" aria-expanded={checksOpen} disabled={!conversationId}
            onClick={()=>{setChecksOpen(!checksOpen);setAnnotating(false);}}>
            <Icon name="book" size={14}/><span>复验</span></button>
          <button className="previewCapture" aria-pressed={annotating} aria-label="框选反馈"
            title={!conversationId ? '请先打开已有会话' : '框选页面区域，带入当前派工草稿'}
            disabled={!conversationId || !page || loading || !!loadError} onClick={() => {
              setAnnotating(!annotating); setCaptureError('');
            }}><Icon name="crop" size={14}/><span>框选反馈</span></button>
          <IB icon="repeat" label="重新加载页面" disabled={!page} onClick={() => page && void navigate(page.url)} />
          <IB icon="arrow" label="在浏览器打开" disabled={!page} onClick={() => {
            if (page) void api('link.open', { url: page.url }).catch((e) => setError(String(e.message || e)));
          }} />
          <IB icon="close" label="收起页面预览" onClick={close} />
        </div>
      </header>
      <form className="previewAddress" onSubmit={(event) => {
        event.preventDefault();
        void navigate(address);
      }}>
        <input ref={addressField} type="url" aria-label="本地开发服务地址" autoComplete="off" spellCheck={false}
          placeholder="http://localhost:3000" required value={address} onChange={(e) => {
            ++revision.current;
            setAddress(e.target.value);
            setError('');
          }} />
        <button className="light" disabled={!address.trim()}>预览</button>
      </form>
      {error && <p className="previewProblem" role="alert">{error}</p>}
      {captureError && <p className="previewProblem" role="alert">{captureError}</p>}
      {loadError && <p className="previewProblem" role="alert">{loadError}</p>}
      {loading && <p className="previewLoading" role="status">正在加载本地页面…</p>}
      {page ? (
        <PreviewSurface key={page.name} page={page} conversationId={conversationId} annotate={annotating}
          end={() => setAnnotating(false)} error={setCaptureError} loaded={() => setLoading(false)}/>
      ) : (
        <div className="previewEmpty">
          <Icon name="laptop" size={30} />
          <p>输入本地服务地址，在这里查看页面。</p>
        </div>
      )}
      <PreviewChecks key={conversationId} open={checksOpen && open} conversationId={conversationId}
        frameName={page && !loading && !loadError ? page.name : undefined}
        openPage={url => { void navigate(url); }}
        close={returnToPreview}/>
    </aside>
    </>
  );
}
