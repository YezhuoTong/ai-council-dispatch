import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { packagedRuntimeTwin } from './windows-appdata.mjs';
import { validateTemplateMentions } from './template-mentions.mjs';

const presets = [
  ['manager','项目经理','拆分需求，安排交接，核验并汇总交付。','codex','read-only','#748477'],
  ['editor','主编','明确选题和读者，审阅结构与内容。','codex','read-only','#8073af'],
  ['frontend','前端设计师','制作页面、交互和动效，检查实际使用体验。','codex','workspace-write','#cf6987'],
  ['backend','后端大师','实现接口和数据逻辑，定位并验证故障。','codex','workspace-write','#5881b7'],
  ['reviewer','审查官','复核实际产物，给出可复现的阻断项与建议。','codex','read-only','#419075'],
  ['ideator','点子王','提出不同结构，说明各自的取舍和适用条件。','antigravity','read-only','#bb9136'],
  ['writer','文案高手','为目标读者撰写清楚、具体的文案。','antigravity','workspace-write','#9a6da8'],
  ['researcher','调研员','查找资料并整理带出处的结论。','codex','workspace-write','#4297a0'],
  ['factchecker','核查员','复核事实、数字与日期，记录证据。','codex','read-only','#78818c'],
];
const runtimeIds = ['codex','antigravity','claude'];
const portraitFields = {
  animals:'portrait',riders:'riderPortrait',helmets:'helmetPortrait',crew:'crewPortrait',
  hero:'heroPortrait',high:'highPortrait',athletic:'athleticPortrait',
};
const defaults = () => ({
  paths:{}, defaultRoleId:'manager', portraitTheme:'animals', compactRiders:true, largeMentionFaces:false, favoritePortraits:[],
  maxConcurrent:2, maxDepth:4, maxChildren:12, maxReviews:2,
});
function isTheme(value) {
  return typeof value==='string' && Object.hasOwn(portraitFields,value);
}
// Local overrides use short keys. Cross-theme picks and favorites name their source.
function portraitKey(value,localTheme) {
  const error=localTheme==='riders'?'骑士头像标识无效':'头像标识无效';
  if(typeof value!=='string') throw Error(error);
  const colon=value.indexOf(':');
  const theme=colon<0 ? localTheme : value.slice(0,colon);
  const key=value.slice(colon+1);
  if(!isTheme(theme) || !/^[a-z][a-z0-9-]{0,31}$/.test(key)) throw Error(error);
  return theme===localTheme ? key : value;
}
function str(value, max, label, empty = false) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) throw Error(label + '无效');
  return value;
}
function ids(value, items) {
  if (!Array.isArray(value) || value.length > 200 || value.some(id => !items.some(x=>x.id === id))) throw Error('存在未知引用');
  return [...new Set(value)];
}
export class Catalog {
  #portraitUndo;
  constructor(dir) {
    this.dir = dir;
    this.db = new DatabaseSync(path.join(dir,'catalog.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS items (kind TEXT, id TEXT, body TEXT NOT NULL, PRIMARY KEY(kind,id)); CREATE TABLE IF NOT EXISTS revisions (seq INTEGER PRIMARY KEY, kind TEXT, id TEXT, prior TEXT, saved_at TEXT DEFAULT CURRENT_TIMESTAMP);');
    if (!this.get('config','settings')) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.set('config','settings',defaults());
        presets.forEach(([id,name,description,runtime,access,color],order)=>this.set('role',id,{
          id,name,description,runtime,access,color,order,canDelegate:id==='manager',enabled:true,skills:[],model:'',effort:'',automatic:true,
        }));
        this.db.exec('COMMIT');
      } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
  }
  get(kind,id) { const row=this.db.prepare('SELECT body FROM items WHERE kind=? AND id=?').get(kind,id); return row && JSON.parse(row.body); }
  list(kind) { return this.db.prepare('SELECT body FROM items WHERE kind=? ORDER BY rowid').all(kind).map(row=>JSON.parse(row.body)); }
  set(kind,id,obj) {
    const body=JSON.stringify(obj);
    this.db.prepare('INSERT INTO revisions(kind,id,prior) SELECT kind,id,body FROM items WHERE kind=? AND id=? AND body<>?').run(kind,id,body);
    this.db.prepare('INSERT INTO items VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET body=excluded.body').run(kind,id,body);
    return obj;
  }
  assigned(resource,roleId) {
    return resource.roleIds.length ? resource.roleIds.includes(roleId) : !resource.unassigned;
  }
  roles() {
    const skills=this.list('resource').filter(r=>r.kind==='skill');
    return this.list('role').sort((a,b)=>a.order-b.order)
      .map(role=>({...role,skills:skills.filter(s=>this.assigned(s,role.id)).map(s=>s.id)}));
  }
  #storedSettings() {return {...defaults(),...this.get('config','settings')};}
  settings() {return {athleticPose:'wide',...this.#storedSettings(),dataDir:this.dir};}
  setSettings(s) {
    const prior=this.#storedSettings();
    const next={...prior,paths:{...prior.paths}};
    if (s.paths) for (const id of runtimeIds) {
      if (!(id in s.paths)) continue;
      const exe=str(s.paths[id],4096,'CLI 路径',true).trim();
      if (!exe) { delete next.paths[id]; continue; }
      if (!path.isAbsolute(exe) || !/\.exe$/i.test(exe)) throw Error('CLI 需要存在的官方 .exe 的绝对路径');
      let actual=exe;
      if (process.platform==='win32' && !statSync(exe,{throwIfNoEntry:false}))
        actual=packagedRuntimeTwin(id,exe,process.env.LOCALAPPDATA);
      if (!actual || !statSync(actual,{throwIfNoEntry:false})?.isFile()) throw Error('CLI 需要存在的官方 .exe 的绝对路径');
      next.paths[id]=realpathSync.native(actual);
    }
    for (const [k,min,max] of [['maxConcurrent',1,8],['maxDepth',1,12],['maxChildren',1,100],['maxReviews',1,12]]) {
      if (s[k]===undefined) continue;
      if(!Number.isInteger(s[k]) || s[k]<min || s[k]>max) throw Error(k+' 有效范围 '+min+'–'+max);
      next[k]=s[k];
    }
    if(s.defaultRoleId) { if(!this.get('role',s.defaultRoleId)?.enabled) throw Error('默认职位已停用或不存在'); next.defaultRoleId=s.defaultRoleId; }
    if(s.portraitTheme!==undefined) {
      if(!isTheme(s.portraitTheme)) throw Error('头像主题无效');
      next.portraitTheme=s.portraitTheme;
    }
    if(s.compactRiders!==undefined) {
      if(typeof s.compactRiders!=='boolean') throw Error('骑士小头像设置无效');
      next.compactRiders=s.compactRiders;
    }
    if(s.largeMentionFaces!==undefined) {
      if(typeof s.largeMentionFaces!=='boolean') throw Error('@ 头像大小设置无效');
      next.largeMentionFaces=s.largeMentionFaces;
    }
    if(s.athleticPose!==undefined) {
      if(!['turn','front','wide'].includes(s.athleticPose)) throw Error('宽肩头像姿态无效');
      // Saving an unrelated full settings form must not backfill the implicit default.
      if(s.athleticPose!=='wide' || prior.athleticPose!==undefined) next.athleticPose=s.athleticPose;
    }
    if(s.favoritePortraits!==undefined) {
      if(!Array.isArray(s.favoritePortraits)) throw Error('头像收藏列表无效');
      const favorites=new Set();
      for(const value of s.favoritePortraits) {
        favorites.add(portraitKey(value));
        if(favorites.size>64) throw Error('最多收藏 64 个头像');
      }
      next.favoritePortraits=[...favorites];
    }
    delete next.dataDir;
    return this.set('config','settings',next);
  }
  saveRole(r) {
    const id=r.id || randomUUID();
    str(id,100,'职位标识');
    const prior=this.get('role',id);
    if (!runtimeIds.includes(r.runtime) || !['read-only','workspace-write'].includes(r.access)) throw Error('运行时或权限无效');
    // Detection can finish between rendering an edit form and receiving its save.
    // Untouched model controls must never write the form's stale model back.
    const binding=prior && r.bindingEdited===false ? prior : r;
    if(binding.runtime!==r.runtime) throw Error('职位运行时已更改，请重新打开职位后再保存。');
    const skills=this.list('resource').filter(x=>x.kind==='skill');
    const selected=ids(r.skills??[],skills);
    const role={
      id,name:str(r.name,48,'职位名').trim(),description:str(r.description,16000,'职责',true),runtime:r.runtime,
      access:r.access,model:str(binding.model??'',256,'模型',true),effort:str(binding.effort??'',100,'档位',true),
      canDelegate:!!r.canDelegate,confirmEdits:r.runtime==='antigravity'&&r.access==='workspace-write'&&r.confirmEdits===true,
      enabled:r.enabled!==false,order:prior?.order??this.roles().length,
      color:/^#[0-9a-f]{6}$/i.test(r.color)?r.color:'#687f75',skills:selected,automatic:false,
    };
    // Older clients omit bindingEdited. Infer intent from the binding itself.
    if(prior?.automatic && r.bindingEdited!==true && binding.automatic!==false &&
       role.runtime===prior.runtime && role.model===(prior.model??'') && role.effort===(prior.effort??''))
      role.automatic=true;
    for(const [theme,field] of Object.entries(portraitFields)) {
      // Omitted fields preserve older clients' choices. Only an empty string resets a theme.
      if(r[field]===undefined) {
        if(prior?.[field]) role[field]=prior[field];
      } else if(r[field]!=='') role[field]=portraitKey(r[field],theme);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.set('role',id,role);
      for(const skill of skills){
        if(selected.includes(skill.id)===this.assigned(skill,id))continue;
        const roleIds=this.list('role').filter(candidate=>candidate.id===id?selected.includes(skill.id):this.assigned(skill,candidate.id)).map(x=>x.id);
        this.set('resource',skill.id,{...skill,roleIds,unassigned:!roleIds.length});
      }
      this.db.exec('COMMIT');return role;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  // Keep the theme, overrides and their revisions under one write lock, including for undo.
  #portraitWrite(action) {
    let begun=false;
    try {
      this.db.exec('BEGIN IMMEDIATE');
      begun=true;
      const result=action();
      this.db.exec('COMMIT');
      return result;
    } catch(error) {
      if(begun) this.db.exec('ROLLBACK');
      if(error.errcode===5 || error.errcode===6) throw Error('正在保存其他更改，请稍后重试。');
      throw error;
    }
  }
  setRolePortrait(request) {
    const {id,theme,value,expected}=request??{};
    str(id,100,'职位标识');
    if(!isTheme(theme)) throw Error('头像主题无效');
    if(typeof expected!=='string') throw Error('缺少当前头像信息，请刷新后重试。');
    const field=portraitFields[theme];
    const after=value===''?'':portraitKey(value,theme);
    return this.#portraitWrite(()=>{
      if(this.settings().portraitTheme!==theme) throw Error('头像主题已切换，请在当前主题中重新选择。');
      const role=this.get('role',id);
      if(!role) throw Error('找不到这个职位，请刷新职位列表。');
      const before=role[field]??'';
      if(before!==expected) throw Error('这个职位的头像已更改，请刷新后再试。');
      if(before!==after) this.set('role',id,{...role,[field]:after||undefined});
      return {before,after};
    });
  }
  capturePortraitOutfit(request) {
    const name=str(typeof request?.name==='string'?request.name.trim():'',48,'搭配名称');
    if(/[\x00-\x1f\x7f]/.test(name)) throw Error('请使用单行搭配名称。');
    const normalized=value=>value.normalize('NFKC').trim().toLowerCase();
    return this.#portraitWrite(()=>{
      const saved=this.list('portrait-outfit');
      if(saved.some(item=>normalized(item.name)===normalized(name))) throw Error('已保存同名搭配，请换一个名称。');
      if(saved.length>=12) throw Error('最多保存 12 份搭配，请先删除一份。');
      const {portraitTheme:theme,compactRiders}=this.settings();
      if(!isTheme(theme) || typeof compactRiders!=='boolean') throw Error('当前头像设置无效。');
      // Define own data properties even for legacy IDs like "__proto__".
      const picks=Object.fromEntries(this.list('role').map(role=>{
        const value=role[portraitFields[theme]]??'';
        if(value!=='') portraitKey(value,theme);
        return [role.id,value];
      }));
      const id=randomUUID();
      return this.set('portrait-outfit',id,{id,name,theme,compactRiders,picks,createdAt:new Date().toISOString()});
    });
  }
  removePortraitOutfit(request) {
    const id=str(request?.id,100,'搭配标识');
    return this.#portraitWrite(()=>{
      if(!this.db.prepare("DELETE FROM items WHERE kind='portrait-outfit' AND id=?").run(id).changes)
        throw Error('找不到这份搭配，请刷新后重试。');
      return true;
    });
  }
  applyPortraitOutfit(request) {
    const reset=Object.hasOwn(request??{},'reset');
    const id=Object.hasOwn(request??{},'id')?request.id:undefined;
    if(reset && (request.reset!==true || Object.hasOwn(request,'id'))) throw Error('请选择要应用的搭配，或单独重置头像。');
    if(!reset) str(id,100,'搭配标识');
    const state=this.#portraitWrite(()=>{
      const raw=this.get('config','settings');
      const current={...defaults(),...raw};
      const saved=reset ? null : this.get('portrait-outfit',id);
      if(!reset && !saved) throw Error('找不到这份搭配，请刷新后重试。');
      const theme=reset ? current.portraitTheme : saved.theme;
      const compactRiders=reset ? current.compactRiders : saved.compactRiders;
      if(!isTheme(theme) || typeof compactRiders!=='boolean' ||
         (!reset && (!saved.picks || typeof saved.picks!=='object' || Array.isArray(saved.picks))))
        throw Error('头像搭配数据无效，未做更改。');
      const field=portraitFields[theme],changes=[],restore={};
      for(const role of this.list('role')) {
        if(!reset && !Object.hasOwn(saved.picks,role.id)) continue;
        const after=reset?'':saved.picks[role.id];
        if(after!=='') portraitKey(after,theme);
        if((role[field]??'')===after) continue;
        changes.push({id:role.id,before:role[field],after});
        this.set('role',role.id,{...role,[field]:after||undefined});
      }
      // Record only changed settings. An absent legacy key stays absent when undone.
      const updated={...raw};
      for(const [key,value] of Object.entries({portraitTheme:theme,compactRiders})) {
        if(current[key]===value) continue;
        restore[key]=raw[key];
        updated[key]=value;
      }
      if(Object.keys(restore).length) this.set('config','settings',updated);
      return {undo:randomUUID(),theme,compactRiders,changes,restore};
    });
    this.#portraitUndo=state;
    return {undo:state.undo,count:state.changes.length,theme:state.theme};
  }
  undoPortraitOutfit(request) {
    const state=this.#portraitUndo;
    if(!state || state.undo!==request?.undo) throw Error('撤销已过期，只能撤销本次启动后最近一次应用或重置。');
    const stale=()=>{
      this.#portraitUndo=undefined;
      throw Error('头像或主题已有新的更改，撤销已过期。');
    };
    const result=this.#portraitWrite(()=>{
      const current=this.settings();
      if(current.portraitTheme!==state.theme || current.compactRiders!==state.compactRiders) stale();
      const field=portraitFields[state.theme];
      for(const {id,before,after} of state.changes) {
        const role=this.get('role',id);
        if(!role || (role[field]??'')!==after) stale();
        this.set('role',id,{...role,[field]:before});
      }
      if(Object.keys(state.restore).length)
        this.set('config','settings',{...this.get('config','settings'),...state.restore});
      return {count:state.changes.length,theme:this.settings().portraitTheme};
    });
    this.#portraitUndo=undefined;
    return result;
  }
  reorder(order) {
    const roles=this.roles();
    if(ids(order,roles).length!==roles.length || order.length!==roles.length) throw Error('职位顺序不完整');
    this.db.exec('BEGIN IMMEDIATE');
    try { order.forEach((id,i)=>this.set('role',id,{...this.get('role',id),order:i})); this.db.exec('COMMIT'); }
    catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  bind(runtimes) {
    for (const r of this.roles().filter(role=>role.automatic && role.enabled)) {
      const rt=runtimes.find(info=>info.id===r.runtime);
      if(!rt?.available) continue;
      const defaults=rt.models?.filter(x=>x.isDefault===true || x.default===true) ?? [];
      // Only a unique, explicit Codex default may replace a previously auto-bound model.
      // A reordered or incomplete listing must not silently switch existing roles.
      const model=defaults.length===1 ? defaults[0] : !r.model && !defaults.length ? rt.models?.[0] : null;
      if(model?.id && model.id!==r.model && (!r.model || r.runtime==='codex'))
        this.set('role',r.id,{...r,model:model.id});
    }
  }
  importResource(kind,source,body,project) {
    str(body,200_000,'文档');
    const id=randomUUID();
    return this.set('resource',id,{id,kind,source,body,project,enabled:true,roleIds:[],
      name:kind==='skill'?path.basename(path.dirname(source)):path.basename(source),previousBody:null,mode:'context'});
  }
  saveResource(r) {
    const prior=this.get('resource',r.id);
    if(!prior) throw Error('找不到文档');
    const project=r.project||'';
    if(project && !this.get('project',project)) throw Error('请选择已授权项目');
    return this.set('resource',r.id,{...prior,name:str(r.name,256,'名称'),body:str(r.body,200_000,'文档',true),
      previousBody:r.body!==prior.body?prior.body:prior.previousBody,roleIds:ids(r.roleIds??[],this.roles()),
      enabled:!!r.enabled,unassigned:false,project});
  }
  revert(id) {
    const r=this.get('resource',id);
    if(typeof r?.previousBody!=='string') throw Error('没有上一个版本');
    return this.saveResource({...r,body:r.previousBody});
  }
  applicable(role,project) {
    return this.list('resource').filter(r=>r.enabled && (!r.project || r.project===project) && this.assigned(r,role.id));
  }
  nativeCandidates(role,project){
    return this.applicable(role,project).filter(r=>r.kind==='skill' && role.runtime==='codex')
      .map(({id,source,name,body})=>({id,source,name,body}));
  }
  context(role,project) {
    return this.applicable(role,project)
      .map(r=>'【'+r.kind+' · 普通文本上下文 · '+r.name+'】\n来源 '+r.source+'\n'+r.body).join('\n\n');
  }
  saveTemplate(t) {
    const id=randomUUID();
    const roleId=t.roleId || this.settings().defaultRoleId;
    const owner=this.get('role',roleId);
    if(!owner) throw Error('模板主职位无效');
    const roles=this.roles(), mentions=ids(t.mentions??[],roles), independent=t.independent===true;
    const people=roles.filter(r=>mentions.includes(r.id));
    const text=str(t.text,64000,'模板内容');
    const spans=t.mentionSpans===undefined ? {} : {
      mentionSpans:validateTemplateMentions({text,mentions,mentionSpans:t.mentionSpans},roles),
    };
    if(independent && (!owner.canDelegate || people.length!==2 ||
        people.some(r=>r.id===roleId || r.access!=='read-only' || !text.includes('@'+r.name)) ||
        new Set(people.map(r=>r.name)).size!==2))
      throw Error('双人独立建议模板需要在正文中保留两位不同的只读协作者。');
    return this.set('template',id,{id,name:str(t.name,120,'模板名称'),text,mentions,roleId,independent,...spans});
  }
  removeTemplate(id) {this.db.prepare("DELETE FROM items WHERE kind='template' AND id=?").run(id);}
  project() {return this.get('config','project')||'';}
  authorize(project) {this.set('project',project,{path:project}); this.set('config','project',project);}
  close() {this.db.close();}
}
