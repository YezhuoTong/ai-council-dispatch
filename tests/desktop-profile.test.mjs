import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveDesktopProfile } from '../src/main/desktop-profile.mjs';
import { PreviewServer } from '../src/main/preview.mjs';

function fixture() {
  const userHome=mkdtempSync(path.join(os.tmpdir(),'Dispatch profile '));
  const local=path.join(userHome,'Local'),homeData=path.join(local,'AI-Council-Dispatch');
  const packaged=path.join(local,'Packages','OpenAI.Codex_2p2nqsd0c76g0','LocalCache','Local','AI-Council-Dispatch');
  const config={userHome,homeData,platform:'win32'};
  const locator=path.join(userHome,'.ai-council-dispatch','location.json');
  return {config,local,homeData,packaged,locator,userHome};
}
function store(dir,contents) {
  mkdirSync(dir,{recursive:true});
  writeFileSync(path.join(dir,'dispatch.sqlite'),contents);
}

test('Explorer discovers the existing packaged profile and the shared location survives either launch context',()=>{
  const {config,homeData,packaged,locator,userHome}=fixture();
  store(packaged,'original');
  const first=resolveDesktopProfile(config);
  assert.equal(first.dir,realpathSync.native(packaged));
  assert.deepEqual(first.legacyDataDirs,[homeData]);
  assert.deepEqual(resolveDesktopProfile(config).legacyDataDirs,[homeData]);
  assert.equal(existsSync(homeData),false);
  assert.equal(JSON.parse(readFileSync(locator,'utf8')).path,first.dir);
  const fromHost=resolveDesktopProfile({...config,homeData:path.join(userHome,'other view','AI-Council-Dispatch')});
  assert.equal(first.dir,fromHost.dir);
  assert.equal(readFileSync(path.join(fromHost.dir,'dispatch.sqlite'),'utf8'),'original');
  store(homeData,'separate normal profile');
  assert.deepEqual(resolveDesktopProfile(config).legacyDataDirs,[]);
  const newPath=path.join(userHome,'chosen');mkdirSync(newPath);
  assert.equal(first.saveLocation(newPath),realpathSync.native(newPath));
  assert.equal(resolveDesktopProfile(config).dir,realpathSync.native(newPath));
  renameSync(newPath,newPath+'.removed');
  assert.throws(()=>resolveDesktopProfile(config),/已选.*不可用/);
  assert.equal(existsSync(newPath),false);
});

test('ordinary existing store or its old explicit pointer wins without modifying either store',()=>{
  const before=fixture();
  store(before.homeData,'plain');store(before.packaged,'packaged');
  assert.equal(resolveDesktopProfile(before.config).dir,realpathSync.native(before.homeData));
  for(const [p,content] of [[before.homeData,'plain'],[before.packaged,'packaged']])
    assert.equal(readFileSync(path.join(p,'dispatch.sqlite'),'utf8'),content);
  const after=fixture(),custom=path.join(after.userHome,'selected');
  store(after.homeData,'plain');store(after.packaged,'packaged');store(custom,'user choice');
  writeFileSync(path.join(after.homeData,'location.json'),JSON.stringify({path:custom}));
  assert.equal(resolveDesktopProfile(after.config).dir,realpathSync.native(custom));
});

test('legacy pointers and explicit isolated profiles never silently open a fresh store',()=>{
  const {config,userHome,homeData,packaged,locator}=fixture();
  mkdirSync(packaged,{recursive:true});
  const old=path.join(packaged,'location.json');
  writeFileSync(old,JSON.stringify({path:path.join(userHome,'missing')}));
  assert.throws(()=>resolveDesktopProfile(config),/已选.*不可用/);
  assert.equal(existsSync(locator),false);
  const isolated=path.join(userHome,'isolated');
  const profile=resolveDesktopProfile({...config,explicitData:isolated});
  assert.equal(profile.dir,realpathSync.native(isolated));
  assert.deepEqual(profile.legacyDataDirs,[]);
  assert.throws(()=>profile.saveLocation(homeData),/DISPATCH_DATA_DIR/);
  assert.equal(existsSync(locator),false);
  assert.throws(()=>resolveDesktopProfile({...config,explicitData:'relative-dir'}),/绝对路径/);
  writeFileSync(old,JSON.stringify({path:homeData}));
  assert.equal(resolveDesktopProfile(config).dir,realpathSync.native(packaged));
});

test('two first launches choose the same complete locator',async()=>{
  const {config,userHome,homeData,locator}=fixture();
  const other=path.join(userHome,'other','AI-Council-Dispatch');
  store(homeData,'first');store(other,'second');
  const moduleUrl=new URL('../src/main/desktop-profile.mjs',import.meta.url).href;
  const source='import {resolveDesktopProfile} from '+JSON.stringify(moduleUrl)+'; console.log(resolveDesktopProfile(JSON.parse(process.argv[1])).dir)';
  const run=promisify(execFile);
  const processes=await Promise.all([config,{...config,homeData:other}].map(input=>
    run(process.execPath,['--input-type=module','-e',source,JSON.stringify(input)],{windowsHide:true})));
  const actual=JSON.parse(readFileSync(locator,'utf8')).path;
  for(const child of processes) assert.equal(child.stdout.trim(),actual);
});

test('historical absolute paths are ignored when previewing registered content-addressed artifacts',async()=>{
  const {userHome}=fixture(),root=path.join(userHome,'artifacts');mkdirSync(root);
  const old=path.join(userHome,'different profile');
  const files=['summary.html','quotes.json','note.md'].map(name=>{
    const bytes=Buffer.from('data for '+name),sha256=createHash('sha256').update(bytes).digest('hex');
    writeFileSync(path.join(root,sha256+path.extname(name)),bytes);
    return {path:name,frozenPath:path.join(old,sha256+path.extname(name)),sha256,size:bytes.length,conversationId:'c',taskId:'t'};
  });
  const server=new PreviewServer(root);await server.start();
  try {
    const {url}=await server.inspect(files[0],files);
    assert.equal(await (await fetch(url)).text(),'data for summary.html');
    assert.equal(await (await fetch(new URL('quotes.json',url))).text(),'data for quotes.json');
    assert.equal((await server.inspect(files[2],files)).content,'data for note.md');
    writeFileSync(path.join(root,files[2].sha256+'.md'),'changed');
    assert.equal((await fetch(new URL('note.md',url))).status,404);
    await assert.rejects(server.inspect(files[2],files),/SHA-256/);
  } finally {server.close();}
});

test('the public build ignores a separate Dispatch locator and database',()=>{
  const {config,userHome,homeData,locator}=fixture();
  const old=path.join(userHome,'prior');
  store(old,'untouched');
  mkdirSync(path.dirname(locator),{recursive:true});
  const original=JSON.stringify({path:old});
  writeFileSync(locator,original);
  const target=homeData+'-OSS';
  const publicProfile=resolveDesktopProfile({...config,homeData:target});
  assert.equal(publicProfile.dir,realpathSync.native(target));
  assert.equal(existsSync(path.join(publicProfile.dir,'dispatch.sqlite')),false);
  assert.equal(readFileSync(locator,'utf8'),original);
  assert.equal(readFileSync(path.join(old,'dispatch.sqlite'),'utf8'),'untouched');
  const current=path.join(userHome,'.ai-council-dispatch-oss','location.json');
  assert.equal(JSON.parse(readFileSync(current,'utf8')).path,publicProfile.dir);
});
