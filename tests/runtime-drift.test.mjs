import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimePreflight } from '../src/main/runtimes/index.mjs';

const idea={runtime:'antigravity',enabled:true};
const manager={runtime:'codex',enabled:true};
const old={id:'antigravity',path:'installed',version:'1.5.29',available:true,capabilities:{readOnly:true}};
const next={...old,version:'1.5.30'};

// Inject every OS-facing operation. No CLI, user profile or model is used.
function fixture() {
  const f={
    requested:'alias',cached:old,file:old.path,version:old.version,latest:next,
    selects:[],inspections:[],refreshes:0,
    async refresh(){f.cached=f.latest;return [f.latest];},
  };
  f.run=runtimePreflight({
    settings:()=>({paths:{antigravity:f.requested}}),
    detected:()=>f.cached?[f.cached]:[],
    select:async(id,file,opts)=>{
      f.selects.push([id,file,opts.firstOnly]);
      if(f.selectError)throw f.selectError;
      return {path:f.file};
    },
    inspect:async(file,args)=>{
      f.inspections.push([file,args]);
      if(f.inspectError)throw f.inspectError;
      return f.version;
    },
    detect:async()=>{f.refreshes++;return f.refresh();},
  });
  return f;
}

test('无关职位不探测，同批多个角色只检查一次，下一次发送重新核对版本',async()=>{
  const f=fixture();
  await f.run([undefined,manager,{...idea,enabled:false},{runtime:'claude'}]);
  assert.deepEqual(f.selects,[]);
  await f.run([manager,idea,idea]);
  assert.deepEqual(f.selects,[['antigravity','alias',true]]);
  assert.deepEqual(f.inspections,[['installed',['--version']]]);
  assert.equal(f.refreshes,0);
  f.version=next.version;
  await f.run([idea]);
  assert.equal(f.refreshes,1);
  assert.equal(f.cached,next);
  await f.run([idea]);
  assert.equal(f.inspections.length,3);
  assert.equal(f.refreshes,1);
});

test('并发派工共用一次版本核对，更新后严格只读未通过则所有派工停止',async()=>{
  const f=fixture(),gate=Promise.withResolvers();
  f.version=next.version;
  f.latest={...next,available:false,capabilities:{readOnly:false},reason:'此版本尚未核验只读'};
  f.refresh=async()=>{await gate.promise;f.cached=f.latest;return [f.latest];};
  const jobs=[[idea],[manager,idea],[idea,idea]].map(roles=>assert.rejects(f.run(roles),/尚未核验只读/));
  gate.resolve();
  await Promise.all(jobs);
  assert.equal(f.inspections.length,1);
  assert.equal(f.refreshes,1);
  assert.equal(f.cached.available,false);
  await assert.rejects(f.run([idea]),/尚未核验只读/);
  assert.equal(f.refreshes,1);
});

test('同版本切换到另一个物理文件也重新检测，首次自动发现可以绑定实际执行路径',async()=>{
  for(const automatic of [false,true]) {
    const f=fixture();
    if(automatic){f.cached=undefined;f.requested=undefined;}
    f.file='moved';
    f.latest={...old,path:f.file};
    f.refresh=async()=>{
      if(automatic)f.requested=f.file;
      f.cached=f.latest;
      return [f.latest];
    };
    await f.run([idea]);
    assert.equal(f.refreshes,1);
    assert.deepEqual(f.inspections,[['moved',['--version']]]);
    assert.equal(f.cached.path,'moved');
  }
});

test('路径丢失、版本命令失败或空输出均不能沿用旧权限，后续可重试',async()=>{
  const f=fixture();
  f.selectError=Error('路径不存在');
  await assert.rejects(f.run([idea]),/路径不存在/);
  f.selectError=null;f.file=null;
  await assert.rejects(f.run([idea]),/未找到/);
  assert.equal(f.inspections.length,0);
  f.file=old.path;f.inspectError=Error('命令超时');
  await assert.rejects(f.run([idea]),/命令超时/);
  f.inspectError=null;f.version='  ';
  await assert.rejects(f.run([idea]),/未读取到/);
  f.version=old.version;
  await f.run([idea]);
  assert.equal(f.refreshes,0);
});

test('退出、刷新失败、未发布、再次升级或检测中路径改变时均不放行',async()=>{
  const f=fixture();
  f.version=next.version;
  f.refresh=async()=>[];
  await assert.rejects(f.run([idea]),/检测未完成/);
  f.refresh=async()=>{throw Error('连接失败');};
  await assert.rejects(f.run([idea]),/连接失败/);
  f.refresh=async()=>[next];
  await assert.rejects(f.run([idea]),/已失效/);
  f.refresh=async()=>[{...next,version:'1.5.31'}];
  await assert.rejects(f.run([idea]),/再次变化/);
  f.refresh=async()=>{f.requested='other';f.cached=next;return [next];};
  await assert.rejects(f.run([idea]),/路径已更改/);
  assert.equal(f.refreshes,5);
  const inflight=f.run([idea]);
  f.requested='new';
  await assert.rejects(inflight,/路径已更改/);
  assert.equal(f.refreshes,5);
});
