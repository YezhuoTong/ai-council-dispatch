import React, { useContext, useState } from 'react';
import { type Act, api, type Snapshot } from './model';
import { Icon, PortraitContext, PortraitImage } from './elements';
import { hasCloseUp, portraitField, resolvePortrait, scaledPortrait, themeNames } from './portraits';
import { previewOutfit } from './portrait-outfits';
import './portrait-outfits.css';

type Props = {s: Snapshot; act: Act; changed: () => void};
// The main process issues one short-lived undo token per profile. Keep it
// across dialog closes, but never persist it across a renderer restart.
const sessionUndo = new Map<string,string>();

export function PortraitOutfits({ s, act, changed }: Props) {
  const { theme, compact } = useContext(PortraitContext);
  const [name, setName] = useState('');
  const [focus, setFocus] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const profile = s.dataDir || '';
  const [undo, setUndoToken] = useState(() => sessionUndo.get(profile) || '');
  function setUndo(token: string) {
    if (token) sessionUndo.set(profile,token);
    else sessionUndo.delete(profile);
    setUndoToken(token);
  }
  const outfits = s.portraitOutfits || [];
  const saved = outfits.find(o => o.id === focus);
  const full = outfits.length >= 12;
  const normalize = (v: string) => v.normalize('NFKC').trim().toLowerCase();
  const duplicate = outfits.some(o => normalize(o.name) === normalize(name));
  const custom = s.roles.filter(r => r[portraitField[theme]]).length;
  const view = previewOutfit(s,saved);

  function choose(id: string) {
    setFocus(id);
    setConfirm('');
  }
  async function capture() {
    if (busy || full || !name.trim() || duplicate) return;
    setBusy(true);
    try {
      const result = await act(() => api('portraits.capture',{name:name.trim()}));
      if (!result) return;
      choose(result.id);
      setName('');
      setNotice('已保存当前搭配');
    } finally { setBusy(false); }
  }
  async function remove() {
    if (busy || !saved) return;
    if (confirm !== saved.id) { setConfirm(saved.id); return; }
    setBusy(true);
    try {
      if (await act(() => api('portraits.remove',{id:saved.id}))) {
        setNotice('已移除这份搭配，当前头像保持不变');
        choose('');
      }
    } finally { setBusy(false); }
  }
  async function apply(restore = false) {
    if (busy || (restore ? !undo : !view.hasChanges)) return;
    setBusy(true);
    try {
      const op = restore ? 'portraits.undo' : 'portraits.apply';
      const result = await act(async () => {
        try {
          return await api(op, restore ? {undo} : saved ? { id: saved.id } : { reset: true });
        } catch (error) {
          // A temporary write lock leaves the token valid. The main process
          // explicitly signals expiry only if the underlying pictures changed.
          if (restore && String(error).includes('撤销已过期')) setUndo('');
          throw error;
        }
      });
      if (!result) return;
      changed();
      setConfirm('');
      setUndo(result.undo || '');
      setNotice(restore ? '已撤销，原搭配已恢复' : saved ? '已应用所选搭配' : '已恢复本套默认头像');
    } finally { setBusy(false); }
  }

  return (
    <div className="portraitOutfits">
      <form className="saveOutfit" onSubmit={e=>{ e.preventDefault(); void capture(); }}>
        <div>
          <strong>当前 · {themeNames[theme]}</strong>
          <small>{s.roles.length} 位同事{custom > 0 && '，已自选 ' + custom + ' 位'}</small>
        </div>
        <div className="outfitLineup" aria-label="当前搭配">
          {s.roles.slice(0,12).map(r => (
            <span key={r.id} title={r.name}>
              <PortraitImage portrait={scaledPortrait(resolvePortrait(r,theme),26,compact)} size={26} />
            </span>
          ))}
        </div>
        <div className="outfitName">
          <input value={name} onChange={e=>setName(e.target.value)} aria-label="搭配名称" maxLength={48}
            placeholder={full ? '最多保存 12 套' : '给当前搭配取个名字'} disabled={full} />
          <button type="submit" className="primary" disabled={busy || full || duplicate || !name.trim()}>保存搭配</button>
          {duplicate && <small role="alert">已有同名搭配，请换个名字</small>}
        </div>
      </form>
      <div className="outfitBody">
        <div className="outfitList" role="group" aria-label="选择搭配">
          <button type="button" aria-pressed={!saved} onClick={() => choose('')}>
            <b>本套默认头像</b><small>{themeNames[theme]} · 原始分配</small>
          </button>
          {outfits.map(o => (
            <button type="button" key={o.id} aria-pressed={saved?.id===o.id}
              onClick={() => choose(o.id)} data-outfit={o.id} title={o.name}>
              <b>{o.name}</b><small>{themeNames[o.theme]} · {Object.keys(o.picks).length} 位同事</small>
            </button>
          ))}
          {!outfits.length && <p>保存喜欢的组合后，可以在这里随时切换。</p>}
        </div>
        <div className="outfitPreview">
          <div className="outfitHeading">
            <strong title={saved?.name}>{saved?.name || '本套默认头像'}</strong>
            <small>{themeNames[view.theme]} · {hasCloseUp(view.theme) ? '小图用特写' : view.compact ? '方糖小图用特写' : '方糖小图保持原样'}</small>
          </div>
          <div className="outfitPreviewGrid">
            {view.roster.map(({role,after,small,included,changed:diff})=>(
              <div key={role.id} data-person={role.id} data-changed={diff} title={role.name + ' · ' + after.label}>
                <span>
                  <PortraitImage portrait={after} size={57}/>
                  {(small.closeUp || small.id !== after.id) && <PortraitImage portrait={small} size={22} />}
                </span>
                <span>{role.name}</span>
                {!included && <small>沿用本套</small>}
              </div>
            ))}
          </div>
          <div className="outfitActions">
            {saved && <button className="subtle removeOutfit" onClick={()=>void remove()} disabled={busy}>
              {confirm === saved.id ? '确认移除' : '移除搭配'}
            </button>}
            {saved && confirm === saved.id && <button className="light" onClick={()=>setConfirm('')}>取消</button>}
            <small>{view.hasChanges ? (view.changes ? view.changes + ' 位头像有变化' : '仅更新设置') : '当前搭配'}</small>
            <button className="primary" disabled={busy || !view.hasChanges}
              onClick={()=>void apply()}>{saved ? '应用搭配' : '恢复本套默认'}</button>
          </div>
        </div>
      </div>
      <div className="outfitStatus" role="status">
        {notice ? <><Icon name="check" size={16}/>{notice}</> : '预览不会更换头像。搭配只记录头像和小图显示偏好。'}
        {undo && <button className="light" onClick={()=>void apply(true)} disabled={busy}>撤销更换</button>}
      </div>
    </div>
  );
}
