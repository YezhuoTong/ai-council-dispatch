import { existsSync, lstatSync, opendirSync, readFileSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { reference } from './files.mjs'

// This catalog only hands off path names. Native readers keep their own access policy.
const excluded = new Set(('node_modules vendor bower_components dist build out target coverage bin obj __pycache__ venv '+
  'cache caches logs tmp temp backup backups system32 windows appdata $recycle.bin').split(' '))
const secretName=/(?:^|[\s._-])(?:secrets?|credentials?|passwords?|passwd|tokens?|private[-_ ]?keys?|api[-_ ]?keys?|access[-_ ]?keys?|client[-_ ]?secrets?|service[-_ ]?accounts?|id_(?:rsa|dsa|ecdsa|ed25519)|keychain|keystore|auth[-_ ]?store)(?:$|[\s._-])/i
const privateExtension=/\.(?:pem|pfx|p12|p7b|key|jks|keystore|kdbx|sqlite[0-9]?|db|bak|log|lnk|sys|dll|exe|msi)$/i
const sourceExtension=/\.(?:md|mdx|txt|rst|csv|tsv|json|jsonl|ya?ml|toml|xml|sql|html?|css|scss|less|js|jsx|mjs|cjs|ts|tsx|vue|svelte|py|rs|go|java|kt|cs|cpp|hpp|c|h|rb|php|swift|dart|sh|ps1)$/i
const lower=s=>s.normalize('NFC').toLowerCase()
const portable=s=>s.split(path.sep).join('/')
const key=s=>process.platform==='win32'?lower(s):s
const ordered=(a,b)=>a<b?-1:a>b?1:0
const maxAuto=8,maxListed=32,maxVisited=2048,maxDepth=5

function excludedPart(name) {
  const n=lower(name)
  const words=n===name?n:name.replace(/([a-z])([A-Z])/g,'$1-$2').toLowerCase()
  return n.startsWith('.') || n.startsWith('$') || excluded.has(n) || n==='system volume information' ||
    /^(desktop\.ini|thumbs\.db|ntuser\..*|env(?:ironment)?(?:[._-].*)?|oauth(?:[._-].*)?)$/i.test(n) ||
    /[\x00-\x1f\x7f:]/.test(name) || secretName.test(words) || privateExtension.test(n) ||
    /(?:密钥|密码|凭据|令牌)/.test(name)
}

// For directories without Git, honor common local ignore patterns too.
// Unknown/oversized policies close that subtree; negation never re-exposes a secret.
function ignoreRules(dir,git) {
  const rules=[]
  for(const name of ['.gitignore','.ignore','.rgignore']) {
    const file=path.join(dir,name)
    if(!existsSync(file))continue
    try {
      const st=lstatSync(file)
      if(!st.isFile() || st.isSymbolicLink() || st.size>65536)return null
      for(let pattern of readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)) {
        pattern=pattern.trimEnd()
        if(!pattern || pattern.startsWith('#') || pattern.startsWith('!'))continue
        if(pattern.length>256 || rules.length>=256 || /[\\\[\]{}()]/.test(pattern)) {
          if(git && name==='.gitignore')continue // Git performs the authoritative check before delivery.
          return null
        }
        const anchored=pattern.startsWith('/') || pattern.replace(/\/$/,'').includes('/')
        pattern=pattern.replace(/^\/|\/$/g,'')
        if(pattern)rules.push({pattern,anchored})
      }
    } catch {return null}
  }
  return rules
}
function gitRootNearby(dir) {
  for(let parent=dir;;parent=path.dirname(parent)) {
    if(existsSync(path.join(parent,'.git')))return true
    if(parent===path.dirname(parent))return false
  }
}
export class ProjectInputs {
  constructor(cwd) {
    this.cwd=cwd
    this.rules=new Map()
    this.git=gitRootNearby(cwd)
  }
  permitted(parent,name,filePath) {
    if(excludedPart(name))return false
    for(let dir=parent;;dir=path.dirname(dir)) {
      if(!this.rules.has(dir))this.rules.set(dir,ignoreRules(dir,this.git))
      const rules=this.rules.get(dir)
      if(!rules)return false
      const rel=portable(path.relative(dir,filePath))
      if(rules.some(({pattern,anchored})=>path.posix.matchesGlob(anchored?rel:name,pattern)))return false
      if(dir===this.cwd)break
    }
    return true
  }
  inspect(input) {
    if(typeof input!=='string' || !input || input.length>3000 || input.includes('\0'))throw Error('项目输入引用无效')
    const file=path.resolve(this.cwd,input),name=portable(path.relative(this.cwd,file))
    if(!name || name==='..' || name.startsWith('../') || path.isAbsolute(name))throw Error('输入文件必须位于已授权项目内')
    let parent=this.cwd,st
    for(const part of name.split('/')) {
      const next=path.join(parent,part)
      if(!this.permitted(parent,part,next))throw Error('输入文件属于排除范围')
      st=lstatSync(next)
      if(st.isSymbolicLink() || (next!==file && !st.isDirectory()))throw Error('输入文件路径包含链接或无效目录')
      parent=next
    }
    if(!st?.isFile() || st.nlink!==1 || path.relative(this.cwd,realpathSync.native(file))!==path.relative(this.cwd,file))throw Error('输入文件不是独立的项目普通文件')
    return {path:name,size:st.size}
  }
  visible(entries) {
    if(!this.git || !entries.length)return entries
    // Include tracked files in the ignore check. Use NUL-delimited input, never a shell or pathspec interpolation.
    const env={...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'}
    for(const name of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_LITERAL_PATHSPECS','GIT_GLOB_PATHSPECS','GIT_NOGLOB_PATHSPECS'])delete env[name]
    const scan=spawnSync('git',['check-ignore','--no-index','-z','--stdin'],{cwd:this.cwd,env,windowsHide:true,
      encoding:'utf8',input:entries.map(f=>'./'+f.path).join('\0')+'\0',maxBuffer:1024*1024,timeout:2500})
    if(scan.error || (scan.status!==0 && scan.status!==1))throw Error('无法核对项目的 Git 忽略规则')
    const ignored=new Set(scan.stdout.split('\0').map(p=>key(p.replace(/^\.\//,''))))
    return entries.filter(f=>!ignored.has(key(f.path)))
  }
  explicit(refs) {
    const files=refs.map(ref=>this.inspect(ref))
    const visible=this.visible(files)
    if(visible.length!==files.length)throw Error('输入文件被项目的 Git 规则排除')
    return visible.map(f=>f.path)
  }
  // A file picked by the user keeps the existing project-local attachment policy,
  // including images, ignored files or personal filenames deliberately supplied.
  handoff(refs,attachments) {
    const trusted=new Set(attachments.map(p=>key(portable(path.relative(this.cwd,path.resolve(this.cwd,p))))))
    const isTrusted=p=>trusted.has(key(portable(path.relative(this.cwd,path.resolve(this.cwd,p)))))
    const ordinary=this.explicit(refs.filter(p=>!isTrusted(p)))
    let i=0
    return refs.map(p=>isTrusted(p)?portable(reference(this.cwd,p).path):ordinary[i++])
  }
  scan() {
    const files=[],queue=[{dir:this.cwd,depth:0}]
    let visited=0,truncated=false
    for(let n=0;n<queue.length;n++) {
      const {dir,depth}=queue[n]
      if(visited>=maxVisited){truncated=true;break}
      // Recheck the directory immediately before enumeration, including junction aliases.
      let handle
      try {
        if(key(realpathSync.native(dir))!==key(dir))continue
        handle=opendirSync(dir)
        const subdirs=[]
        for(let ent;(ent=handle.readSync());) {
          if(++visited>maxVisited){truncated=true;break}
          const file=path.join(dir,ent.name)
          if(!this.permitted(dir,ent.name,file) || ent.isSymbolicLink())continue
          if(ent.isDirectory()) {
            if(depth<maxDepth)subdirs.push(file)
            else truncated=true
          } else if(ent.isFile() && sourceExtension.test(ent.name) && !/(?:\.min\.(?:js|css)|(?:^|[-.])lock\.json)$/i.test(ent.name)) {
            try {const candidate=this.inspect(file);if(candidate.size<=1024*1024)files.push(candidate)} catch {}
          }
        }
        for(const sub of subdirs.sort(ordered))queue.push({dir:sub,depth:depth+1})
      } catch {truncated=true} finally {handle?.closeSync()}
    }
    return {files:this.visible(files).sort((a,b)=>ordered(a.path,b.path)),truncated}
  }
}

const fileMention=/\.[a-z][a-z0-9]{0,8}(?:[\s。；，、"'\x60）)\]\p{Script=Han}]|$)/iu
const localIntent=/(?:本地|项目|仓库|目录|工作区|附件|现有(?:的)?(?:界面|页面|代码|数据|实现)|\b(?:repo(?:sitory)?|workspace|codebase|project files?|local files?)\b)/i
const action=/(?:读|查|看|制作|实现|修复|改[进动善]|修改|审[查阅]|对照|核[查对]|参考|对比|设计|构建|优化|分析|\b(?:read|inspect|review|build|fix|implement|compare|analy[sz]e)\b)/i
const kinds=[
  {intent:/样例|样本|数据|字段|表格|行情|\b(?:data|samples?|fixtures?|datasets?|records?|schema)\b/i,ext:/\.(?:jsonl?|csv|tsv|sql)$/i,label:'数据文件'},
  {intent:/页面|界面|前端|交互|页面布局|\b(?:ui|page|frontend|layout|interface design)\b/i,ext:/\.(?:html?|jsx|tsx|vue|svelte|css|scss)$/i,label:'界面文件'},
  {intent:/接口|服务|路由|后端|程序入口|\b(?:api|server|backend|endpoint|route)\b/i,ext:/\.(?:mjs|cjs|js|ts|py|go|rs|java|cs|rb|php)$/i,label:'服务文件'},
  {intent:/文档|说明|需求|规格|\b(?:docs?|readme|brief|specification|requirements?)\b/i,ext:/\.(?:md|mdx|rst|txt)$/i,label:'说明文档'},
]
function matched(name,text) {
  const corpus=lower(text).replaceAll('\\','/'),base=lower(path.posix.basename(name))
  // Match a whole basename or project-relative path, never a suffix of a
  // different directory. An explicit ./ prefix only applies to the full path.
  const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  const pattern='(?:\\./)?'+escape(lower(name))+(name.includes('/')?'|'+escape(base):'')
  return new RegExp('(?:^|[^a-z0-9_./-])(?:'+pattern+')(?=$|[^a-z0-9_.-])','i').test(corpus)
}
function plausible(text,project) {
  const name=lower(path.basename(project))
  return fileMention.test(text) || localIntent.test(text) || (name.length>=4 && lower(text).includes(name)) ||
    (action.test(text) && kinds.some(k=>k.intent.test(text)))
}
function ranking(name,text) {
  if(matched(name,text))return {score:100,reason:'任务提及文件名'}
  const stem=path.posix.basename(name,path.posix.extname(name))
  const tokens=lower(stem).split(/[\s._-]+/).filter(t=>t.length>=3)
  if(tokens.some(t=>lower(text).includes(t)))return {score:75,reason:'任务与文件名匹配'}
  const kind=kinds.find(k=>k.intent.test(text) && k.ext.test(name))
  if(!kind)return null
  if(/(?:^|\/)(?:package|tsconfig|jsconfig|composer|eslint|prettier)(?:\.|$)/i.test(name))return null
  const common=/^(?:index|app|main|server|routes?|data|samples?|fixtures?|schema|readme)$/i.test(stem)
  return {score:common?55:35,reason:kind.label}
}
export function listProjectInputs(cwd,query='') {
  const {files,truncated}=new ProjectInputs(cwd).scan()
  const normalized=lower(query).trim().replaceAll('\\','/')
  const matches=files.map(f=>({...f,rank:query?ranking(f.path,query):null})).filter(f=>!query || lower(f.path).includes(normalized) || f.rank)
    .sort((a,b)=>(b.rank?.score??0)-(a.rank?.score??0) || ordered(a.path,b.path))
  return {files:matches.slice(0,maxListed).map(({path,size})=>({path,size})),truncated:truncated || matches.length>maxListed}
}
export function selectProjectInputs({cwd,task,background='',attachments=[],selected=[],observed=[],inherited=[]}) {
  const catalog=new ProjectInputs(cwd),refs=new Map()
  function add(name,source,reason) {
    const id=key(name)
    if(!refs.has(id))refs.set(id,{path:name,source,reason})
  }
  const declared=catalog.handoff([...attachments,...selected],attachments)
  declared.forEach((name,i)=>add(name,i<attachments.length?'attachment':'selected',i<attachments.length?'用户附件':'父职位选择'))
  if(refs.size>64 || [...refs.values()].reduce((n,f)=>n+f.path.length,0)>16000)throw Error('已选文件路径过多，请缩小此次派工的选择范围')
  const optional=[]
  for(const [list,source,reason] of [[observed,'observed_read','本任务原生工具已读取'],[inherited,'inherited','上级任务的项目材料']]) {
    for(const input of list.slice(0,32)) {
      try {optional.push({...catalog.inspect(input),source,reason})} catch {}
    }
  }
  const local=plausible(task,cwd) || plausible(background,cwd)
  const only=/(?:只|仅)(?:使用|用|选择|选|基于|参考|读取|看)|(?:只|仅)读\s*(?:附件|此文件|这个文件|这份|指定文件|[\w./-]+\.[a-z0-9]+)|\b(?:use|read|refer to|consider)\s+(?:only|solely|exclusively)\b/i.test(task)
  const ranked=[]
  if(local) {
    // Discovery is supplemental. Failure to establish the ignore policy
    // suppresses suggestions while preserving user-authorized attachments.
    let files=[]
    try {files=catalog.scan().files} catch {}
    for(const file of files) {
      const own=ranking(file.path,task)
      const context=ranking(file.path,background)
      const rank=own || context
      if(rank)ranked.push({...file,...rank,own:!!own})
    }
    ranked.sort((a,b)=>b.score-a.score || Number(b.own)-Number(a.own) || a.path.length-b.path.length || ordered(a.path,b.path))
  }
  let auto=0
  const addAuto=(item,source,reason)=>{
    if(auto<maxAuto && !refs.has(key(item.path))) {add(item.path,source,reason);auto++}
  }
  for(const item of ranked.filter(r=>r.score===100 && (r.own || (!selected.length && !only))))addAuto(item,'mentioned',item.reason)
  // If the user narrowed the request to named files or attachments, a missing
  // match is not permission to substitute a different project file.
  if(only && (fileMention.test(task) || /附件|\battachments?\b/i.test(task)))return [...refs.values()]
  let safe=[]
  try {safe=catalog.visible(optional)} catch {}
  for(const item of safe) {
    if(item.source==='observed_read' && local && !only && (!selected.length || ranked.some(r=>r.path===item.path && r.own)))addAuto(item,item.source,item.reason)
  }
  if(!refs.size && local)for(const item of safe.filter(r=>r.source==='inherited'))addAuto(item,item.source,item.reason)
  // Cover distinct requested material types. A named dataset does not stand in
  // for the existing interface. Do not pack every file with the same extension.
  if(local && (!only || !refs.size)) {
    const context=task+'\n'+background
    for(const kind of kinds) {
      if(!kind.intent.test(context) || [...refs.values()].some(f=>kind.ext.test(f.path)))continue
      const item=ranked.find(r=>kind.ext.test(r.path))
      if(item)addAuto(item,'project_match',kind.label)
    }
    if(!refs.size) {
      const best=ranked[0]
      if(best)addAuto(best,'project_match',best.reason)
    }
  }
  return [...refs.values()]
}
