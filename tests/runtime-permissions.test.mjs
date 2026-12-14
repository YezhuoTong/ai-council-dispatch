import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { permitAgyTool } from '../src/main/runtimes/antigravity.mjs';
import { discover } from '../src/main/runtimes/index.mjs';

test('ACP 严格权限验证原生 MCP 调用者，只允许项目内文件',async()=>{
  const project=await fs.mkdtemp(path.join(os.tmpdir(),'Dispatch 范围 '));
  const local={kind:'read',locations:[{path:path.join(project,'free.txt')}]};
  const bridge={kind:'execute',name:'call_mcp_tool',title:'不用于授权的显示名称',rawInput:{ServerName:'dispatch',ToolName:'report_result'}};
  try {
    assert.ok(await permitAgyTool(local,project,'read-only',true));
    assert.equal(await permitAgyTool({...local,kind:'edit'},project,'read-only',true),false);
    assert.ok(await permitAgyTool({...local,kind:'edit'},project,'workspace-write',true));
    const decisions=[];
    const review={confirmEdits:true,onApproval:async detail=>{decisions.push(detail);return false;}};
    assert.equal(await permitAgyTool({...local,kind:'edit',toolCallId:'one'},project,'workspace-write',true,review),false);
    assert.deepEqual(decisions.map(d=>[d.operation,d.paths,d.scope,d.itemId]),[['edit',local.locations.map(l=>l.path),project,'one']]);
    assert.equal(await permitAgyTool({...local,kind:'edit'},project,'workspace-write',true,{confirmEdits:true,onApproval:async()=>true}),true);
    assert.equal(await permitAgyTool({...local,kind:'edit'},project,'read-only',true,review),false);
    assert.equal(decisions.length,1);
    assert.equal(await permitAgyTool({...local,locations:[{path:path.dirname(project)}]},project,'workspace-write',true),false);
    assert.equal(await permitAgyTool({...local,locations:[{path:'../other'}]},project,'workspace-write',true),false);
    assert.ok(await permitAgyTool(bridge,project,'read-only',true));
    const listing={...bridge,rawInput:{ServerName:'dispatch',ToolName:'list_project_files'}};
    assert.ok(await permitAgyTool(listing,project,'read-only',true));
    assert.equal(await permitAgyTool(listing,project,'read-only',false),false);
    for (const candidate of [
      {...bridge,title:'dispatch/report_result',name:'run_command'},
      {...bridge,rawInput:{ServerName:'outside',ToolName:'report_result'}},
      {...bridge,rawInput:{ServerName:'dispatch',ToolName:'unknown_extra'}},
      {...bridge,kind:'read',locations:local.locations}
    ]) assert.equal(await permitAgyTool(candidate,project,'read-only',true),false);
    assert.equal(await permitAgyTool(bridge,project,'read-only',false),false);
  } finally {await fs.rmdir(project);}
});

test('指定路径失效时保留显式选择错误',async()=>{
  const missing=path.join(os.tmpdir(),'nonexistent-dispatch-'+process.pid+'.exe');
  const data=await discover({paths:{codex:missing,antigravity:missing,claude:missing}});
  for(const provider of data){
    assert.equal(provider.available,false);
    assert.match(provider.reason,/指定的原生可执行文件不可用/);
  }
});
