import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';
import { runtimeDetector } from '../src/main/runtimes/index.mjs';
import { supportsManualCompact, inspectCodex } from '../src/main/runtimes/codex.mjs';

test('新版默认模型只更新自动的 Codex 职位，不覆盖固定型号、停用或手动档位',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'Dispatch 更新模型 '));
  const catalog=new Catalog(dir);
  const old='gpt-6.2-sol', latest='gpt-6.3-astra';
  const bind=(models,available=true)=>catalog.bind([{id:'codex',available,models}]);
  const role=id=>catalog.get('role',id);
  try {
    bind([{id:old,default:true}]);
    const pinned=catalog.saveRole({...role('frontend'),effort:'high'});
    const disabled=catalog.set('role','editor',{...role('editor'),enabled:false});
    const manager=role('manager');
    bind([{id:latest,default:true}],false);
    bind([{id:latest},{id:old}]);
    bind([{id:latest,default:true},{id:old,default:true}]);
    assert.deepEqual(role('manager'),manager);
    bind([{id:old},{id:latest,default:true}]);
    assert.deepEqual(role('manager'),{...manager,model:latest});
    assert.deepEqual(role('frontend'),pinned);
    assert.deepEqual(role('editor'),disabled);
    assert.equal(role('ideator').model,'');
    const revisions=catalog.db.prepare('select count(*) as n from revisions');
    const before=revisions.get().n;
    bind([{id:latest,default:true}]);
    assert.equal(revisions.get().n,before);
  } finally { catalog.close(); }
});

test('启动检测与保存新路径重叠时，只发布最后一次路径的结果，退出期间不回写',async()=>{
  let exe='old', closed=false, gate=Promise.withResolvers();
  const checked=[], published=[];
  const detect=runtimeDetector({
    settings:()=>{assert.equal(closed,false);return {paths:{codex:exe}};},
    stopped:()=>closed,
    probe:async s=>{checked.push(s.paths.codex);await gate.promise;return [s.paths.codex];},
    publish:result=>published.push(result),
  });
  const first=detect();
  exe='new';
  const second=detect();
  gate.resolve();
  assert.deepEqual(await Promise.all([first,second]),[['new'],['new']]);
  assert.deepEqual(checked,['old','new']);
  assert.deepEqual(published,[['new']]);
  gate=Promise.withResolvers();
  const last=detect();
  closed=true;
  gate.resolve();
  assert.deepEqual(await last,[]);
  assert.deepEqual(published,[['new']]);
});

test('模型目录支持缺省档位、过滤隐藏项，循环分页必须结束并关闭连接',async()=>{
  let closed=0, calls=0;
  const probe=loop=>inspectCodex('fixture','codex-cli 0.177.1',()=>({
    request:async(method,{cursor})=>{
      if(method==='account/read') return {account:{}};
      if(method==='model/list') {
        assert.ok(++calls<=4);
        if(!cursor) return {data:[{model:'hidden',hidden:true},{model:'one',isDefault:true}],nextCursor:'two'};
        return {data:[null,{model:'two',supportedReasoningEfforts:[{}, {reasoningEffort:'high'}]}],nextCursor:loop?'two':null};
      }
      return {};
    },notify(){},close(){closed++;},
  }));
  const rt=await probe(false);
  assert.deepEqual(rt.models.map(m=>[m.id,m.efforts,m.default]),[['one',[],true],['two',['high'],false]]);
  assert.equal(rt.capabilities.compact,true);
  assert.equal(supportsManualCompact('codex-cli 0.174.0-alpha.17'),true);
  assert.equal(supportsManualCompact('codex-cli 0.177.10'),false);
  await assert.rejects(probe(true),/分页异常/);
  assert.equal(closed,2);
});
