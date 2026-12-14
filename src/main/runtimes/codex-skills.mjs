import fs from 'node:fs/promises';
import path from 'node:path';

function key(file) {
  if(typeof file!=='string' || !path.isAbsolute(file)) return null;
  const normal=path.normalize(file).replace(/^\\\\\?\\/,'');
  return process.platform==='win32'?normal.toLowerCase():normal;
}

export async function planCodexSkills(rpc,candidates,cwd) {
  if(!candidates?.length)return [];
  const result=await rpc.request('skills/list',{cwds:[cwd],forceReload:true}).catch(()=>null);
  const byPath=new Map();
  for(const entry of result?.data || []) if(key(entry.cwd)===key(cwd)){
    for (const meta of entry.skills || []) if(meta.enabled && key(meta.path)) byPath.set(key(meta.path),meta);
  }
  const plans=[];
  for (const candidate of candidates) {
    const meta=byPath.get(key(candidate.source));
    const actual=meta?await fs.readFile(meta.path,'utf8').catch(()=>null):null;
    const native=!!meta && actual!==null && actual===candidate.body;
    plans.push({candidate,meta,native,reason:native?'skills/list 已启用，磁盘正文与批准快照一致':
      meta?'已发现，但磁盘正文与本轮快照不同':'当前项目的 skills/list 未列出此启用路径'});
  }
  return plans;
}

export async function codexSkillInput(prompt,plans) {
  const items=[],notices=[];
  let context='';
  for(const {candidate,meta,native,reason} of plans){
    const stillCurrent=native && (await fs.readFile(meta.path,'utf8').catch(()=>null))===candidate.body;
    if(stillCurrent) items.push({type:'skill',name:meta.name,path:meta.path});
    else if(native) context+='\n\n以下为本轮批准的技能文本快照：\n'+candidate.body;
    notices.push({id:candidate.id,name:meta?.name || candidate.name,source:candidate.source,mode:stillCurrent?'native':'context',
      reason:native&&!stillCurrent?'发送前文件发生变化，已使用批准的文本快照':reason});
  }
  const mentions=items.map(i=>'$'+i.name).join(' ');
  return {input:[{type:'text',text:(mentions?mentions+'\n':'')+prompt+context},...items],notices};
}
