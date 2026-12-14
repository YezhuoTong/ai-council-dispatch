import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-role-binding-'));
  let c=new Catalog(dir);
  t.after(()=>{ c.close(); rmSync(dir,{recursive:true,force:true}); });
  return {c,reopen(){ c.close(); c=new Catalog(dir); return c; }};
}
function detect(c,model,runtime='codex') {
  c.bind([{id:runtime,available:true,models:[{id:model,default:true}]}]);
}

test('自动选模与是否设置过头像无关，保存改名、职责、清除头像后仍能跟随检测',t=>{
  const {c,reopen}=fixture(t);
  detect(c,'first');
  const manager=()=>c.get('role','manager');
  assert.equal(c.saveRole({...manager(),name:'新经理'}).automatic,true);
  assert.equal(c.saveRole({...manager(),portrait:'owl'}).automatic,true);
  c.applyPortraitOutfit({reset:true});
  assert.ok(!Object.hasOwn(manager(),'portrait'));
  assert.equal(c.saveRole({...manager(),description:'只改说明'}).automatic,true);
  const latest=reopen();
  detect(latest,'second');
  const role=latest.get('role','manager');
  assert.equal(role.automatic,true);
  assert.equal(role.model,'second');
  assert.equal(role.name,'新经理');
  assert.equal(role.description,'只改说明');
  assert.ok(!Object.hasOwn(role,'bindingEdited'));
});

test('编辑窗口仍是旧快照时，自动检测已更新的型号和后续检测均不会丢失',t=>{
  const {c}=fixture(t);
  detect(c,'old');
  const draft=c.get('role','manager');
  detect(c,'new');
  const result=c.saveRole({...draft,name:'编辑中的经理',riderPortrait:'kaixa',bindingEdited:false});
  assert.equal(result.automatic,true);
  assert.equal(result.model,'new');
  assert.equal(result.name,'编辑中的经理');
  assert.equal(result.riderPortrait,'kaixa');
  assert.equal(result.access,draft.access);
  assert.equal(result.canDelegate,draft.canDelegate);
  assert.ok(!Object.hasOwn(result,'bindingEdited'));
  detect(c,'newer');
  assert.deepEqual(c.get('role',draft.id),{...result,model:'newer'});
  const ideator=c.get('role','ideator');
  detect(c,'neon','antigravity');
  const same=c.saveRole({...ideator,bindingEdited:false,name:'点子王二号'});
  assert.equal(same.model,'neon');
  assert.equal(same.automatic,true);
});

test('手动选过的型号或档位即使刚好等于检测结果也固定，后续头像和名称编辑不取消固定',t=>{
  const {c,reopen}=fixture(t);
  detect(c,'old');
  const draft=c.get('role','manager');
  detect(c,'new');
  const manual=c.saveRole({...draft,bindingEdited:true,model:'new'});
  assert.equal(manual.automatic,false);
  assert.equal(c.saveRole({...draft,bindingEdited:false,portrait:'panda'}).automatic,false);
  for(const [roleId,change] of [
    ['editor',{effort:'high'}],
    ['frontend',{model:'custom'}],
    ['backend',{automatic:false}],
    ['reviewer',{model:'',bindingEdited:true}],
    ['writer',{runtime:'codex',model:'custom',effort:'medium',bindingEdited:true}],
  ]){
    const role=c.saveRole({...c.get('role',roleId),...change});
    assert.equal(role.automatic,false);
    assert.equal(c.saveRole({...role,name:role.name+'新',riderPortrait:'faiz'}).automatic,false);
  }
  const pinned=c.roles().filter(r=>!r.automatic);
  const latest=reopen();
  detect(latest,'future');
  for(const role of pinned) assert.deepEqual(latest.get('role',role.id),role);
  assert.equal(latest.get('role','manager').model,'new');
  assert.equal(latest.get('role','editor').effort,'high');
  assert.equal(latest.get('role','reviewer').model,'');
});

test('窗口打开后用户主动指定原型号或档位时，以手动选择为准',t=>{
  const {c}=fixture(t);
  detect(c,'old');
  const manager=c.get('role','manager'),editor=c.get('role','editor');
  detect(c,'next');
  c.saveRole({...manager,bindingEdited:true,model:'old'});
  c.saveRole({...editor,bindingEdited:true,effort:'high'});
  detect(c,'future');
  for (const id of ['manager','editor']) {
    const r=c.get('role',id);
    assert.equal(r.model,'old');
    assert.equal(r.automatic,false);
  }
  assert.equal(c.get('role','editor').effort,'high');
});

test('未编辑运行配置的旧窗口不会跨运行时写回旧权限，新建或复制职位仍使用原有固定绑定规则',t=>{
  const {c}=fixture(t);
  detect(c,'default');
  const old=c.get('role','frontend');
  const switched=c.saveRole({...old,runtime:'antigravity',model:'chosen',access:'read-only',bindingEdited:true});
  assert.throws(()=>c.saveRole({...old,bindingEdited:false,name:'旧窗口'}),/运行时已更改/);
  assert.deepEqual(c.get('role',old.id),switched);
  const copy=c.saveRole({...old,id:'copy',name:'副本',bindingEdited:false});
  assert.equal(copy.automatic,false);
  detect(c,'future');
  assert.equal(c.get('role','copy').model,'default');
  assert.equal(c.get('role','frontend').model,'chosen');
});
