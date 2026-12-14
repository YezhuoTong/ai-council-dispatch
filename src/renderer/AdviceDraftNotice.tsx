import React, { useMemo, useState } from 'react';
import type { AdviceLabel, AdviceOrigin } from './advice-summary';
import type { Material } from './materials';
import { draftConflicts, sameDraftChoice, type DraftConflict, type keepPicked } from './advice-draft';

type Change = NonNullable<ReturnType<typeof keepPicked>>;
type Props = {
  items: Material[];
  labels: ReadonlyMap<string,AdviceLabel>;
  origins: ReadonlyMap<string,AdviceOrigin>;
  disabled: boolean;
  keep: (expected: Material[], conflict: DraftConflict) => Change | undefined;
};

export function AdviceDraftNotice({items, labels, origins, disabled, keep}: Props) {
  const conflicts = useMemo(() => draftConflicts(items,labels,origins), [items,labels,origins]);
  const [hidden,setHidden] = useState<DraftConflict[]>([]);
  const [last,setLast] = useState<{conflict:DraftConflict; change:Change}>();
  const visible = conflicts.filter(c => !hidden.some(h => sameDraftChoice(h,c)));
  const undo = last?.change.after === items ? last : undefined;
  if (!undo && !visible.length) return null;

  function resolve(conflict: DraftConflict) {
    if (disabled) return;
    const change = keep(items,conflict);
    if (change) setLast({conflict,change});
  }
  function dismiss(conflict: DraftConflict) {
    if (!disabled) setHidden(prev => [...prev.filter(h => conflicts.some(c => sameDraftChoice(h,c))), conflict]);
  }
  return <div className="draftAdviceNotices" aria-live="polite">
    {undo && <div data-undo-group={undo.conflict.groupNumber}>
      <span>已移除第 {undo.conflict.groupNumber} 组方案 {undo.conflict.other.slot} 的引用。</span>
      <button type="button" disabled={disabled} onClick={()=>{
        if (!disabled && undo.change.undo()) setLast(undefined);
      }}>撤销</button>
    </div>}
    {visible.map(conflict => {
      const {inboxId,groupNumber,picked,other,keep} = conflict;
      return <div key={inboxId} data-conflict-group={groupNumber} role="group" aria-label={'第 '+groupNumber+' 组派工引用'}>
        <span>第 {groupNumber} 组选了 {picked.slot}，{keep.length
          ? '本次会同时发送 A 和 B 的引用。'
          : '草稿只附了 '+other.slot+'。请核对派工材料。'}</span>
        {keep.length > 0 && <button type="button" disabled={disabled} onClick={()=>resolve(conflict)}>
          只留本组 {picked.slot}
        </button>}
        <button type="button" disabled={disabled} onClick={()=>dismiss(conflict)}>
          {keep.length ? '保留两份' : '保留 '+other.slot}
        </button>
      </div>;
    })}
  </div>;
}
