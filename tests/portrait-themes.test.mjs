import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';
import { portraitField } from '../src/renderer/portraits.ts';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-portrait-themes-'));
  let c=new Catalog(dir);
  t.after(()=>{ c.close(); rmSync(dir,{recursive:true,force:true}); });
  return {catalog:c,reopen(){ c.close(); c=new Catalog(dir); return c; }};
}

test('旧版默认展肩，保存其他设置不写入姿态，非法姿态拒绝整次保存',t=>{
  const {catalog:c}=fixture(t);
  const raw=c.get('config','settings');
  assert.ok(!Object.hasOwn(raw,'athleticPose'));
  assert.equal(c.settings().athleticPose,'wide');
  c.setSettings({...c.settings(),maxConcurrent:4});
  assert.deepEqual(c.get('config','settings'),{...raw,maxConcurrent:4});
  for(const athleticPose of ['','athletic','front:faiz','../turn','Front',null,[],['wide'],{},1,false]) {
    assert.throws(()=>c.setSettings({athleticPose,maxConcurrent:6}),/姿态/);
    assert.deepEqual(c.get('config','settings'),{...raw,maxConcurrent:4});
  }
});

test('宽肩姿态跨重启保留，整队搭配与撤销都不改变当前姿态或头像身份',t=>{
  const {catalog:c,reopen}=fixture(t);
  c.setSettings({portraitTheme:'athletic',athleticPose:'turn',favoritePortraits:['athletic:faiz'],largeMentionFaces:true});
  c.setRolePortrait({id:'manager',theme:'athletic',expected:'',value:'kaixa'});
  const saved=c.capturePortraitOutfit({name:'宽肩'});
  assert.ok(!Object.hasOwn(saved,'athleticPose'));
  const next=reopen();
  assert.equal(next.settings().athleticPose,'turn');
  const roles=next.list('role');
  next.setSettings({portraitTheme:'animals',athleticPose:'front'});
  const change=next.applyPortraitOutfit({id:saved.id});
  assert.equal(next.settings().athleticPose,'front');
  next.setSettings({athleticPose:'wide'});
  next.undoPortraitOutfit(change);
  const latest=reopen();
  assert.equal(latest.settings().athleticPose,'wide');
  assert.equal(latest.settings().portraitTheme,'animals');
  assert.equal(latest.settings().largeMentionFaces,true);
  assert.deepEqual(latest.settings().favoritePortraits,['athletic:faiz']);
  assert.deepEqual(latest.list('role'),roles);
});

test('@ 头像大小独立保存，换套、撤销、重启不会改变阅读偏好',t=>{
  const {catalog:c,reopen}=fixture(t);
  assert.equal(c.settings().largeMentionFaces,false);
  const outfit=c.capturePortraitOutfit({name:'原版'});
  c.setSettings({largeMentionFaces:true,portraitTheme:'riders'});
  assert.throws(()=>c.setSettings({largeMentionFaces:'false'}),/头像大小/);
  const result=c.applyPortraitOutfit({id:outfit.id});
  assert.equal(c.settings().largeMentionFaces,true);
  c.undoPortraitOutfit({undo:result.undo});
  const next=reopen();
  assert.equal(next.settings().largeMentionFaces,true);
  assert.equal(next.settings().portraitTheme,'riders');
});
test('旧配置缺少头像主题时使用动物版，切换并重启后保留其他配置和旧职位',t=>{
  const {catalog:c,reopen}=fixture(t);
  assert.equal(c.settings().portraitTheme,'animals');
  const {portraitTheme,compactRiders,favoritePortraits,...legacy}=c.get('config','settings');
  c.set('config','settings',{...legacy,defaultRoleId:'editor',maxConcurrent:4,paths:{codex:'saved.exe'}});
  c.set('role','editor',{...c.get('role','editor'),portrait:'bear',enabled:true});
  const prior=c.settings(), roles=c.roles();
  assert.equal(prior.portraitTheme,'animals');
  assert.equal(prior.compactRiders,true);
  assert.deepEqual(prior.favoritePortraits,[]);
  c.settings().favoritePortraits.push('animals:cat');
  assert.deepEqual(c.settings().favoritePortraits,[]);
  assert.ok(!('portraitTheme' in c.get('config','settings')));
  c.setSettings({portraitTheme:'riders'});
  const next=reopen();
  assert.deepEqual(next.settings(),{...prior,portraitTheme:'riders'});
  assert.deepEqual(next.roles(),roles);
  next.setSettings({maxDepth:6});
  assert.equal(next.settings().portraitTheme,'riders');
  next.setSettings({portraitTheme:'animals'});
  assert.deepEqual(reopen().settings(),{...prior,maxDepth:6});
});

test('骑士与动物定制互不覆盖，空字符串分别恢复默认，自动跟随模型仍然有效',t=>{
  const {catalog:c,reopen}=fixture(t);
  const manager=c.get('role','manager');
  c.saveRole({...manager,portrait:'panda'});
  const saved=c.saveRole({...manager,riderPortrait:'faiz-555'});
  assert.equal(saved.portrait,'panda');
  assert.equal(saved.riderPortrait,'faiz-555');
  assert.equal(saved.automatic,true);
  const next=reopen();
  assert.deepEqual(next.get('role','manager'),saved);
  assert.deepEqual(next.saveRole(saved),saved);
  const animalReset=next.saveRole({...manager,portrait:''});
  assert.ok(!('portrait' in animalReset));
  assert.equal(animalReset.riderPortrait,'faiz-555');
  assert.equal(animalReset.automatic,true);
  next.saveRole({...manager,portrait:'lion'});
  const riderReset=next.saveRole({...manager,riderPortrait:''});
  assert.ok(!('riderPortrait' in riderReset));
  assert.equal(riderReset.portrait,'lion');
  assert.equal(riderReset.automatic,true);
  next.bind([{id:'codex',available:true,models:[{id:'fresh',default:true}]}]);
  assert.deepEqual(reopen().get('role','manager'),{...riderReset,model:'fresh'});
});

test('固定模型、停用状态与权限不会因换头像或切换主题改变',t=>{
  const {catalog:c,reopen}=fixture(t);
  const guest=c.saveRole({id:'guest',name:'顾问',description:'独立建议',runtime:'antigravity',
    access:'read-only',model:'claude-opus-5-5',enabled:false,portrait:'arctic-fox',riderPortrait:'orga'});
  const {portrait,riderPortrait,...legacy}=guest;
  assert.deepEqual(c.saveRole(legacy),guest);
  c.setSettings({portraitTheme:'riders'});
  c.saveRole({...legacy,riderPortrait:'psyga'});
  const next=reopen();
  assert.deepEqual(next.get('role','guest'),{...guest,riderPortrait:'psyga'});
  const changed=next.saveRole({...next.get('role','manager'),model:'pinned',riderPortrait:'faiz'});
  assert.equal(changed.automatic,false);
});

test('仅接受支持的主题与本地头像标识，拒绝无效值且不部分保存',t=>{
  const {catalog:c}=fixture(t);
  const settings=c.get('config','settings');
  for(const portraitTheme of ['','Riders','unknown',null,false,1,['riders']]){
    assert.throws(()=>c.setSettings({portraitTheme,maxConcurrent:7}),/头像主题/);
    assert.deepEqual(c.get('config','settings'),settings);
  }
  const maxKey='r'+'1'.repeat(31);
  const prior=c.saveRole({...c.get('role','ideator'),portrait:'chick',riderPortrait:maxKey});
  assert.equal(prior.riderPortrait,maxKey);
  for(const riderPortrait of ['555','-rider','Faiz','a b','a_b','../file','https://example.org/a',
    maxKey+'z','a\n',null,0,false,['faiz'],{}]){
    assert.throws(()=>c.saveRole({...prior,portrait:'fox',riderPortrait}),/骑士头像/);
    assert.deepEqual(c.get('role','ideator'),prior);
  }
});

test('旧骑士版配置缺少大头照开关和收藏时使用默认值，七个主题分别重启后保持设置',t=>{
  const {catalog:c,reopen}=fixture(t);
  const {compactRiders,favoritePortraits,...old}=c.get('config','settings');
  const oldSettings={...old,portraitTheme:'riders',maxDepth:8};
  c.set('config','settings',oldSettings);
  const role={...c.get('role','manager'),portrait:'lion',riderPortrait:'faiz-blaster'};
  c.set('role',role.id,role);
  let next=reopen();
  assert.deepEqual(next.get('config','settings'),oldSettings);
  assert.equal(next.settings().compactRiders,true);
  assert.deepEqual(next.settings().favoritePortraits,[]);
  const favorites=['helmets:faiz','riders:faiz','animals:cat','crew:frontend','hero:faiz','high:faiz','athletic:faiz'];
  next.setSettings({compactRiders:false,favoritePortraits:[favorites[0],...favorites,favorites[1]]});
  for(const portraitTheme of ['helmets','crew','animals','hero','high','athletic','riders']){
    next.setSettings({portraitTheme});
    next=reopen();
    assert.deepEqual(next.get('config','settings'),{...oldSettings,portraitTheme,compactRiders:false,favoritePortraits:favorites});
    assert.deepEqual(next.get('role',role.id),role);
  }
  next.setSettings({compactRiders:true,favoritePortraits:[]});
  assert.deepEqual(reopen().get('config','settings'),{...oldSettings,compactRiders:true,favoritePortraits:[]});
});

test('七套头像可独立保存，同套用短标识，跨套保留来源，旧客户端不会清空未传字段',t=>{
  const {catalog:c,reopen}=fixture(t);
  const role=c.get('role','manager');
  const picks={portrait:'helmets:faiz',riderPortrait:'animals:owl',helmetPortrait:'crew:editor',crewPortrait:'hero:faiz-axel',
    heroPortrait:'high:psyga',highPortrait:'athletic:psyga',athleticPortrait:'riders:psyga'};
  for(const [field,key] of Object.entries(picks)) {
    const saved=c.saveRole({...role,[field]:key});
    assert.equal(saved.automatic,true);
    assert.equal(saved[field],key);
    assert.equal(saved.access,role.access);
    assert.equal(saved.canDelegate,role.canDelegate);
  }
  const next=reopen();
  const before=next.get('role',role.id);
  for(const [field,key] of Object.entries(picks)) assert.equal(before[field],key);
  assert.deepEqual(next.saveRole({...role,portrait:picks.portrait,riderPortrait:picks.riderPortrait}),before);
  const normalized=next.saveRole({...role,portrait:'animals:lion',riderPortrait:'riders:faiz',
    helmetPortrait:'helmets:faiz-555',crewPortrait:'crew:manager',heroPortrait:'hero:faiz',highPortrait:'high:orga',athleticPortrait:'athletic:kaixa'});
  const expected={...before,portrait:'lion',riderPortrait:'faiz',helmetPortrait:'faiz-555',crewPortrait:'manager',heroPortrait:'faiz',highPortrait:'orga',athleticPortrait:'kaixa'};
  assert.deepEqual(normalized,expected);
  for(const field of Object.keys(picks)) {
    delete expected[field];
    assert.deepEqual(next.saveRole({...role,[field]:''}),expected);
  }
  assert.deepEqual(reopen().get('role',role.id),expected);
});

test('收藏按首次出现顺序去重，最多保留 64 个不同项，拒绝错误类型和非法标识',t=>{
  const {catalog:c,reopen}=fixture(t);
  const favorites=Array.from({length:64},(_,i)=>'helmets:rider-'+i);
  c.setSettings({portraitTheme:'helmets',compactRiders:false,favoritePortraits:[...favorites,favorites[0]]});
  const next=reopen();
  const baseline=next.settings();
  assert.deepEqual(baseline.favoritePortraits,favorites);
  assert.throws(()=>next.setSettings({favoritePortraits:[...favorites,'riders:faiz']}),/64/);
  for(const compactRiders of ['false',0,1,null,[],{}]){
    assert.throws(()=>next.setSettings({compactRiders,portraitTheme:'crew'}),/小头像/);
  }
  for(const favoritePortraits of [null,false,1,{},'riders:faiz',['faiz'],[''],Array(1)]){
    assert.throws(()=>next.setSettings({favoritePortraits,compactRiders:true}),/头像/);
  }
  const role=next.get('role','editor');
  for(const value of ['invalid:faiz','hero-close:faiz','high-close:faiz','athletic-close:faiz','__proto__:faiz','constructor:faiz','animals:',':cat',
    'riders:helmets:faiz','crew:../editor','animals:cat/fox','helmets:faiz\\xyz','helmets:555',
    'helmets:a b','riders:Faiz','riders:'+'a'.repeat(33),['animals:cat'],null,{},0,false]){
    assert.throws(()=>next.setSettings({favoritePortraits:['crew:editor',value],compactRiders:true}),/头像/);
    for(const field of Object.values(portraitField)){
      assert.throws(()=>next.saveRole({...role,[field]:value,enabled:false}),/头像/);
    }
  }
  assert.deepEqual(next.settings(),baseline);
  assert.deepEqual(next.get('role',role.id),role);
});

test('头像库分配仅修改目标字段，返回存储值用于撤销，重启后保留权限、技能、顺序及其他主题',t=>{
  const {catalog:c,reopen}=fixture(t);
  const id='manager';
  const role={...c.get('role',id),model:'auto-picked',effort:'high',extra:{legacy:true},enabled:false,
    portrait:'owl',helmetPortrait:'faiz',crewPortrait:'frontend'};
  c.set('role',id,role);
  c.set('resource','skill',{id:'skill',kind:'skill',roleIds:[id]});
  c.setSettings({portraitTheme:'riders',favoritePortraits:['helmets:psyga']});
  const roles=c.list('role'),resources=c.list('resource'),settings=c.settings();
  const target={id,theme:'riders'};
  const first=c.setRolePortrait({...target,value:'riders:faiz-555',expected:'',
    name:'ignored',order:77,automatic:false,enabled:true,skills:[],model:'other',access:'workspace-write'});
  assert.deepEqual(first,{before:'',after:'faiz-555'});
  const second=c.setRolePortrait({...target,value:'helmets:psyga',expected:first.after});
  assert.deepEqual(second,{before:'faiz-555',after:'helmets:psyga'});
  const next=reopen();
  assert.deepEqual(next.list('role'),roles.map(r=>r.id===id?{...role,riderPortrait:second.after}:r));
  assert.deepEqual(next.list('resource'),resources);
  assert.deepEqual(next.settings(),settings);
  for(const {before,after} of [second,first]) {
    assert.deepEqual(next.setRolePortrait({...target,value:before,expected:after}),{before:after,after:before});
  }
  assert.deepEqual(reopen().list('role'),roles);
});

test('分配和撤销比较最新头像与当前主题，拒绝过期写入且保留另一窗口修改的其他字段',t=>{
  const {catalog:c}=fixture(t);
  const other=new Catalog(c.dir);
  const original={id:'manager',theme:'animals',value:'owl',expected:''};
  try {
    other.set('role','manager',{...other.get('role','manager'),model:'new-model'});
    const change=c.setRolePortrait(original);
    assert.equal(other.get('role','manager').model,'new-model');
    assert.throws(()=>other.setRolePortrait({...original,value:'cat'}),/头像已更改/);
    const undo={...original,expected:change.after,value:change.before};
    other.setSettings({portraitTheme:'crew'});
    assert.throws(()=>c.setRolePortrait(undo),/主题已切换/);
    other.setSettings({portraitTheme:'animals'});
    other.setRolePortrait({...original,expected:'owl',value:'cat'});
    assert.throws(()=>c.setRolePortrait(undo),/头像已更改/);
    assert.equal(c.get('role','manager').portrait,'cat');
    const reset={...undo,expected:'cat'};
    other.db.exec('BEGIN IMMEDIATE');
    try { assert.throws(()=>c.setRolePortrait(reset),/稍后重试/); }
    finally { other.db.exec('ROLLBACK'); }
    assert.deepEqual(c.setRolePortrait(reset),{before:'cat',after:''});
  } finally { other.close(); }
});

test('七套头像分配分别更新各自的字段，无效请求和重复分配不产生修订',t=>{
  const {catalog:c}=fixture(t);
  const id='editor', role=c.get('role',id);
  for(const [theme,field] of Object.entries(portraitField)){
    c.setSettings({portraitTheme:theme});
    const request={id,theme,value:theme+':foo',expected:''};
    const {after}=c.setRolePortrait(request);
    assert.equal(after,'foo');
    role[field]=after;
    assert.deepEqual(c.get('role',id),role);
    const revisions=()=>c.db.prepare('SELECT count(*) AS n FROM revisions').get().n;
    const count=revisions();
    assert.deepEqual(c.setRolePortrait({...request,expected:after}),{before:after,after});
    for(const bad of [{id:''},{id:'missing'},{id:null},{theme:'constructor'},{theme:undefined},
      {value:undefined},{value:'../cat'},{value:'other:cat'},{value:'crew:riders:faiz'},
      {expected:undefined},{expected:0},{expected:null},{expected:''}]){
      assert.throws(()=>c.setRolePortrait({...request,expected:after,value:'cat',...bad}),/头像|职位/);
    }
    assert.equal(revisions(),count);
    assert.deepEqual(c.get('role',id),role);
    assert.equal(c.get('role','missing'),undefined);
  }
});
