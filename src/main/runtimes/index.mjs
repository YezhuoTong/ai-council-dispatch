import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { inspectCommand } from './transport.mjs';
import { inspectCodex, openCodex } from './codex.mjs';
import { inspectAgy, openAgy } from './antigravity.mjs';
import { inspectClaude, openClaude } from './claude.mjs';
import { codexHostLocalCache, packagedRuntimeTwin } from '../windows-appdata.mjs';

const providers={codex:{name:'Codex',file:'codex',inspect:inspectCodex,open:openCodex},
  antigravity:{name:'Antigravity',file:'agy',inspect:inspectAgy,open:openAgy},
  claude:{name:'Claude Code',file:'claude',inspect:inspectClaude,open:openClaude}};
async function physicalExecutable(id,file,win,localAppData) {
  if(!path.isAbsolute(file) || (win && !file.toLowerCase().endsWith('.exe'))) return null;
  try {
    let stat;
    try {stat=await fs.stat(file);}
    catch(error) {
      if(!win || !['ENOENT','ENOTDIR'].includes(error.code)) return null;
      file=packagedRuntimeTwin(id,file,localAppData);
      if(!file)return null;
      stat=await fs.stat(file);
    }
    return stat.isFile()?await fs.realpath(file):null;
  } catch {return null;}
}
export async function selectRuntime(id,explicit,{win=process.platform==='win32',localAppData=process.env.LOCALAPPDATA,
  searchPath=process.env.PATH || '',home=os.homedir(),firstOnly=false}={}) {
  if(!providers[id]) throw new Error('未识别的运行时');
  const file=providers[id].file+(win?'.exe':'');
  const dirs=searchPath.split(path.delimiter).filter(Boolean);
  const paths=[];
  if(explicit) paths.push(explicit);
  if(win && localAppData && id==='codex'){
    const logical=path.join(localAppData,'OpenAI','Codex','bin');
    for (const root of [logical,path.join(codexHostLocalCache(localAppData),'OpenAI','Codex','bin')]) {
      const installed=await Promise.all((await fs.readdir(root).catch(()=>[])).map(async dir=>{
        const binary=path.join(root,dir,file);
        return {binary,dir,mtime:(await fs.stat(binary).catch(()=>null))?.mtimeMs || 0};
      }));
      for(const row of installed.filter(x=>x.mtime).sort((a,b)=>b.mtime-a.mtime)) {
        paths.push(path.join(logical,row.dir,file),row.binary);
      }
    }
  }
  for(const dir of dirs){
    if(win && id==='codex'){
      const target=process.arch==='arm64'?'aarch64':'x86_64';
      const vendor=path.join(dir,'node_modules','@openai','codex','node_modules','@openai','codex-win32-'+process.arch,'vendor',target+'-pc-windows-msvc');
      paths.push(path.join(vendor,'bin',file),path.join(vendor,'codex',file));
    }
    paths.push(path.join(dir,file));
  }
  if (win && localAppData && id==='antigravity') paths.push(path.join(localAppData,'agy','bin',file));
  paths.push(path.join(home,'.local','bin',file));
  const list=[];
  const aliases=new Set();
  for(const candidate of new Set(paths)) {
    const resolved=await physicalExecutable(id,candidate,win,localAppData);
    if(!resolved) {
      if(candidate===explicit)throw new Error('设置中指定的原生可执行文件不可用：'+explicit);
      continue;
    }
    if(!list.includes(resolved))list.push(resolved);
    if(resolved===list[0])aliases.add(candidate);
    if(firstOnly)break;
  }
  if(!list.length)throw new Error('未找到官方 '+providers[id].file+' 程序');
  return {path:list[0],alternatives:list,pathAliases:[...aliases]};
}
export async function discover(settings={}) {
  return Promise.all(Object.entries(providers).map(async([id,p])=>{
    const info={id,name:p.name,available:false,path:null,version:null,models:[],capabilities:{},alternatives:[],auth:'unknown',reason:null};
    try {
      Object.assign(info,await selectRuntime(id,settings.paths?.[id]));
      info.version=await inspectCommand(info.path,['--version']);
      Object.assign(info,await p.inspect(info.path,info.version));
    } catch(e) {info.reason=e.message;}
    return info;
  }));
}
// Share concurrent checks. A path edit during startup invalidates the whole probe,
// so the previous executable can never publish its capabilities for the new path.
export function runtimeDetector({settings, publish, stopped, probe=discover}) {
  let pending;
  async function check() {
    while(!stopped()) {
      const current=settings();
      const paths=JSON.stringify(current.paths);
      const result=await probe(current);
      if(stopped()) break;
      if(paths!==JSON.stringify(settings().paths)) continue;
      publish(result);
      return result;
    }
    return [];
  }
  return () => pending ??= check().finally(()=>{pending=undefined;});
}

// agy may auto-update in place after discovery. Check only the executable
// this request can use, before creating a manager task or delegating work.
// The provider still verifies the actual ACP process and enforces access.
export function runtimePreflight({settings,detected,detect,select=selectRuntime,inspect=inspectCommand}) {
  const pending=new Map();
  const requestedPath=()=>settings().paths?.antigravity;
  const agy=rows=>rows?.find(row=>row.id==='antigravity');
  async function check(requested) {
    const {path:file}=await select('antigravity',requested,{firstOnly:true});
    if(!file)throw Error('未找到 Antigravity 程序，请重新检测运行时');
    let version;
    try { version=await inspect(file,['--version']); }
    catch(error) { throw Error('无法核对 Antigravity 版本，请重新检测运行时。'+error.message); }
    if(typeof version!=='string' || !version.trim())throw Error('未读取到 Antigravity 版本，请重新检测运行时');

    const matches=info=>info?.path===file && info.version===version;
    const verifyPath=()=>{
      const current=requestedPath();
      // Initial auto-discovery may publish this exact physical path.
      if(current!==requested && current!==file)throw Error('检测期间 Antigravity 路径已更改，请重新派工');
    };
    verifyPath();
    if(!matches(agy(detected()))) {
      const refreshed=agy(await detect());
      if(!refreshed?.available)throw Error(refreshed?.reason || 'Antigravity 检测未完成，请重新检测运行时');
      if(!matches(refreshed))throw Error('检测期间 Antigravity 程序或版本再次变化，请重新检测运行时');
      verifyPath();
    }
    // checkRole reads the published cache. Never trust a stale cache after
    // shutdown, failed publication, or a concurrent settings edit.
    const published=agy(detected());
    if(!matches(published) || !published.available)
      throw Error(published?.reason || 'Antigravity 检测结果已失效，请重新检测运行时');
  }
  return async roles=>{
    if(!roles.some(role=>role?.runtime==='antigravity' && role.enabled!==false))return;
    const requested=requestedPath();
    // Only overlap shares a version probe. Later sends must see new updates.
    if(!pending.has(requested))pending.set(requested,check(requested).finally(()=>pending.delete(requested)));
    return pending.get(requested);
  };
}

export async function openRuntime(options) {
  if(!['workspace-write','read-only'].includes(options.access) || !path.isAbsolute(options.cwd)) throw new Error('需要项目绝对路径和明确访问范围');
  const {path:executable}=await selectRuntime(options.runtime,options.executable);
  const version=await inspectCommand(executable,['--version']);
  return providers[options.runtime].open({...options,executable,version});
}
