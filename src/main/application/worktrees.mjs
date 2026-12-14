import { spawn } from 'node:child_process'
import { join, relative } from 'node:path'
import { mkdir, writeFile, realpath } from 'node:fs/promises'

// Avoid repository hooks, a pager or credential prompts in infrastructure operations.
function git(cwd,args,input) {
  return new Promise((resolve,reject)=>{
    const env={...process.env,GIT_TERMINAL_PROMPT:'0'}
    for(const key of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key]
    const proc=spawn('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','--no-pager',...args],{
      cwd,windowsHide:true,shell:false,env,stdio:'pipe'
    })
    const output=[],err=[]
    let length=0,diagnostic=0
    const timer=setTimeout(()=>proc.kill(),45000)
    proc.on('error',error=>{clearTimeout(timer);reject(error)})
    proc.stdout.on('data',part=>{length+=part.length;if(length>40*1024*1024)proc.kill();else output.push(part)})
    proc.stderr.on('data',part=>{if(diagnostic<4096)err.push(part);diagnostic+=part.length})
    proc.on('close',code=>{
      clearTimeout(timer)
      if(code===0 && length<=40*1024*1024)resolve(Buffer.concat(output))
      else reject(Error((Buffer.concat(err).toString('utf8').trim() || 'Git 无法完成此操作').slice(0,1200)))
    })
    proc.stdin.on('error',()=>{})
    proc.stdin.end(input)
  })
}
const str=buffer=>buffer.toString('utf8').trim()
export async function baseline(project,children) {
  const top=await realpath(str(await git(project,['rev-parse','--show-toplevel'])))
  if(relative(project,top)) throw Error('项目是仓库的子目录')
  if((await git(project,['status','--porcelain=v1','--untracked-files=all'])).length) throw Error('项目有尚未提交的文件')
  const commit=str(await git(project,['rev-parse','--verify','HEAD^{commit}']))
  for(const child of children) for(const ref of child.spec.input_refs??[]) {
    await git(project,['--literal-pathspecs','ls-files','--error-unmatch','--',ref])
  }
  return commit
}
export async function allocate(project,commit,taskId,storage) {
  const parent=join(storage,'worktrees')
  await mkdir(parent,{recursive:true})
  const target=join(parent,taskId)
  await git(project,['worktree','add','--detach',target,commit])
  return realpath(target)
}
export async function integrate(work,storage,cancelled) {
  // Keep the detached worktree and its patch for review, including failures.
  await git(work.cwd,['add','-A','--','.'])
  const patch=await git(work.cwd,['diff','--cached','--binary','--full-index','--no-ext-diff','--no-textconv',work.baseline,'--'])
  const patchDir=join(storage,'patches')
  await mkdir(patchDir,{recursive:true})
  const patchPath=join(patchDir,work.taskId+'.patch')
  await writeFile(patchPath,patch)
  const stats=str(await git(work.cwd,['diff','--cached','--stat',work.baseline,'--']))
  if(!patch.length)return {patchPath,stats,changed:false}
  const head=str(await git(work.source,['rev-parse','--verify','HEAD^{commit}']))
  if(head!==work.baseline) throw Error('基线提交已变化。补丁保留在 '+patchPath)
  if(cancelled()) throw Error('已停止，补丁保留在 '+patchPath)
  try {
    await git(work.source,['apply','--check','--binary','--whitespace=nowarn','-'],patch)
    if(cancelled()) throw Error('已停止')
    await git(work.source,['apply','--binary','--whitespace=nowarn','-'],patch)
  } catch(error) {
    throw Error('补丁未能整合，保留工作树和补丁 '+patchPath+'。'+error.message)
  }
  return {patchPath,stats,changed:true}
}
