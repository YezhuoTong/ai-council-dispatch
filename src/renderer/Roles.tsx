import React, { useRef, useState } from 'react';
import { Snapshot, Role, api, displayRuntime, modelLabel, roleReason, stringify, Act } from './model';
import { Avatar, IB, Icon, Modal, PortraitContext } from './elements';
import { Quota } from './Quota';
import { resolvePortrait, portraitField } from './portraits';
import { PortraitPicker } from './PortraitLibrary';
import { duplicateNumbers } from './mention-menu';
type RoleBinding = Pick<Role,'runtime'|'model'|'effort'>;
export function Roles({ s, edit }: { s: Snapshot; edit: (r: Role) => void }) {
  const duplicates=duplicateNumbers(s.roles);
  return (
    <div className="roleScroller">
      <div className="roleGrid" data-testid="roles-grid">
        {s.roles.map((r) => {
          const rt = s.runtimes.find((x) => x.id === r.runtime);
          const readOnly = r.access === 'read-only' && rt?.available && rt.capabilities?.readOnly === true;
          return (
            <button
              className={'roleCard' + (!r.enabled ? ' off' : '')}
              data-testid="role-card"
              key={r.id}
              style={{ '--tone': r.color || '#526b74' } as React.CSSProperties}
              onClick={() => edit(r)}
            >
              <span className="strap" />
              <span className="badgeSlot" />
              <Avatar role={r} size={116} />
              <b className="roleTitle" title={r.name}>{r.name}{duplicates.has(r.id) && ' · 同名 '+duplicates.get(r.id)}</b>
              <small className="access">
                {!r.enabled
                  ? '已停用'
                  : readOnly
                    ? '只读'
                    : roleReason(r, s.runtimes)
                      ? (rt?.available ? '权限不匹配' : '待连接')
                      : r.access === 'workspace-write' ? '项目执行' : '申请只读'}
                {r.enabled && r.canDelegate && ' · 可派工'}
              </small>
              <span className="roleDesc">{r.description}</span>
              <span className="cardFoot" title={displayRuntime(r.runtime) + ' · ' + modelLabel(r)}>
                <span />
                {displayRuntime(r.runtime)}
                <i /> {modelLabel(r)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
export function blankRole(s: Snapshot): Role {
  return {
    id: crypto.randomUUID(),
    name: '',
    description: '',
    runtime: s.runtimes.find((r) => r.available)?.id || 'codex',
    model: '',
    effort: '',
    access: 'read-only',
    canDelegate: false,
    enabled: true,
    color: '#597f8b',
    skills: [],
  };
}
export function RoleEditor({
  s,
  role,
  act,
  close,
  duplicate,
}: {
  s: Snapshot;
  role: Role;
  act: Act;
  close: () => void;
  duplicate: (r: Role) => void;
}) {
  // Keep the user's edits over the latest snapshot. Runtime detection may
  // update an automatic model while this dialog remains open.
  const [edits, setEdits] = useState<Partial<Role>>({});
  const pos = s.roles.findIndex((x) => x.id === role.id);
  const r = { ...(s.roles[pos] ?? role), ...edits };
  const [choosing, setChoosing] = useState(false);
  const portraitButton = useRef<HTMLButtonElement>(null);
  const { theme } = React.useContext(PortraitContext);
  const field = portraitField[theme];
  const portrait = resolvePortrait(r, theme);
  const rt = s.runtimes.find((x) => x.id === r.runtime);
  const change = (x: Partial<Role>) => setEdits((prev) => ({ ...prev, ...x }));
  function changeBinding(binding: RoleBinding) {
    change({ ...binding, automatic: false });
  }
  function choosePortrait(key: string) {
    change({ [field]: key });
    setChoosing(false);
    portraitButton.current?.focus();
  }
  const efforts = rt?.models?.find((x) => x.id === r.model)?.efforts || [];
  function move(dir: number) {
    const ids = s.roles.map((x) => x.id);
    [ids[pos + dir], ids[pos]] = [ids[pos], ids[pos + dir]];
    void act(() => api('roles.reorder', { ids }));
  }
  return (
    <Modal title={pos < 0 ? '新建职位' : '编辑职位'} close={close}>
      <form
        className="modalBody form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await api('roles.save', { role: { ...r, name: r.name.trim(), bindingEdited: edits.runtime !== undefined } });
            close();
          });
        }}
      >
        <div className="roleIdent">
          <button type="button" className="portraitButton" ref={portraitButton}
            aria-label="更换头像" aria-expanded={choosing} title={'更换头像 · ' + portrait.label}
            onClick={() => setChoosing(!choosing)}>
            <Avatar role={r} size={52} />
            <Icon name="down" size={16} />
          </button>
          <label>
            职位名称
            <input
              autoFocus
              required
              maxLength={48}
              value={r.name}
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <label className="colorPick">
            主题色
            <input
              type="color"
              value={r.color || '#527675'}
              onChange={(e) => change({ color: e.target.value })}
            />
          </label>
        </div>
        {choosing && <PortraitPicker roster={s.roles} role={r} favorites={s.settings.favoritePortraits || []} choose={choosePortrait} />}
        <label>
          职责与指令
          <textarea
            rows={3}
            value={r.description}
            onChange={(e) => change({ description: e.target.value })}
          />
        </label>
        <div className="cols">
          <label>
            运行时
            <select
              value={r.runtime}
              onChange={(e) => changeBinding({ runtime: e.target.value, model: '', effort: '' })}
            >
              {s.runtimes.map((x) => (
                <option key={x.id} value={x.id}>
                  {displayRuntime(x.id)}
                </option>
              ))}
              {!s.runtimes.some((x) => x.id === r.runtime) && (
                <option value={r.runtime}>{displayRuntime(r.runtime)}</option>
              )}
            </select>
          </label>
          <label>
            模型
            <select value={r.model || ''} onChange={(e) => changeBinding({ runtime: r.runtime, model: e.target.value, effort: '' })}>
              <option value="">运行时默认</option>
              {r.model && !rt?.models?.some((m) => m.id === r.model) && (
                <option value={r.model}>{r.model}（已保存）</option>
              )}
              {rt?.models?.map((m) => (
                <option key={m.id} value={m.id}>
                  {modelLabel({ runtime:r.runtime, model:m.id })}{m.default ? '（默认）' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="hint">
          {rt?.version || '版本待检测'} · {rt?.reason || stringify(rt?.auth) || '登录状态暂不提供'}
          {r.automatic && r.runtime === 'codex' && ' · 当前自动跟随 Codex 默认模型。选择具体型号或档位后将固定型号。'}
        </p>
        <Quota runtime={rt} />
        <div className="cols">
          <label>
            文件权限
            <select value={r.access} onChange={(e) => change({ access: e.target.value as Role['access'] })}>
              <option value="read-only">要求只读</option>
              <option value="workspace-write">项目可写</option>
            </select>
          </label>
          <label>
            推理档位
            <select value={r.effort || ''} onChange={(e) => changeBinding({ runtime: r.runtime, model: r.model, effort: e.target.value })}>
              <option value="">运行时默认</option>
              {r.effort && !efforts.includes(r.effort) && <option>{r.effort}</option>}
              {efforts.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        {r.runtime === 'antigravity' && r.access === 'workspace-write' && (
          <label className="checkRow">
            <input
              type="checkbox"
              checked={!!r.confirmEdits}
              onChange={(e) => change({ confirmEdits: e.target.checked })}
            />
            每次确认文件编辑（仅授权项目内该次修改）
          </label>
        )}
        <div className="checks">
          <label>
            <input
              type="checkbox"
              checked={r.enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            启用职位
          </label>
          <label>
            <input
              type="checkbox"
              checked={r.canDelegate}
              onChange={(e) => change({ canDelegate: e.target.checked })}
            />
            允许委派
          </label>
        </div>
        {s.resources.filter((x) => x.kind === 'skill').length > 0 && (
          <fieldset>
            <legend>分配技能</legend>
            {s.resources
              .filter((x) => x.kind === 'skill')
              .map((x) => (
                <label className="checkRow" key={x.id}>
                  <input
                    type="checkbox"
                    checked={r.skills?.includes(x.id) || false}
                    onChange={(e) =>
                      change({
                        skills: e.target.checked
                          ? [...(r.skills || []), x.id]
                          : (r.skills || []).filter((y) => y !== x.id),
                      })
                    }
                  />
                  {x.name}
                </label>
              ))}
          </fieldset>
        )}
        <footer>
          {pos >= 0 && (
            <>
              <button
                type="button"
                className="light"
                onClick={() => duplicate({ ...r, id: crypto.randomUUID(), name: r.name + ' 副本' })}
              >
                <Icon name="copy" size={14} />
                复制
              </button>
              <button type="button" className="light" disabled={pos === 0} onClick={() => move(-1)}>
                上移
              </button>
              <button
                type="button"
                className="light"
                disabled={pos === s.roles.length - 1}
                onClick={() => move(1)}
              >
                下移
              </button>
            </>
          )}
          <span />
          <button type="submit" className="primary" disabled={!r.name.trim()}>
            保存职位
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function Binding({
  s,
  role,
  act,
  choose,
  close,
}: {
  s: Snapshot;
  role: Role;
  act: Act;
  choose: (id: string) => void;
  close: () => void;
}) {
  const [id, setId] = useState(role.id);
  const [manual, setManual] = useState<RoleBinding | null>(null);
  const selected = s.roles.find((r) => r.id === id)!;
  const duplicates=duplicateNumbers(s.roles);
  const { runtime: rid, model, effort } = manual ?? selected;
  const rt = s.runtimes.find((r) => r.id === rid);
  const efforts = rt?.models?.find((m) => m.id === model)?.efforts || [];
  return (
    <Modal title="本次主职位与运行配置" close={close}>
      <div className="modalBody form">
        <label>
          主职位
          <select
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              setManual(null);
            }}
          >
            {s.roles
              .filter((r) => r.enabled || r.id === id)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}{duplicates.has(r.id) && ' · 同名 '+duplicates.get(r.id)+' · '+modelLabel(r)}
                </option>
              ))}
          </select>
        </label>
        <div className="picker">
          <div>
            {s.runtimes.map((r) => (
              <button
                key={r.id}
                className={r.id === rid ? 'current' : ''}
                title={r.reason}
                onClick={() => setManual({runtime:r.id,model:'',effort:''})}
              >
                <Icon name="terminal" size={15} />
                {displayRuntime(r.id)}
              </button>
            ))}
          </div>
          <div>
            <button
              className={!model ? 'current' : ''}
              onClick={() => setManual({runtime:rid,model:'',effort:''})}
            >
              运行时默认
            </button>
            {rt?.models?.map((m) => (
              <button
                key={m.id}
                className={m.id === model ? 'current' : ''}
                onClick={() => setManual({runtime:rid,model:m.id,effort:''})}
              >
                {modelLabel({ runtime:rid, model:m.id })}
              </button>
            ))}
          </div>
        </div>
        <p className="hint">
          {rt?.version || '版本待检测'} · {rt?.reason || stringify(rt?.auth) || '登录状态暂不提供'}
        </p>
        <Quota runtime={rt} />
        <label>
          推理档位
          <select value={effort || ''} onChange={(e) => setManual({runtime:rid,model,effort:e.target.value})}>
            <option value="">运行时默认</option>
            {efforts.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <p className="hint">应用后保存该职位的运行配置。切换模型或运行时后，新会话会接收历史摘录。</p>
        <footer>
          <span />
          <button
            className="primary"
            onClick={() =>
              act(async () => {
                if (manual && (selected.automatic || rid !== selected.runtime ||
                    model !== selected.model || effort !== selected.effort))
                  await api('roles.save', { role: { ...selected, ...manual, automatic: false, bindingEdited: true } });
                choose(id);
                close();
              })
            }
          >
            应用配置
          </button>
        </footer>
      </div>
    </Modal>
  );
}
