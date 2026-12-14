import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';
import { portraitIndex, portraits } from '../src/renderer/portraits.ts';
import { modelLabel } from '../src/renderer/model.ts';

const image = role => portraits[portraitIndex(role)].key;
const guest = {id:'claude-opus-guest', name:'临时Claude顾问', runtime:'antigravity', access:'read-only',
  description:'只读顾问', model:'claude-opus-5-5', canDelegate:false, enabled:true};
function openCatalog(t) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-portraits-'));
  const c=new Catalog(dir);
  t.after(()=>{ c.close(); rmSync(dir,{recursive:true,force:true}); });
  return c;
}

test('九个默认职位和两位顾问均有独立头像，角色排序不改变图案',t=>{
  const c=openCatalog(t);
  const old=c.saveRole({...guest,id:undefined,name:'Claude 顾问',runtime:'claude',model:'',enabled:false});
  const current=c.saveRole(guest);
  const roles=c.roles();
  const expected=['lion','owl','cat','raccoon','turtle','chick','rabbit','fox','panda','bear','arctic-fox'];
  assert.deepEqual(roles.map(image),expected);
  c.reorder(roles.map(x=>x.id).reverse());
  assert.deepEqual(c.roles().map(image),expected.reverse());
  assert.equal(image({ ...current, name:'另一个称呼' }),'arctic-fox');
  assert.equal(modelLabel(current),'Claude Opus 5.5');
  assert.equal(modelLabel(old),'运行时默认');
  assert.equal(c.get('role',old.id).enabled,false);
  assert.equal(c.get('role',current.id).model,'claude-opus-5-5');
  assert.equal(image(undefined),'penguin');
  assert.equal(image({id:'other',name:'',portrait:'constructor'}),'penguin');
});

test('换头像后保留自动选模及权限，编辑其他设置不会丢失头像',t=>{
  const c=openCatalog(t);
  const manager=c.get('role','manager');
  const changed=c.saveRole({...manager,portrait:'panda'});
  assert.equal(changed.automatic,true);
  assert.equal(changed.access,manager.access);
  c.bind([{id:'codex',available:true,models:[{id:'fresh',default:true}]}]);
  assert.equal(c.get('role','manager').model,'fresh');
  assert.equal(image(c.get('role','manager')),'panda');
  const advisor=c.saveRole({...guest,portrait:'penguin'});
  const renamed=c.saveRole({...guest,name:'策略顾问'});
  assert.deepEqual(renamed,{...advisor,name:'策略顾问'});
  assert.throws(()=>c.saveRole({...guest,portrait:'https://example.org/a'}),/头像/);
  assert.deepEqual(c.get('role',guest.id),renamed);
});

test('本地图集每格为正方形，十二个选项的标识均唯一',()=>{
  const png=readFileSync(new URL('../src/renderer/assets/portraits.png',import.meta.url));
  assert.equal(png.readUInt32BE(16)/4,png.readUInt32BE(20)/3);
  assert.equal(portraits.length,12);
  assert.equal(new Set(portraits.map(p=>p.key)).size,12);
  for (const {key} of portraits) assert.equal(image({...guest,portrait:key}),key);
});
