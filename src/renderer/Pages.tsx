import React, { useState } from 'react';
import {
  Snapshot,
  Resource,
  Template,
  Act,
  api,
  displayRuntime,
  stringify,
} from './model';
import { Icon, Modal, Markdown } from './elements';
import { Quota } from './Quota';
import { rebaseTemplateMentions, type MentionSpan } from '../main/template-mentions.mjs';
import { draftExists, templateDraftKey } from './drafts';
export function Templates({
  s,
  use,
  save,
  act,
}: {
  s: Snapshot;
  use: (t: Template) => void;
  save: () => void;
  act: Act;
}) {
  return (
    <div className="page">
      <h2>任务模板</h2>
      <p className="quiet">保存常用需求，按需在新会话中手动运行。</p>
      <button className="light" onClick={save}>
        <Icon name="plus" size={15} />
        新建模板
      </button>
      <div className="rows">
        {s.templates.map((t) => (
          <div key={t.id} className="row">
            <Icon name="book" />
            <div>
              <b>{t.name}</b>
              {t.independent && <small> · 双人独立建议</small>}
              {draftExists(templateDraftKey(s.dataDir,s.project || '',t.id)) && <small> · 有未发送的副本</small>}
              <p>{t.text}</p>
            </div>
            <button className="light" onClick={() => use(t)}>
              使用
            </button>
            <button className="textbtn" onClick={() => act(() => api('template.remove', { id: t.id }))}>
              移除
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
export function SaveTemplate({
  text,
  mentions,
  mentionSpans = [],
  independent,
  roleId,
  act,
  close,
}: {
  text: string;
  mentions: string[];
  mentionSpans?: MentionSpan[];
  independent?: boolean;
  roleId: string;
  act: Act;
  close: () => void;
}) {
  const [name, setName] = useState(''),
    [body, setBody] = useState(text),
    [spans, setSpans] = useState(mentionSpans);
  const kept = [...new Set(spans.map(s => s.roleId))];
  const incomplete = independent && kept.length !== 2;
  return (
    <Modal title="保存任务模板" close={close}>
      <form
        className="modalBody form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const trimStart = body.length - body.trimStart().length;
            const positions = spans.map(({roleId,start,end})=>({roleId,start:start-trimStart,end:end-trimStart}));
            await api('template.save', { name: name.trim(), text: body.trim(), mentions: kept,
              mentionSpans: positions, roleId, independent: !!independent });
            close();
          });
        }}
      >
        <label>
          名称
          <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          任务正文
          <textarea required rows={6} value={body} onChange={e => {
            const after = e.target.value;
            setSpans(rebaseTemplateMentions(body,after,spans));
            setBody(after);
          }}/>
        </label>
        <small>保留 {kept.length} 位已选同事{independent ? '和独立建议模式' : ''}。附件、截图和回执引用只用于当前任务。</small>
        {(incomplete || kept.length < mentions.length) &&
          <p role="status" className="hint">改写的职位已转为普通文字。需要派工时，回到草稿用 @ 菜单重新选择。</p>}
        <footer>
          <span />
          <button className="primary" type="submit" disabled={!name.trim() || !body.trim() || incomplete}>
            保存模板
          </button>
        </footer>
      </form>
    </Modal>
  );
}
function Diff({ oldText, newText }: { oldText: string; newText: string }) {
  const a = oldText.split('\n'),
    b = newText.split('\n');
  let lo = 0,
    tail = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  while (tail < a.length - lo && tail < b.length - lo && a[a.length - 1 - tail] === b[b.length - 1 - tail])
    tail++;
  if (lo === a.length && lo === b.length) return <p className="hint">正文相同。</p>;
  return (
    <pre className="diff">
      {a.slice(lo, a.length - tail).map((l, i) => (
        <div className="removed" key={'a' + i}>
          − {l}
        </div>
      ))}
      {b.slice(lo, b.length - tail).map((l, i) => (
        <div className="added" key={'b' + i}>
          + {l}
        </div>
      ))}
    </pre>
  );
}
export function Plugins({ s, act }: { s: Snapshot; act: Act }) {
  const [edit, setEdit] = useState<Resource | null>(null);
  return (
    <div className="page">
      <h2>调度连接</h2>
      <div className="row bordered">
        <Icon name="plug" />
        <div>
          <b>内置调度 MCP</b>
          <p>
            {typeof s.bridge === 'object' && s.bridge && 'connected' in s.bridge && s.bridge.connected
              ? '已连接 · stdio 与本机回环服务'
              : '会话中按需连接'}
          </p>
        </div>
      </div>
      <h2>Skills 与规则</h2>
      <div className="actions">
        {(['skill', 'rule'] as const).map((kind) => (
          <button className="light" key={kind} onClick={() => act(() => api('resource.import', { kind }))}>
            <Icon name="plus" size={15} />
            {kind === 'skill' ? '导入 Skill 目录' : '导入规则文件'}
          </button>
        ))}
      </div>
      <div className="rows">
        {s.resources.map((x) => (
          <button className="result" key={x.id} onClick={() => setEdit({ ...x })}>
            <b>
              {x.name} <small>{x.enabled ? '已启用' : '已停用'}</small>
            </b>
            <span>{x.source}</span>
          </button>
        ))}
      </div>
      {edit && <ResourceEditor key={edit.id} r={edit} s={s} act={act} close={() => setEdit(null)} />}
    </div>
  );
}
function ResourceEditor({ r, s, act, close }: { r: Resource; s: Snapshot; act: Act; close: () => void }) {
  const [d, setD] = useState({ ...r }),
    [diff, setDiff] = useState(false);
  const roleIds = d.roleIds || [];
  return (
    <Modal wide title={r.name} close={close}>
      <div className="modalBody form">
        <p className="hint">来源 {r.source}</p>
        <label>
          加载范围
          <select value={d.project || ''} onChange={(e) => setD({ ...d, project: e.target.value })}>
            <option value="">所有授权项目</option>
            {[...new Set([s.project, d.project].filter(Boolean))].map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>分配职位（留空表示所有职位）</legend>
          <div className="checks">
            {s.roles.map((role) => (
              <label key={role.id}>
                <input
                  type="checkbox"
                  checked={roleIds.includes(role.id)}
                  onChange={(e) =>
                    setD({
                      ...d,
                      roleIds: e.target.checked
                        ? [...roleIds, role.id]
                        : roleIds.filter((x) => x !== role.id),
                    })
                  }
                />
                {role.name}
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          {r.kind === 'skill' ? 'SKILL.md' : '规则正文'}
          <textarea rows={9} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} />
        </label>
        <div className="checks">
          <label>
            <input
              type="checkbox"
              checked={d.enabled}
              onChange={(e) => setD({ ...d, enabled: e.target.checked })}
            />
            启用
          </label>
          <label>
            <input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} />
            查看正文差异
          </label>
        </div>
        {diff && <Diff oldText={d.body !== r.body ? r.body : (r.previousBody ?? r.body)} newText={d.body} />}
        <p className="hint">
          编辑工作台导入的副本；正文作为上下文使用。脚本与其他依赖的加载状态以本次运行记录为准。
        </p>
        <footer>
          {r.previousBody != null && (
            <button
              className="light"
              onClick={() =>
                act(async () => {
                  await api('resource.revert', { id: r.id });
                  close();
                })
              }
            >
              回退上一版
            </button>
          )}
          <span />
          <button
            className="primary"
            onClick={() =>
              act(async () => {
                await api('resource.save', { resource: d });
                close();
              })
            }
          >
            保存
          </button>
        </footer>
      </div>
    </Modal>
  );
}
export function SettingsPage({ s, act, pick }: { s: Snapshot; act: Act; pick: () => void }) {
  const [form, setForm] = useState({ ...s.settings, paths: { ...s.settings.paths } }),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(''),
    [nextDir, setNextDir] = useState('');
  const num = [
    ['maxConcurrent', '同时执行'],
    ['maxDepth', '委派层级'],
    ['maxChildren', '子任务总数'],
    ['maxReviews', '审查轮数'],
  ] as const;
  return (
    <div className="page settings form">
      <h2>本机运行时</h2>
      {s.runtimes.map((rt) => (
        <div className="runtimeBox" key={rt.id}>
          <div className="runtimeHead">
            <b>{displayRuntime(rt.id)}</b>
            <small>{rt.available ? '可用' : '待连接'}</small>
          </div>
          <p className="hint">
            {rt.version || '版本暂不提供'} · {rt.reason || stringify(rt.auth) || '登录状态暂不提供'}
            {rt.available && rt.models?.some(m=>m.default) && ' · 默认模型 ' + rt.models.find(m=>m.default)?.id}
          </p>
          <label>
            可执行文件
            <input
              list={'paths-' + rt.id}
              placeholder={rt.path || '自动查找，或填写官方可执行文件路径'}
              value={form.paths?.[rt.id] || ''}
              onChange={(e) => setForm({ ...form, paths: { ...form.paths, [rt.id]: e.target.value } })}
            />
          </label>
          <datalist id={'paths-' + rt.id}>
            {(rt.alternatives || []).map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>
          <Quota runtime={rt} />
          <details>
            <summary>诊断与能力</summary>
            <pre>
              {stringify({ path: rt.path, auth: rt.auth, capabilities: rt.capabilities, models: rt.models })}
            </pre>
          </details>
        </div>
      ))}
      <button
        className="light"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await act(async () => {
              await api('settings.save', { settings: form, detect: true });
              setSaved('检测已结束');
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        <Icon name="repeat" size={15} />
        {busy ? '正在检测…' : '保存路径并检测'}
      </button>
      <h2>调度</h2>
      <label>
        默认主职位
        <select
          value={form.defaultRoleId}
          onChange={(e) => setForm({ ...form, defaultRoleId: e.target.value })}
        >
          {s.roles
            .filter((r) => r.enabled)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
        </select>
      </label>
      <div className="limits">
        {num.map(([k, label]) => (
          <label key={k}>
            {label}
            <input
              type="number"
              min={1}
              value={form[k]}
              onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      <div className="actions">
        <button
          className="primary"
          onClick={() =>
            act(async () => {
              await api('settings.save', { settings: form });
              setSaved('设置已保存');
            })
          }
        >
          保存设置
        </button>
        <small role="status">{saved}</small>
      </div>
      <h2>项目与数据</h2>
      <p className="path">当前项目　{s.project || '尚未选择'}</p>
      <p className="path">
        数据目录　{s.dataDir || s.settings.dataDir || '%LOCALAPPDATA%\\AI-Council-Dispatch'}
      </p>
      <div className="actions">
        <button className="light" onClick={pick}>
          选择授权项目
        </button>
        <button
          className="light"
          onClick={() =>
            act(async () => {
              const chosen = await api('data.pick');
              if (chosen) setNextDir(chosen);
            })
          }
        >
          更改数据目录
        </button>
        <button className="light" onClick={() => act(() => api('data.export'))}>
          导出记录
        </button>
      </div>
      {nextDir && (
        <p className="path" role="status">
          重启后使用 {nextDir}
        </p>
      )}
      <p className="hint">关闭工作台会停止受管理的任务，并保存过程。</p>
      <h2>关于 Dispatch</h2>
      <p className="quiet">
        AI Council Studio 的本地 Agent 调度工作台。会话、职位与委派交互参考数字生命卡兹克公开展示的
        Cast，开源版头像由本项目的几何图标脚本生成。
      </p>
      <button
        className="inlineLink"
        onClick={() =>
          act(() => api('link.open', { url: 'https://x.com/Khazix0918/status/2127583175929123025' }))
        }
      >
        查看参考来源
      </button>
    </div>
  );
}
