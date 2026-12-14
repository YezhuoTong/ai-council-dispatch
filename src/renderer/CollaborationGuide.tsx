import React, { useState } from 'react';
import { Avatar, Icon, Modal } from './elements';
import { roleReason, type Role, type Snapshot } from './model';
import './collaboration-guide.css';

type Draft = { parts: (string | { roleId: string })[]; independent: boolean };
type Props = {
  state: Snapshot; role?: Role; hasDraft: boolean; disabled: boolean; selectedIds: string[];
  independent: boolean; onApply: (draft: Draft) => void;
};

const scenes = {
  ask: {
    name: '问意见', hint: '让一位同事给你另一个角度。',
    example: '例如，第一次打开这个页面，哪里最容易让人困惑？',
    instruction: '从另一个角度给出具体意见和理由。请核实后告诉我最值得做的一点，先不改文件。',
  },
  compare: {
    name: '比方案', hint: '两人独立出方案。只写需求和限制，先别给答案。',
    example: '例如，用户想快速找出涨幅最大的样例。怎样改最直观？',
    instruction: '分别独立出一份方案，只根据需求和约束作答。请收齐两份后核对依据，比较取舍并给出建议，先不改文件。',
  },
  critique: {
    name: '看方案', hint: '请把已有方案放进草稿，或引用一段回执。',
    example: '例如，我想把筛选移到侧栏，手机上会有什么问题？',
    instruction: '评估现有方案，指出遗漏、风险和改进办法。请对照原方案核实后汇总，先不改文件。',
  },
  build: {
    name: '动手做', hint: '选一位能改项目文件的同事，说明想看到的效果。',
    example: '例如，点击价格表头切换排序，同步下拉框，并验证筛选仍正常。',
    instruction: '直接完成这项修改。请带上相关项目文件，说明验收条件，收回结果后核实改动、测试和遗留问题。',
  },
  review: {
    name: '审改动', hint: '说明刚改过什么，或附上想检查的文件。',
    example: '例如，检查这次改动会不会让筛选条数和表格内容不一致。',
    instruction: '核查实际改动，按影响列出问题、证据和复现步骤。请复核后汇总，无法验证的地方单独说明，先不改文件。',
  },
};
type Scene = keyof typeof scenes;
const entries = Object.entries(scenes) as [Scene, typeof scenes[Scene]][];

function Guide({ state, role, hasDraft, selectedIds, independent, disabled, onApply, close }: Props & {close: () => void}) {
  const [scene, choose] = useState<Scene>(independent ? 'compare' :
    selectedIds.some(id => state.roles.find(r => r.id === id)?.access === 'workspace-write') ? 'build' : 'ask');
  const [picks, setPicks] = useState<string[]>([]);
  const [request, setRequest] = useState('');
  const mode = scenes[scene], pair = scene === 'compare', writing = scene === 'build';
  const need = pair ? 2 : 1;
  const eligible = state.roles.filter(r => r.id !== role?.id && !roleReason(r, state.runtimes)
    && r.access === (writing ? 'workspace-write' : 'read-only')
    && state.runtimes.find(rt => rt.id === r.runtime)?.capabilities?.[writing ? 'workspaceWrite' : 'readOnly'] === true);
  const ids = [...new Set([...selectedIds, ...picks])];
  const people = ids.flatMap(id => eligible.filter(r => r.id === id));
  const blocked = !role?.canDelegate ? '请先切换到能派工的主职位，例如项目经理。'
    : roleReason(role, state.runtimes) || (people.length !== ids.length || selectedIds.length > need
      ? '草稿中已有的职位与这次分工不匹配。请先回到草稿调整，或换一种协作方式。'
      : eligible.length < need ? (writing ? '暂时没有可以修改项目的协作者。' : '可用的只读同事不足，请在职位里检查配置。') : '');
  function toggle(id: string) {
    if (selectedIds.includes(id)) return;
    if (picks.includes(id)) setPicks(picks.filter(x => x !== id));
    else if (ids.length < need) setPicks([...picks, id]);
    else if (need === 1 && !selectedIds.length) setPicks([id]);
  }
  const parts: Draft['parts'] = [];
  if (!hasDraft && request.trim()) parts.push(request.trim() + '\n\n');
  parts.push('请让');
  people.forEach((r, i) => {
    if (i) parts.push('和');
    parts.push(selectedIds.includes(r.id) ? '「' + r.name + '」' : {roleId: r.id});
  });
  parts.push(mode.instruction);
  const ready = !disabled && !blocked && people.length === need && (hasDraft || !!request.trim());
  return <Modal title="怎么协作" close={close}>
    <div className="modalBody guide">
      <div className="guideScenes" role="group" aria-label="想做什么">
        {entries.map(([key, item]) => <button key={key} aria-pressed={scene === key}
          onClick={() => { if (key !== scene) { choose(key); setPicks([]); } }}>{item.name}</button>)}
      </div>
      <p className="guideHint">{mode.hint}</p>
      {!hasDraft && <textarea aria-label="任务要求" rows={2} placeholder={mode.example}
        value={request} maxLength={12000} onChange={e => setRequest(e.target.value)} />}
      <div className="guideLabel">
        <strong>{writing ? '选一位可修改项目的同事' : pair ? '选两位只读同事' : '选一位只读同事'}</strong>
        <span>{people.length} / {need}</span>
      </div>
      <div className="guidePeople" role="group" aria-label="协作职位">
        {eligible.map(r => <button key={r.id} aria-label={r.name} title={r.description}
          aria-pressed={ids.includes(r.id)} disabled={selectedIds.includes(r.id) ||
            (!ids.includes(r.id) && ids.length >= need && (pair || !!selectedIds.length))}
          onClick={() => toggle(r.id)}>
          <Avatar role={r} size={22} />
          <span>{r.name}{selectedIds.includes(r.id) && <small> · 草稿中</small>}</span>
          {ids.includes(r.id) && <Icon name="check" size={14}/>}
        </button>)}
      </div>
      {blocked ? <p className="guideWarning" role="status">{blocked}</p> :
        <div className="guidePreview" aria-live="polite">
          <small>{hasDraft ? '追加到原草稿' : '交给' + role?.name + '的分工'}</small>
          <div>请让{people.length === need ? people.map(r => r.name).join('和') :
            pair ? '两位同事' : '选中的同事'}{mode.instruction}</div>
        </div>}
      <div className="guideBottom">
        <small>{independent && !pair ? '放入后将切换为单人协作' : '可继续编辑，确认发送后才会派工'}</small>
        <div className="actions">
          <button className="light" onClick={close}>取消</button>
          <button className="primary" disabled={!ready} onClick={() => {
            if (ready) { close(); onApply({ parts, independent: pair }); }
          }}>放入草稿</button>
        </div>
      </div>
    </div>
  </Modal>;
}

export function CollaborationGuide(props: Props) {
  const [open, setOpen] = useState(false);
  if (!props.role?.canDelegate) return null;
  return <>
    <button className="guideLaunch" aria-haspopup="dialog" disabled={props.disabled}
      onClick={() => setOpen(true)}>怎么协作</button>
    {open && <Guide {...props} close={() => setOpen(false)} />}
  </>;
}
