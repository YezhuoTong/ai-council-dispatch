import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { codexReadPaths, acpReadPaths } from '../src/main/runtimes/read-paths.mjs';

test('Antigravity Windows 完成回执 /C:/... 正确识别项目内文件，拒绝项目外路径',
  {skip: process.platform !== 'win32'}, async () => {
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'Dispatch 只读 '));
    const cwd=path.join(root,'示例 项目'), file=path.join(cwd,'数据 1.txt'), outside=path.join(root,'outside.txt');
    await fs.mkdir(cwd);
    await fs.writeFile(file,'test');await fs.writeFile(outside,'outside');
    const nativePath=value=>'/'+value.replaceAll('\\','/');
    const tool={toolCallId:'native-call',kind:'read',status:'completed',locations:[{path:nativePath(file)}]};
    try {
      assert.deepEqual(acpReadPaths(cwd,tool),['数据 1.txt']);
      assert.deepEqual(acpReadPaths(cwd,{...tool,status:'failed'}),[]);
      assert.deepEqual(acpReadPaths(cwd,{...tool,locations:[{path:nativePath(outside)}]}),[]);
    } finally {await fs.unlink(file);await fs.unlink(outside);await fs.rmdir(cwd);await fs.rmdir(root);}
  });

test('已完成的原生文件读取只报告存在的项目内相对路径', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'Dispatch 引用 '));
  const cwd=path.join(root,'project'), nested=path.join(cwd,'nested'), file=path.join(nested,'数据.json');
  const outside=path.join(root,'outside.txt');
  await fs.mkdir(nested,{recursive:true});
  await fs.writeFile(file,'{}');await fs.writeFile(outside,'outside');
  try {
    const relative=path.relative(cwd,file);
    const item={type:'commandExecution',cwd:nested,status:'completed',exitCode:0,
      command:'Get-Content guessed.txt',aggregatedOutput:'other-file.txt',
      commandActions:[{type:'read',path:'数据.json'},{type:'read',path:file},{type:'read',path:outside},
        {type:'read',path:'missing.json'},{type:'listFiles',path:nested}]};
    assert.deepEqual(codexReadPaths(cwd,'item/completed',item),[relative]);
    assert.deepEqual(codexReadPaths(cwd,'item/started',item),[]);
    for (const change of [{exitCode:1},{exitCode:null},{status:'failed'},{commandActions:[]},{cwd:null}]) {
      assert.deepEqual(codexReadPaths(cwd,'item/completed',{...item,...change}),[]);
    }
    const started={toolCallId:'native-call',kind:'read',locations:[{path:file},{path:outside}],title:'File ignored.txt'};
    const done={toolCallId:'native-call',status:'completed'};
    assert.deepEqual(acpReadPaths(cwd,{...started,...done}),[relative]);
    for (const change of [{status:'failed'},{kind:'execute'},{locations:[]},{toolCallId:null}]) {
      assert.deepEqual(acpReadPaths(cwd,{...started,...done,...change}),[]);
    }
  } finally {await fs.unlink(file);await fs.unlink(outside);await fs.rmdir(nested);await fs.rmdir(cwd);await fs.rmdir(root);}
});
