import type { Material } from './materials';
import type { Task, EventRow } from './model';

type Counts = {kind: Material['kind']; id:string; occurrences:number; sha256:string};
type Audit = {v:1;items:Counts[];blockCount:number;imageCount:number};
const integer = (n: unknown) => typeof n==='number' && Number.isSafeInteger(n) && n>=0;
const key = (item:Material) => item.kind==='quote'?item.eventId:item.kind==='capture'?item.captureId:item.runId;

async function fingerprint(m:Material) {
  if (m.kind==='capture') return (m as Material & {sha256?:string}).sha256;
  const bytes = new TextEncoder().encode(m.kind==='check'?m.summary:m.text);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function evidenceFor(task:Task, events:EventRow[]) {
  // A continuation can finish without being sent the quotes again. Do not
  // attribute another attempt's delivery to this attempt or sum across turns.
  return events.filter(e=>e.type==='turn_completed' && e.taskId===task.id &&
    e.conversationId===task.conversationId && !!e.attemptId && e.runtime===task.runtime &&
    e.payload.materialAudit != null);
}

export async function inspectInput(materials:Material[], runtime:string, raw:unknown) {
  const audit = raw as Audit | undefined;
  if (audit?.v!==1 || !Array.isArray(audit.items) || !materials.length ||
      audit.items.length!==materials.length || !integer(audit.blockCount) || !integer(audit.imageCount)) return null;
  const hashes = await Promise.all(materials.map(fingerprint));
  const rows = [];
  for (const [i,m] of materials.entries()) {
    const row=audit.items[i], sha=hashes[i];
    if (row?.kind!==m.kind || row.id!==key(m) || !integer(row.occurrences) ||
        !sha || !/^[0-9a-f]{64}$/.test(sha) || row.sha256!==sha) return null;
    const count=row.occurrences;
    if (row.kind==='capture') {
      const expected=runtime==='codex'?1:0;
      rows.push({count, expected, description:count?'原图 '+count+' 次':expected?'未附原图':'仅附地址与留言'});
    } else {
      const expected=hashes.filter((v,j)=>materials[j].kind!=='capture' && v===sha).length;
      rows.push({count, expected, description:'原文出现 '+count+' 次'+(expected>1?' · 同文材料 '+expected+' 份':'')});
    }
  }
  const images=runtime==='codex'?materials.filter(m=>m.kind==='capture').length:0;
  return {rows,blockCount:audit.blockCount,imageCount:audit.imageCount,
    matched:audit.blockCount===1 && audit.imageCount===images && rows.every(r=>r.count===r.expected)};
}
