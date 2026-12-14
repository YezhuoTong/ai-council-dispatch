import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { selectRuntime } from '../src/main/runtimes/index.mjs';
import { codexHostLocalCache } from '../src/main/windows-appdata.mjs';

async function file(name) {
  await mkdir(path.dirname(name),{recursive:true});
  await writeFile(name,'fixture; never executed');
  return realpath(name);
}

test('Antigravity 自动发现与旧显式路径指向同一包内程序，两个实际安装的身份保持独立',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'Dispatch agy path '));
  const ctx={win:true,localAppData:root,searchPath:'',home:root};
  const logical=path.join(root,'agy','bin','agy.exe');
  const installed=await file(path.join(codexHostLocalCache(root),'agy','bin','agy.exe'));
  const auto=await selectRuntime('antigravity',undefined,ctx);
  assert.equal(auto.path,installed);
  assert.ok(auto.pathAliases.includes(logical));
  assert.equal((await selectRuntime('antigravity',logical,ctx)).path,installed);

  const custom=path.join(root,'custom','agy.exe');
  await file(path.join(codexHostLocalCache(root),'custom','agy.exe'));
  await assert.rejects(selectRuntime('antigravity',custom,ctx),/指定的原生可执行文件不可用/);

  const independent=await file(logical);
  assert.equal((await selectRuntime('antigravity',undefined,ctx)).path,independent);
  const pinned=await selectRuntime('antigravity',installed,ctx);
  assert.equal(pinned.path,installed);
  assert.ok(!pinned.pathAliases.includes(logical));
});

test('Codex 可以发现包目录下的版本槽，但不能用别的版本替代已保存的轮次程序',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'Dispatch codex path '));
  const ctx={win:true,localAppData:root,searchPath:'',home:root};
  const slot=(base,version)=>path.join(base,'OpenAI','Codex','bin',version,'codex.exe');
  const installed=await file(slot(codexHostLocalCache(root),'original'));
  assert.equal((await selectRuntime('codex',undefined,ctx)).path,installed);
  await file(slot(codexHostLocalCache(root),'newer'));
  const original=await selectRuntime('codex',slot(root,'original'),ctx);
  assert.equal(original.path,installed);
  assert.ok(original.pathAliases.includes(slot(root,'original')));
  assert.ok(!original.pathAliases.includes(slot(root,'newer')));
  await assert.rejects(selectRuntime('codex',slot(root,'missing'),ctx),/指定的原生可执行文件不可用/);
});
