import React, { useRef, useState } from 'react';
import { api } from './model';
import { isMaterial, useMaterialDraft } from './materials';

export function CitePreviewCheck({conversationId,bookmarkId,runId}: {conversationId:string;bookmarkId:string;runId:string}) {
  const draft=useMaterialDraft();
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const pending=useRef(false);
  const added=draft.items.some(item=>item.kind==='check' && item.runId===runId);
  async function add() {
    if(added || pending.current)return;
    pending.current=true;
    setBusy(true);setError('');
    try {
      const citation=await api('preview.checks.cite',{conversationId,bookmarkId,runId});
      if(!isMaterial(citation) || citation.kind!=='check')throw Error('无法取得这次复验的材料');
      draft.add(citation);
    } catch (reason) {
      setError((reason instanceof Error?reason.message:String(reason)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''));
    } finally {pending.current=false;setBusy(false);}
  }
  return <><button type="button" className="light checkCite" aria-disabled={added||busy}
    onClick={()=>void add()}>{added?'已加入草稿':'带入派工'}</button>
    {error && <span role="alert">{error}</span>}</>;
}
