import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { codexHostLocalCache } from './windows-appdata.mjs';

function directory(value, create=false) {
  if(typeof value!=='string' || !path.isAbsolute(value))
    throw Error('Dispatch 的数据目录必须为绝对路径');
  if(create) mkdirSync(value,{recursive:true});
  const info=statSync(value,{throwIfNoEntry:false});
  if(!info?.isDirectory()) throw Error('已选的 Dispatch 数据目录不可用，请恢复或重新连接该目录：'+value);
  // The packaged ChatGPT host can virtualize AppData. The native handle resolves
  // the backing directory that an ordinary process launched from Explorer sees.
  return realpathSync.native(value);
}

function readLocation(file) {
  let contents;
  try {contents=readFileSync(file,'utf8');}
  catch(error) {if(error.code==='ENOENT') return null; throw error;}
  let value;
  try {value=JSON.parse(contents)?.path;} catch { /* Report the locator needing repair. */ }
  if(typeof value!=='string' || !path.isAbsolute(value))
    throw Error('Dispatch 数据位置记录无法读取，请检查：'+file);
  return value;
}

function writeLocation(file,dir,first) {
  mkdirSync(path.dirname(file),{recursive:true});
  const temporary=file+'.'+randomUUID()+'.tmp';
  writeFileSync(temporary,JSON.stringify({path:dir}),{encoding:'utf8',flag:'wx',flush:true,mode:0o600});
  try {
    if(!first) {renameSync(temporary,file);return dir;}
    // Publish a complete file exclusively. A racing launcher reads the winner
    // before either profile is handed to Electron; no stale lock can block boots.
    try {linkSync(temporary,file);return dir;}
    catch(error) {
      if(error.code!=='EEXIST') throw error;
      return directory(readLocation(file));
    }
  } finally {
    try {unlinkSync(temporary);} catch(error) {if(error.code!=='ENOENT') throw error;}
  }
}

function existingProfile(root,logicalRoot=root) {
  const value=readLocation(path.join(root,'location.json'));
  if(value) {
    // Older versions could write the virtualized default path back into their
    // own locator when the user explicitly switched back to the default.
    if(path.relative(logicalRoot,value)==='' && !statSync(value,{throwIfNoEntry:false})) return directory(root);
    return directory(value);
  }
  if(['dispatch.sqlite','catalog.sqlite'].some(file=>statSync(path.join(root,file),{throwIfNoEntry:false})?.isFile()))
    return directory(root);
  return null;
}

function legacyDraftDirs(dir,local,packageLocal) {
  // AppData virtualization kept localStorage inside this physical profile, but
  // the renderer used the logical path as part of each project/conversation key.
  if(!statSync(packageLocal,{throwIfNoEntry:false})?.isDirectory()) return [];
  const relative=path.relative(realpathSync.native(packageLocal),dir);
  if(!relative || path.isAbsolute(relative) || relative==='..' || relative.startsWith('..'+path.sep)) return [];
  const logical=path.join(local,relative);
  if(logical===dir) return [];
  const physical=statSync(logical,{throwIfNoEntry:false});
  if(physical && (!physical.isDirectory() || path.relative(dir,realpathSync.native(logical))!=='')) return [];
  return [logical];
}

export function resolveDesktopProfile({homeData,explicitData,userHome,platform=process.platform}) {
  if(explicitData) return {dir:directory(explicitData,true),legacyDataDirs:[],saveLocation(){
    throw Error('当前数据目录由 DISPATCH_DATA_DIR 指定');
  }};
  if(platform!=='win32') {
    const file=path.join(homeData,'location.json'), selected=readLocation(file);
    return {dir:selected?directory(selected):directory(homeData,true),legacyDataDirs:[],
      saveLocation:target=>writeLocation(file,directory(target),false)};
  }
  const file=path.join(userHome,'.'+path.basename(homeData).toLowerCase(),'location.json');
  const selected=readLocation(file);
  const saveLocation=target=>writeLocation(file,directory(target),false);
  const local=path.dirname(homeData), packageLocal=codexHostLocalCache(local);
  const packaged=path.join(packageLocal,path.basename(homeData));
  const dir=selected ? directory(selected) : writeLocation(file,
    existingProfile(homeData) ?? existingProfile(packaged,homeData) ?? directory(homeData,true),true);
  return {dir,legacyDataDirs:legacyDraftDirs(dir,local,packageLocal),saveLocation};
}
