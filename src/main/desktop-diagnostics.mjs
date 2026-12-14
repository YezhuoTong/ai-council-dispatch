import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

// Keep only process lifecycle metadata. Exception messages may contain prompts,
// project paths or provider responses, so retain codes and source lines instead.
export function desktopDiagnostics(directory) {
  const file=path.join(directory,'diagnostics','desktop.jsonl');
  function record(event,fields={}) {
    try {
      mkdirSync(path.dirname(file),{recursive:true});
      if(existsSync(file) && statSync(file).size>=128*1024) renameSync(file,file+'.previous');
      appendFileSync(file,JSON.stringify({time:new Date().toISOString(),pid:process.pid,event,...fields})+'\n');
    } catch { /* A logging failure must never prevent startup or recovery. */ }
  }
  function error(event,issue) {
    const stack=String(issue?.stack||'').split('\n').slice(1)
      .map(line=>line.match(/[/\\]([\w.-]+\.(?:mjs|cjs|js):\d+:\d+)\)?$/)?.[1]).filter(Boolean).slice(0,5);
    record(event,{type:['Error','TypeError','RangeError','SyntaxError'].includes(issue?.name)?issue.name:'Error',
      code:typeof issue?.code==='string' && /^[A-Z][A-Z_\d]{1,63}$/.test(issue.code)?issue.code:undefined,stack});
  }
  return {file,record,error};
}
