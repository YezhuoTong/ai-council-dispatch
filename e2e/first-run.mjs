import { _electron as electron } from 'playwright-core';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const launch=process.argv[2]?{executablePath:path.resolve(process.argv[2])}:{args:['.']};
const data=await mkdtemp(path.join(os.tmpdir(),'Dispatch first run '));
const env={...process.env,DISPATCH_DATA_DIR:data};
delete env.ELECTRON_RUN_AS_NODE;
const desktop=await electron.launch({...launch,env,timeout:60000});
try{
  const page=await desktop.firstWindow();
  await page.getByRole('textbox',{name:'任务输入'}).waitFor();
  const runtimes=await page.evaluate(()=>window.dispatch.call('runtime.detect'));
  const state=await page.evaluate(()=>window.dispatch.call('snapshot'));
  assert.equal(state.roles.length,9);assert.equal(state.conversations.length,0);assert.equal(state.attempts.length,0);
  assert.equal(state.project,'');
  console.log(JSON.stringify({roles:state.roles.length,conversations:state.conversations.length,models:runtimes.map(r=>({name:r.id,version:r.version,available:r.available,models:r.models.length,readOnly:!!r.capabilities.readOnly,write:!!r.capabilities.workspaceWrite}))}));
}finally{await desktop.close();}
