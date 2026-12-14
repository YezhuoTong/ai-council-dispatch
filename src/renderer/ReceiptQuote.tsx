import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Act } from './model';
import { Icon, Markdown } from './elements';
import { useMaterialDraft } from './materials';

// Markdown removes list numbers, emphasis delimiters and link targets. Map the
// selected visible text nodes back to the same receipt, in document order.
// In particular, two different bullets may begin with the very same phrase.
function originalSelection(root: HTMLElement, range: Range, source: string) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let cursor = 0, first = -1, last = -1, node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node.textContent || '';
    if (!text || node.parentElement?.closest('.codeBlock > div')) continue;
    const index = source.indexOf(text, cursor);
    if (index < 0) {
      if (range.intersectsNode(node)) return '';
      continue;
    }
    cursor = index + text.length;
    if (!range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : text.length;
    if (end <= start) continue;
    if (first < 0) first = index + start;
    last = index + end;
  }
  return first >= 0 ? source.slice(first, last).trim() : '';
}

export function ReceiptQuote({ text, act, eventId, taskId, roleName }: {
  text: string; act: Act; eventId: string; taskId: string; roleName: string;
}) {
  const ctx = useMaterialDraft();
  const root = useRef<HTMLDivElement>(null);
  const [raw, setRaw] = useState(false);
  const [pick, setPick] = useState<{ text: string; left: number; top: number } | null>(null);
  useEffect(() => {
    function select() {
      const el = root.current, selection = window.getSelection();
      if (!el || !selection?.rangeCount || selection.isCollapsed) { setPick(null); return; }
      const range = selection.getRangeAt(0);
      if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) { setPick(null); return; }
      const excerpt = originalSelection(el, range, text);
      const box = range.getBoundingClientRect();
      if (!excerpt || box.bottom < 0 || box.top > window.innerHeight) { setPick(null); return; }
      setPick({ text: excerpt, left: Math.max(8, Math.min(window.innerWidth - 135, box.left)),
        top: box.top > 48 ? box.top - 37 : Math.min(window.innerHeight - 38, box.bottom + 5) });
    }
    document.addEventListener('selectionchange', select);
    document.addEventListener('scroll', select, true);
    return () => { document.removeEventListener('selectionchange', select); document.removeEventListener('scroll', select, true); };
  }, [text]);
  function add(value: string) {
    ctx.add({ kind: 'quote', eventId, taskId, roleName, text: value });
    setPick(null);
    window.getSelection()?.removeAllRanges();
    document.querySelector<HTMLElement>('[data-testid=composer]')?.focus({ preventScroll: true });
  }
  return <div id={'quote-' + eventId} className="quoteReceipt">
    <div ref={root} className="quoteText">
      {raw ? <pre className="rawReceipt" tabIndex={0}>{text}</pre> : <Markdown text={text} act={act}/>}
    </div>
    <button className="receiptSourceToggle" aria-pressed={raw} onClick={() => setRaw(!raw)}>
      {raw ? '返回排版视图' : '查看回执原文'}
    </button>
    {pick && createPortal(<button className="quoteSelection" onMouseDown={(e) => e.preventDefault()}
      disabled={pick.text.length > 16000} title={pick.text.length > 16000 ? '请将引用缩短至 16000 字以内' : pick.text}
      style={{ left: pick.left, top: pick.top }} onClick={() => add(pick.text)}>
      <Icon name="quote" size={14}/>引用到派工
    </button>, document.body)}
  </div>;
}
