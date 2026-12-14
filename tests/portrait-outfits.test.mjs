import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { Catalog } from '../src/main/catalog.mjs';
import { portraitField } from '../src/renderer/portraits.ts';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-portrait-outfits-'));
  let c=new Catalog(dir);
  t.after(()=>{ c.close(); rmSync(dir,{recursive:true,force:true}); });
  return {c,reopen(){ c.close(); c=new Catalog(dir); return c; }};
}
function patchRole(c,id,patch) {
  return c.set('role',id,{...c.get('role',id),...patch});
}
function dump(c) {
  return ['items','revisions'].map(table=>c.db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());
}

test('保存全部同事的当前套原始头像，不写入设置或复制职位资料，重启可读',t=>{
  const {c,reopen}=fixture(t);
  c.setSettings({portraitTheme:'riders',compactRiders:false,favoritePortraits:['crew:editor']});
  patchRole(c,'manager',{riderPortrait:'helmets:faiz',portrait:'lion',model:'secret-model'});
  patchRole(c,'editor',{riderPortrait:'psyga',enabled:false,description:'secret-description'});
  const config=c.get('config','settings'),roles=c.list('role');
  const item=c.capturePortraitOutfit({name:'  我的搭配  ',picks:{manager:'ignored'},theme:'crew'});
  assert.ok(item.id && Number.isFinite(Date.parse(item.createdAt)));
  assert.deepEqual(item,{id:item.id,name:'我的搭配',theme:'riders',compactRiders:false,
    picks:Object.fromEntries(roles.map(r=>[r.id,r.riderPortrait??''])),createdAt:item.createdAt});
  assert.equal(item.picks.editor,'psyga');
  assert.equal(item.picks.manager,'helmets:faiz');
  assert.equal(item.picks.ideator,'');
  const next=reopen();
  assert.deepEqual(next.list('portrait-outfit'),[item]);
  assert.deepEqual(next.get('config','settings'),config);
  assert.deepEqual(next.list('role'),roles);
});

test('同名、无效名称和第 13 份均拒绝，删除只影响对应搭配',t=>{
  const {c}=fixture(t);
  for(const name of [undefined,null,3,{},[],true,'','  ','a'.repeat(49),'a\nb','x\0y'])
    assert.throws(()=>c.capturePortraitOutfit({name}),/名称/);
  const first=c.capturePortraitOutfit({name:'Faiz'});
  for(const name of ['Faiz',' FAIZ ','ＦＡＩＺ'])
    assert.throws(()=>c.capturePortraitOutfit({name}),/同名/);
  for(let i=1;i<12;i++) c.capturePortraitOutfit({name:'保存 '+i});
  const outfits=c.list('portrait-outfit');
  assert.equal(outfits.length,12);
  assert.deepEqual(outfits[0],first);
  assert.throws(()=>c.capturePortraitOutfit({name:'额外'}),/12/);
  c.set('template',first.id,{id:first.id,name:'同 ID 模板'});
  const roles=c.list('role'),settings=c.settings();
  assert.equal(c.removePortraitOutfit({id:first.id}),true);
  assert.throws(()=>c.removePortraitOutfit({id:first.id}),/找不到/);
  assert.throws(()=>c.removePortraitOutfit({id:'manager'}),/找不到/);
  assert.deepEqual(c.list('portrait-outfit'),outfits.slice(1));
  assert.deepEqual(c.list('role'),roles);
  assert.deepEqual(c.settings(),settings);
  assert.equal(c.get('template',first.id).name,'同 ID 模板');
  assert.notEqual(c.capturePortraitOutfit({name:first.name}).id,first.id);
});

test('按职位标识恢复，跳过已删除或新增的职位，保留权限、顺序、其他主题以及无关设置',t=>{
  const {c,reopen}=fixture(t);
  c.setSettings({portraitTheme:'helmets',compactRiders:false});
  patchRole(c,'manager',{helmetPortrait:'faiz'});
  patchRole(c,'writer',{helmetPortrait:'riders:psyga'});
  const {id}=c.capturePortraitOutfit({name:'头盔'});
  c.db.prepare("DELETE FROM items WHERE kind='role' AND id=?").run('writer');
  c.set('role','extra',{...c.get('role','editor'),id:'extra',name:'新成员',helmetPortrait:'orga'});
  c.reorder(c.roles().map(r=>r.id).reverse());
  patchRole(c,'manager',{name:'已改名',helmetPortrait:'orga',portrait:'fox',crewPortrait:'editor',
    automatic:true,model:'new',enabled:false,legacyField:{a:1}});
  patchRole(c,'editor',{helmetPortrait:'kaixa',automatic:false,model:'pinned'});
  c.set('resource','skill',{id:'skill',kind:'skill',roleIds:['editor']});
  c.setSettings({portraitTheme:'animals',compactRiders:true,favoritePortraits:['crew:manager'],maxDepth:6});
  const settings=c.settings(),roles=c.list('role'),resources=c.list('resource');
  const result=c.applyPortraitOutfit({id});
  assert.ok(typeof result.undo==='string' && result.undo);
  assert.deepEqual(result,{theme:'helmets',count:2,undo:result.undo});
  const expected=roles.map(role=>{
    if(role.id==='manager') return {...role,helmetPortrait:'faiz'};
    if(role.id==='editor') {const {helmetPortrait,...rest}=role; return rest;}
    return role;
  });
  const next=reopen();
  assert.deepEqual(next.list('role'),expected);
  assert.deepEqual(next.settings(),{...settings,portraitTheme:'helmets',compactRiders:false});
  assert.deepEqual(next.list('resource'),resources);
  assert.throws(()=>next.undoPortraitOutfit({undo:result.undo}),/过期/);
  assert.deepEqual(next.list('role'),expected);
});

test('重置只清除当前主题的定制，支持七套，撤销一次后失效',t=>{
  const {c}=fixture(t);
  patchRole(c,'manager',{portrait:'owl',riderPortrait:'faiz',helmetPortrait:'crew:editor',crewPortrait:'manager',
    heroPortrait:'kaixa',highPortrait:'hero:faiz',athleticPortrait:'high:faiz'});
  patchRole(c,'editor',{enabled:false,portrait:'bear',riderPortrait:'kaixa',helmetPortrait:'psyga',crewPortrait:'editor',
    heroPortrait:'riders:faiz',highPortrait:'orga',athleticPortrait:'faiz-axel'});
  for(const [theme,field] of Object.entries(portraitField)){
    c.setSettings({portraitTheme:theme,compactRiders:false});
    const roles=c.list('role'),config=c.get('config','settings');
    const {undo,count}=c.applyPortraitOutfit({reset:true});
    assert.equal(count,2);
    assert.deepEqual(c.list('role'),roles.map(role=>{const {[field]:omit,...rest}=role;return rest;}));
    assert.deepEqual(c.get('config','settings'),config);
    assert.deepEqual(c.undoPortraitOutfit({undo}),{count:2,theme});
    assert.deepEqual(c.list('role'),roles);
    assert.deepEqual(c.get('config','settings'),config);
    assert.throws(()=>c.undoPortraitOutfit({undo}),/过期/);
  }
});

test('撤销恢复原先缺少字段的旧配置，不覆盖其他设置、其他套头像、最新模型或新增角色',t=>{
  const {c}=fixture(t);
  c.setSettings({portraitTheme:'crew',compactRiders:false});
  patchRole(c,'editor',{crewPortrait:'manager'});
  const {id}=c.capturePortraitOutfit({name:'同事'});
  const legacy={paths:{},defaultRoleId:'manager',legacyKey:true};
  c.set('config','settings',legacy);
  patchRole(c,'editor',{crewPortrait:undefined});
  const {undo}=c.applyPortraitOutfit({id});
  assert.deepEqual(c.get('config','settings'),{...legacy,portraitTheme:'crew',compactRiders:false});
  const editor=patchRole(c,'editor',{model:'updated',riderPortrait:'orga',access:'workspace-write'});
  const extra=c.set('role','extra',{...editor,id:'extra',crewPortrait:'editor'});
  c.set('config','settings',{...c.get('config','settings'),maxConcurrent:4});
  c.removePortraitOutfit({id});
  assert.deepEqual(c.undoPortraitOutfit({undo}),{count:1,theme:'animals'});
  assert.deepEqual(c.get('config','settings'),{...legacy,maxConcurrent:4});
  const {crewPortrait,...rest}=editor;
  assert.deepEqual(c.get('role','editor'),rest);
  assert.deepEqual(c.get('role','extra'),extra);
  assert.deepEqual(c.list('portrait-outfit'),[]);
});

test('只接受最近一次撤销，误传令牌不使有效撤销失效，无变化操作不会创建修订',t=>{
  const {c}=fixture(t);
  patchRole(c,'manager',{portrait:'lion'});
  const {id}=c.capturePortraitOutfit({name:'动物'});
  const initial=dump(c);
  const empty=c.applyPortraitOutfit({id});
  assert.equal(empty.count,0);
  assert.deepEqual(dump(c),initial);
  const reset=c.applyPortraitOutfit({reset:true});
  assert.notEqual(reset.undo,empty.undo);
  for(const undo of [undefined,null,{},'incorrect',empty.undo])
    assert.throws(()=>c.undoPortraitOutfit({undo}),/过期/);
  const applied=c.applyPortraitOutfit({id});
  assert.throws(()=>c.undoPortraitOutfit(reset),/过期/);
  assert.deepEqual(c.undoPortraitOutfit(applied),{count:1,theme:'animals'});
  assert.equal(c.get('role','manager').portrait,undefined);
  assert.throws(()=>c.undoPortraitOutfit(reset),/过期/);
});

test('另一个窗口修改目标头像、主题、小头像开关或移除职位后，撤销整体失效且无部分写入',t=>{
  const {c}=fixture(t);
  const other=new Catalog(c.dir);
  try {
    for(const edit of [
      ()=>other.setRolePortrait({theme:'riders',id:'editor',expected:'kaixa',value:'orga'}),
      ()=>other.setSettings({portraitTheme:'animals'}),
      ()=>other.setSettings({compactRiders:true}),
      ()=>other.db.exec("DELETE FROM items WHERE kind='role' AND id='editor'"),
    ]){
      c.setSettings({portraitTheme:'riders',compactRiders:false});
      patchRole(c,'manager',{riderPortrait:'faiz'});
      patchRole(c,'editor',{riderPortrait:'kaixa'});
      const {id}=c.capturePortraitOutfit({name:'搭配'+c.list('portrait-outfit').length});
      c.applyPortraitOutfit({reset:true});
      c.setSettings({portraitTheme:'crew',compactRiders:true});
      const op=c.applyPortraitOutfit({id});
      edit();
      const expected=dump(c);
      assert.throws(()=>c.undoPortraitOutfit(op),/过期/);
      assert.deepEqual(dump(c),expected);
      assert.throws(()=>c.undoPortraitOutfit(op),/过期/);
    }
  } finally { other.close(); }
});

test('写锁、存储失败或损坏的搭配均不会引发部分应用、丢失先前撤销或遗留修订',t=>{
  const {c}=fixture(t);
  patchRole(c,'manager',{portrait:'owl'});
  patchRole(c,'editor',{portrait:'fox'});
  const item=c.capturePortraitOutfit({name:'正常'});
  c.setSettings({portraitTheme:'crew'});
  const prior=c.applyPortraitOutfit({id:item.id});
  assert.equal(prior.count,0);
  assert.equal(c.settings().portraitTheme,'animals');
  const other=new Catalog(c.dir);
  try {
    other.db.exec('BEGIN IMMEDIATE');
    assert.throws(()=>c.applyPortraitOutfit({reset:true}),/稍后重试/);
    assert.throws(()=>c.undoPortraitOutfit(prior),/稍后重试/);
    assert.throws(()=>c.capturePortraitOutfit({name:'不能写入'}),/稍后重试/);
    assert.throws(()=>c.removePortraitOutfit(item),/稍后重试/);
  } finally { other.close(); }
  c.db.exec(`CREATE TEMP TRIGGER simulate_error BEFORE UPDATE ON items
    WHEN NEW.kind='role' AND NEW.id='editor' BEGIN SELECT RAISE(ABORT,'write failed'); END`);
  const baseline=dump(c);
  assert.throws(()=>c.applyPortraitOutfit({reset:true}),/write failed/);
  assert.deepEqual(dump(c),baseline);
  c.db.exec('DROP TRIGGER simulate_error');
  for(const malformed of [{theme:'constructor'},{compactRiders:1},{picks:null},{picks:[]},
    {picks:{manager:'lion',editor:'wrong:faiz'}},{picks:{manager:'lion',editor:'../bad'}}]){
    c.set('portrait-outfit','bad',{...item,...malformed,id:'bad'});
    const snapshot=dump(c);
    assert.throws(()=>c.applyPortraitOutfit({id:'bad'}),/头像/);
    assert.deepEqual(dump(c),snapshot);
  }
  assert.deepEqual(c.undoPortraitOutfit(prior),{count:0,theme:'crew'});
});

test('特殊角色标识按自有属性匹配，不匹配原型成员，不接受混合请求或隐式重置',t=>{
  const {c}=fixture(t);
  const base=c.get('role','manager');
  for(const id of ['__proto__','constructor','toString'])
    c.set('role',id,{...base,id,portrait:'owl'});
  const item=c.capturePortraitOutfit({name:'__proto__'});
  for(const id of ['__proto__','constructor','toString']){
    assert.ok(Object.hasOwn(item.picks,id));
    assert.equal(item.picks[id],'owl');
  }
  assert.equal(Object.getPrototypeOf(item.picks),Object.prototype);
  c.applyPortraitOutfit({reset:true});
  const added=c.set('role','valueOf',{...base,id:'valueOf',portrait:'lion'});
  assert.equal(c.applyPortraitOutfit({id:item.id}).count,3);
  for(const id of ['__proto__','constructor','toString']) assert.equal(c.get('role',id).portrait,'owl');
  assert.deepEqual(c.get('role','valueOf'),added);
  const baseline=dump(c);
  for(const invalid of [{},null,{id:5},{id:'missing'},{id:item.id,reset:true},{id:item.id,reset:false},
    {reset:1},{reset:'true'},Object.create({reset:true})]){
    assert.throws(()=>c.applyPortraitOutfit(invalid),/搭配/);
    assert.deepEqual(dump(c),baseline);
  }
});

test('预加载仅放行约定的个人搭配动作，透传参数',async()=>{
  let api;
  const electron={
    contextBridge:{exposeInMainWorld:(name,value)=>{ assert.equal(name,'dispatch'); api=value; }},
    ipcRenderer:{invoke:(...args)=>Promise.resolve(args)},
  };
  runInNewContext(readFileSync(new URL('../src/preload/bridge.cjs',import.meta.url),'utf8'),{
    require:id=>{ assert.equal(id,'electron'); return electron; },
  });
  for(const [name,body] of [['capture',{name:'我的搭配'}],['apply',{id:'demo'}],
    ['apply',{reset:true}],['undo',{undo:'token'}],['remove',{id:'demo'}]]){
    const method='portraits.'+name;
    assert.deepEqual(await api.call(method,body),['dispatch:request',method,body]);
  }
  await assert.rejects(api.call('portraits.overwrite'),/未知操作/);
});
