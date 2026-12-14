import React, { useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Modal, PortraitContext, PortraitImage } from './elements';
import { api, displayRuntime, modelLabel, type Act, type Role, type Snapshot } from './model';
import { PortraitOutfits } from './PortraitOutfits';
import { duplicateNumbers } from './mention-menu';
import {
  defaultPortrait, gallery, getPortrait, hasCloseUp, localKey, menuOwners, portraitField, resolvePortrait,
  athleticPoses, scaledPortrait, themeNames, themes, type AthleticPose, type Portrait, type PortraitTheme,
} from './portraits';

type Shelf = PortraitTheme | 'favorites';
type View = { s: Snapshot; act: Act };
const shelves: Shelf[] = [...themes, 'favorites'];
const detailHint = themes.filter(hasCloseUp).map(theme => themeNames[theme]).join('、') + '始终用特写';
const compactNames: Record<string,string> = {
  'faiz-blaster': 'Faiz 爆裂', 'faiz-axel': 'Faiz 加速', faiz: 'Faiz 基础',
};
function shortName(p: Portrait) {
  return compactNames[p.key] || p.label.split(' · ').at(-1);
}
function onShelf(shelf: Shelf, favoriteIds: string[]) {
  return shelf === 'favorites'
    ? favoriteIds.map(getPortrait).filter((p): p is Portrait => !!p)
    : gallery.filter(p => p.theme === shelf);
}
type Owners = ReturnType<typeof menuOwners>;
function sharedLabel(people: ReturnType<Owners>) {
  if (!people.length) return '';
  return '@ 与' + people[0].name + (people.length > 1 ? '等 ' + people.length + ' 人' : '') + '同款';
}
function Palette({ shelf, selectShelf, selected, pick, favorites, owners, unique, setUnique, mini = false }: {
  shelf: Shelf; selectShelf: (v: Shelf) => void; selected: Portrait; pick: (p: Portrait) => void;
  owners: Owners; favorites: string[]; mini?: boolean;
  unique: boolean; setUnique: (v:boolean) => void;
}) {
  const cases = onShelf(shelf, favorites);
  const tiles = unique ? cases.filter(p => !owners(p).length) : cases;
  return (
    <>
      <div className="portraitTabs" role="group" aria-label="浏览头像">
        {shelves.map(key => (
          <button key={key} type="button" aria-pressed={key === shelf} onClick={() => selectShelf(key)}>
            {key === 'favorites'
              ? <><Icon name="star" size={14} />已收藏{favorites.length > 0 && <small>{favorites.length}</small>}</>
              : themeNames[key]}
          </button>
        ))}
        <button type="button" className="portraitUnique" aria-pressed={unique} onClick={() => setUnique(!unique)}
          title="隐藏其他同事在 @ 菜单里正在使用的头像，保留本人独有的头像">
          <span aria-hidden="true">{unique && <Icon name="check" size={11}/>}</span>避开同款
        </button>
      </div>
      {tiles.length ? (
        <div className="portraitTiles" key={shelf}>
          {tiles.map(p => {
            const fullName = themeNames[p.theme] + ' · ' + p.label;
            const others = owners(p);
            const used = others.length ? '@ 菜单同款 · ' + others.map(r => r.name).join('、') : '';
            return (
              <button type="button" data-pick={p.id} key={p.id} aria-label={fullName} aria-description={used || undefined}
                title={used ? fullName + '\n' + used : fullName}
                aria-pressed={selected.id === p.id} onClick={() => pick(p)}>
                <span className="portraitFace">
                  <PortraitImage portrait={p} size={mini ? 48 : 84} />
                  {!mini && favorites.includes(p.id) && <span className="favoriteMark"><Icon name="star" size={12}/></span>}
                </span>
                {!mini && <span>{shelf === 'favorites' ? themeNames[p.theme] + ' · ' : ''}{shortName(p)}</span>}
              </button>
            );
          })}
        </div>
      ) : cases.length ? (
        <div className="portraitEmpty">
          这些小图在 @ 菜单里都有人用了。
          <button type="button" className="portraitReset" onClick={()=>setUnique(false)}>显示全部</button>
        </div>
      ) : (
        <div className="portraitEmpty">
          <Icon name="star" size={20} />
          {mini ? '可以在「职位 → 头像库」收藏喜欢的头像。' : '在任意一套里选中喜欢的头像，点「收藏」就能在这里找到。'}
        </div>
      )}
    </>
  );
}

export function PortraitPicker({ role, favorites, choose, roster }: {
  role: Role; roster: Role[]; favorites: string[]; choose: (value: string) => void;
}) {
  const { theme,compact } = useContext(PortraitContext);
  const current = resolvePortrait(role, theme);
  const owners = menuOwners(roster,role.id,theme,compact);
  const shared = sharedLabel(owners(current));
  const [unique,setUnique] = useState(false);
  const [shelf, setShelf] = useState<Shelf>(current.theme);
  return (
    <fieldset className="portraitOptions">
      <legend>选择头像 · {current.label}</legend>
      <Palette shelf={shelf} selectShelf={setShelf} selected={current} owners={owners} unique={unique} setUnique={setUnique}
        pick={p => choose(localKey(p, theme))} favorites={favorites} mini />
      <div className="portraitChooserFoot">
        <small title={shared} className={shared ? 'sharedFace' : undefined}>
          {shared || '保存后只更换「' + themeNames[theme] + '」这套里的头像'}
        </small>
        {role[portraitField[theme]] && (
          <button type="button" className="portraitReset" onClick={() => choose('')}>恢复默认</button>
        )}
      </div>
    </fieldset>
  );
}

export function PortraitControls({ s, act }: View) {
  const [open, setOpen] = useState(false);
  const { theme } = useContext(PortraitContext);
  return (
    <>
      <div className="portraitSwitch" role="group" aria-label="同事头像">
        {themes.map(t => (
          <button key={t} type="button" aria-pressed={theme === t}
            title={'切换全员头像 · ' + themeNames[t]}
            onClick={() => {
              if (theme !== t) void act(() => api('settings.save', { settings: { portraitTheme: t } }));
            }}>
            <PortraitImage portrait={defaultPortrait(s.roles.find(r => r.id === 'manager'),t)} size={20} />
            {themeNames[t]}
          </button>
        ))}
      </div>
      <button className="light openPortraits" onClick={() => setOpen(true)} aria-label="头像库"
        title="头像库 · 收藏、预览与混搭" aria-haspopup="dialog">
        <Icon name="gallery" size={16} /><span>头像库</span>
      </button>
      {open && createPortal(<PortraitLibrary s={s} act={act} close={() => setOpen(false)}/>, document.body)}
    </>
  );
}

type Applied = { id: string; before: string; after: string; theme: PortraitTheme };
// In-memory only. A successful team change supersedes the last individual edit.
const lastSingle = new Map<string, Applied>();
function PortraitLibrary({s, act, close}: View & {close: () => void}) {
  const {theme, compact, athleticPose} = useContext(PortraitContext);
  const [outfits, setOutfits] = useState(false);
  const favorites = s.settings.favoritePortraits || [];
  const [targetId, setTargetId] = useState(s.settings.defaultRoleId);
  const target = s.roles.find(r => r.id === targetId) || s.roles[0];
  const current = resolvePortrait(target,theme);
  const [selected, setSelected] = useState(current);
  const [shelf, setShelf] = useState<Shelf>(current.theme);
  const [pending, setPending] = useState(false);
  const profile = s.dataDir || '';
  const [record, setRecord] = useState(() => lastSingle.get(profile));
  function remember(change?: Applied) {
    if (change) lastSingle.set(profile, change);
    else lastSingle.delete(profile);
    setRecord(change);
  }
  const [notice, setNotice] = useState('');
  const starred = favorites.includes(selected.id);
  const small = scaledPortrait(selected,32,compact);
  const large = s.settings.largeMentionFaces === true;
  const field = portraitField[theme];
  const stored = target?.[field] || '';
  const edited = record && s.roles.find(r => r.id === record.id);
  const last = record && edited && theme === record.theme && (edited[field] || '') === record.after ? record : undefined;
  const owners = menuOwners(s.roles,target?.id,theme,compact);
  const shared = sharedLabel(owners(selected));
  const [unique,setUnique] = useState(false);
  const duplicates = duplicateNumbers(s.roles);
  function roleLabel(r: Role) {
    if (!duplicates.has(r.id)) return r.name;
    return r.name + ' · 同名 ' + duplicates.get(r.id) + ' · ' + displayRuntime(r.runtime) + ' · ' + modelLabel(r);
  }

  function browse(next: Shelf) {
    setShelf(next);
    if (next === shelf) return;
    const choices = onShelf(next,favorites).filter(p => !unique || !owners(p).length);
    const match = choices.find(p => p.id === selected.id) ||
      choices.find(p => p.role === selected.role) || choices[0];
    if (match) setSelected(match);
  }
  async function save(settings: Partial<Snapshot['settings']>) {
    if (pending) return;
    setPending(true);
    try { await act(() => api('settings.save', { settings })); }
    finally { setPending(false); }
  }
  async function assign(undo = false) {
    if (pending || !target || (undo ? !last : unique && shared)) return;
    const change = undo && last
      ? {id:last.id, theme:last.theme, value:last.before, expected:last.after}
      : {id:target.id, theme, value:localKey(selected,theme), expected:stored};
    setPending(true);
    try {
      const result = await act(() => api('roles.portrait',change));
      if (!result) return;
      remember(undo ? undefined : {id:target.id,theme,before:result.before,after:result.after});
      setNotice(undo ? '已撤销上次更换' : '已更换 ' + target.name + ' 的头像');
    } finally { setPending(false); }
  }

  return (
    <Modal title="头像库" close={close} wide headerActions={
      <div className="portraitModes" role="group" aria-label="管理头像">
        <button type="button" aria-pressed={!outfits} onClick={() => setOutfits(false)}>挑头像</button>
        <button type="button" aria-pressed={outfits} onClick={() => setOutfits(true)}>我的搭配</button>
      </div>
    }>
      <div className="portraitLibrary" hidden={outfits}>
        <div className="portraitBrowse">
          <Palette shelf={shelf} selectShelf={browse} selected={selected} owners={owners} unique={unique} setUnique={setUnique}
            pick={setSelected} favorites={favorites} />
        </div>
        <div className="portraitInspect">
          <div className="portraitZoom">
            <PortraitImage portrait={selected} size={148} />
            <strong>{selected.label}</strong>
            <button type="button" className="light favoriteButton" disabled={pending}
              aria-pressed={starred} onClick={() => void save({
                favoritePortraits: starred ? favorites.filter(id=>id!==selected.id) : [...favorites,selected.id],
              })}>
              <Icon name="star" size={15}/>{starred ? '取消收藏' : '收藏'}
            </button>
          </div>
          <div className="portraitTrial" aria-label="提及效果">
            <PortraitImage portrait={small} size={large ? 44 : 32} />
            <div>
              <small role="status" title={shared} className={shared ? 'sharedFace' : undefined}>
                {shared || '@ 菜单预览'}
              </small>
              <span title={target && roleLabel(target)}>{target ? roleLabel(target) : '未选择职位'}</span>
            </div>
            {target && selected.id !== current.id &&
              <button type="button" className="portraitReset" title={'查看使用中的头像 · ' + current.label}
                onClick={()=>{ setShelf(current.theme); setSelected(current); }}>看当前</button>}
          </div>
          <div className="assignPortrait">
            <label htmlFor="portraitRole">更换「{themeNames[theme]}」套内的头像</label>
            <div>
              <select id="portraitRole" value={target?.id || ''} aria-label="选择同事"
                onChange={e => setTargetId(e.target.value)}>
                {s.roles.map(r => <option value={r.id} key={r.id}>{roleLabel(r)}</option>)}
              </select>
              <button className="primary" type="button" disabled={pending || !target || current.id === selected.id || (unique && !!shared)}
                title={unique && shared ? '挑一张其他同事没用过的，或关闭「避开同款」' : undefined}
                onClick={() => void assign()}>{current.id === selected.id ? '使用中' : '应用头像'}</button>
            </div>
            <div className="portraitFeedback" role="status">
              <span title={notice}>{notice || (last && '上次更换 · ' + edited?.name)}</span>
              {last && <button type="button" className="portraitReset" disabled={pending} onClick={() => void assign(true)}>撤销</button>}
            </div>
          </div>
        </div>
        <div className="compactRiderToggle">
          <label title={'「方糖」半身照可切换为面部特写，' + detailHint}>
            <input type="checkbox" aria-label="小头像自动用大头照" checked={compact} disabled={pending}
              onChange={e => void save({ compactRiders: e.target.checked })} />
            <span>小头像自动用大头照</span>
            {shelf !== 'athletic' && <small>仅影响「方糖」，{detailHint}</small>}
          </label>
          {shelf === 'athletic' && (
            <div className="menuFaceSize" role="group" aria-label="全员姿态" title="更换所有宽肩大图的姿态，@ 小头像保持不变">
              <span>全员姿态</span>
              {(Object.keys(athleticPoses) as AthleticPose[]).map(pose =>
                <button type="button" key={pose} aria-pressed={athleticPose === pose} disabled={pending}
                  onClick={()=>{ if (pose !== athleticPose) void save({athleticPose:pose}); }}>
                  {athleticPoses[pose]}
                </button>)}
            </div>
          )}
          <div className="menuFaceSize" role="group" aria-label="@ 菜单头像大小">
            <span>@ 头像</span>
            {[false,true].map(big =>
              <button type="button" key={String(big)} title={big?'44 像素':'32 像素'}
                aria-pressed={large === big} disabled={pending}
                onClick={()=>{ if (big !== large) void save({largeMentionFaces:big}); }}>
                {big ? '放大' : '标准'}
              </button>)}
          </div>
        </div>
      </div>
      <div hidden={!outfits}>
        <PortraitOutfits s={s} act={act} changed={() => { remember(); setNotice(''); }}/>
      </div>
    </Modal>
  );
}
