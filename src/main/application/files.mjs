import { realpathSync, statSync, mkdirSync, openSync, closeSync, fstatSync, readSync, writeFileSync } from 'node:fs'
import { resolve, relative, isAbsolute, sep, extname, join } from 'node:path'
import { createHash } from 'node:crypto'

export function canonicalProject(input) {
  if(typeof input!=='string' || !isAbsolute(input)) throw Error('请选择本机项目的绝对路径')
  const project=realpathSync.native(input)
  if(!statSync(project).isDirectory()) throw Error('项目路径不是目录')
  return project
}
function inside(root,target) {
  const part=relative(root,target)
  return part==='' || (!isAbsolute(part) && part!=='..' && !part.startsWith('..'+sep))
}
export function overlaps(a,b) {return inside(a,b) || inside(b,a)}
export function reference(project,input) {
  if(typeof input!=='string' || !input || input.includes('\0')) throw Error('文件引用无效')
  const raw=resolve(project,input)
  if(!inside(project,raw) || /[:]/.test(relative(project,raw))) throw Error('文件必须位于已授权项目内')
  const file=realpathSync.native(raw)
  if(!inside(project,file) || !statSync(file).isFile()) throw Error('文件超出项目或不是普通文件')
  return {file,path:relative(project,file)}
}
export function freeze(project,refs,directory) {
  const files=[]
  let total=0
  for(const name of new Set(refs)) {
    const ref=reference(project,name)
    const fd=openSync(ref.file,'r')
    try {
      const st=fstatSync(fd)
      const current=statSync(reference(project,name).file)
      if(!st.isFile() || st.ino!==current.ino || st.dev!==current.dev) throw Error('文件引用已更改')
      total+=st.size
      if(total>32*1024*1024) throw Error('本次回执文件超过 32 MiB，请提交较小的交付文件')
      const bytes=Buffer.alloc(st.size)
      let offset=0
      while(offset<bytes.length) {
        const n=readSync(fd,bytes,offset,bytes.length-offset,offset)
        if(!n) throw Error('冻结期间文件被修改')
        offset+=n
      }
      const after=fstatSync(fd)
      if(after.size!==st.size || after.mtimeMs!==st.mtimeMs) throw Error('冻结期间文件被修改')
      const sha256=createHash('sha256').update(bytes).digest('hex')
      const extension=extname(ref.file).match(/^\.[a-z0-9]{1,12}$/i)?.[0]??''
      mkdirSync(directory,{recursive:true})
      const frozenPath=join(directory,sha256+extension)
      try {writeFileSync(frozenPath,bytes,{flag:'wx',mode:0o600})}
      catch(error) {if(error.code!=='EEXIST') throw error}
      files.push({path:ref.path,frozenPath,sha256,size:st.size})
    } finally {closeSync(fd)}
  }
  return files
}
