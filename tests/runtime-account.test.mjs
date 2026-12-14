import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { inspectCodex,openCodex } from '../src/main/runtimes/codex.mjs';
import { Rpc } from '../src/main/runtimes/transport.mjs';
import { inspectAgy, openAgy } from '../src/main/runtimes/antigravity.mjs';

const fake=fileURLToPath(new URL('./fixtures/codex-account.cjs',import.meta.url));
function fixture(scenario,requests=[],acpVersion='1.5.26'){
  return (_file,_args,options)=>{
    const rpc=new Rpc(process.execPath,[fake,scenario,...(scenario.startsWith('acp-')?[acpVersion]:[])],options);
    const original=rpc.request.bind(rpc);
    rpc.request=(method,params,timeout)=>{requests.push({method,params});return original(method,params,timeout);};
    // Fixture is a plain stdio echo process with no descendants.
    rpc.close=()=>new Promise(resolve=>{rpc.child.once('close',resolve);rpc.child.stdin.end();});
    return rpc;
  };
}
test('官方未登录响应独立显示，另一条已认证的运行时连接仍可用（协议 fixture）',async()=>{
  const [outside,healthy,unknownAcp]=await Promise.all([
    inspectCodex('fixture',null,fixture('logged-out')),inspectAgy('fixture','1.5.26',fixture('acp-healthy'),async()=>'{}'),
    inspectAgy('fixture','1.5.26',fixture('acp-logged-out'),async()=>'{}')
  ]);
  assert.equal(outside.auth,'unauthenticated');
  assert.equal(outside.available,false);
  assert.match(outside.reason,/codex login/);
  assert.equal(healthy.auth,'authenticated');
  assert.equal(healthy.available,true);
  assert.equal(unknownAcp.auth,'unauthenticated');
  assert.match(unknownAcp.reason,/agy acp --login/);
});
test('额度耗尽后保留原模型、原生错误和唯一尝试（协议 fixture）',async()=>{
  const requests=[];
  const session=await openCodex({executable:'fixture',cwd:process.cwd(),access:'read-only',model:'fixture-request'},fixture('quota',requests));
  try{
    await assert.rejects(session.prompt('quota fixture'),/Codex 额度或速率受限.*Usage limit reached for fixture-request/);
    assert.deepEqual(requests.filter(r=>r.method==='thread/start').map(r=>r.params.model),['fixture-request']);
    assert.equal(requests.filter(r=>r.method==='turn/start').length,1);
  }finally{await session.close();}
});

test('Antigravity 的只读与写入资格按精确版本分别核对',async()=>{
  const readOnlyVersions=['1.5.27','1.5.28','1.5.29','1.5.30'];
  const [verified,unknown,...restricted]=await Promise.all(['1.5.26','1.5.31',...readOnlyVersions]
    .map(v=>inspectAgy('fixture',v,fixture('acp-healthy',[],v),async()=>'{}')));
  assert.ok(verified.capabilities.readOnly && verified.capabilities.workspaceWrite);
  for(const [index,readOnly] of restricted.entries()){
    assert.ok(readOnly.available && readOnly.capabilities.readOnly);
    assert.equal(readOnly.capabilities.workspaceWrite,false);
    await assert.rejects(openAgy({version:readOnlyVersions[index],access:'workspace-write'}),/尚未验证项目写入控制/);
  }
  assert.equal(unknown.available,false);
  await assert.rejects(openAgy({version:'1.5.31',access:'read-only'}),/尚未验证只读控制/);
});

test('Antigravity 自动更新或缺少原生版本时，在创建会话前中止核验',async()=>{
  for(const actual of ['1.5.29','1.5.30','']){
    const requests=[];
    await assert.rejects(inspectAgy('fixture','1.5.26',fixture('acp-healthy',requests,actual)),/版本核对失败/);
    assert.deepEqual(requests.map(r=>r.method),['initialize']);
  }
});
