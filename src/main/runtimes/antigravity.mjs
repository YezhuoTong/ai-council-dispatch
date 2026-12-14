import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Rpc, inspectCommand } from './transport.mjs';
import { providerFailure } from './errors.mjs';
import { dispatchToolNames } from './dispatch-tool-names.mjs';
import { acpReadPaths } from './read-paths.mjs';

const clientInfo={name:'ai-council-dispatch',version:'0.1.0'};
const verifiedReadOnlyVersions=new Set(['1.5.26','1.5.27','1.5.28','1.5.29','1.5.30']);
const verifiedWriteVersions=new Set(['1.5.26']);
const launchArgs=['acp','--sandbox','--disable-telemetry','--include-default-customizations=false'];
const configOptions = (session, category) => session.configOptions?.find(o => o.category===category || o.id===category);
const values = option => (option?.options || []).flatMap(o=>o.options || [o]);
const capabilities=(hello,version)=>({discoverModels:true,stream:true,tools:true,approvals:true,cancel:true,steer:false,resume:!!(hello.agentCapabilities?.loadSession || hello.agentCapabilities?.sessionCapabilities?.resume),compact:false,usage:verifiedReadOnlyVersions.has(version),nativeSkills:false,readOnly:verifiedReadOnlyVersions.has(version),workspaceWrite:verifiedWriteVersions.has(version)});
async function initialize(rpc,version) {
  const hello=await rpc.request('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo});
  if(hello.protocolVersion!==1) throw new Error('暂不支持 ACP '+hello.protocolVersion);
  // The official updater can replace agy between --version and spawning ACP.
  // Never apply one release's permission checks to a different process.
  if(!hello.agentInfo?.version || hello.agentInfo.version!==version)
    throw new Error('Antigravity 版本核对失败，请重新检测运行时后再派工');
  return hello;
}

export async function inspectAgy(executable,version,connect=(...args)=>new Rpc(...args),run=inspectCommand) {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'dispatch-acp-discovery-'));
  const rpc=connect(executable,launchArgs,{cwd});
  try {
    const hello=await initialize(rpc,version);
    const caps=capabilities(hello,version);
    const session=await rpc.request('session/new',{cwd,mcpServers:[]},45000);
    const model=configOptions(session,'model'),effort=configOptions(session,'thought_level');
    const models=model?values(model).map(m=>({id:m.value,name:m.name,default:m.value===model.currentValue,efforts:values(effort).map(e=>e.value)})) :
      (session.models?.availableModels || []).map(m=>({id:m.modelId,name:m.name,default:m.modelId===session.models.currentModelId}));
    if (hello.agentCapabilities?.sessionCapabilities?.close) await rpc.request('session/close',{sessionId:session.sessionId}).catch(()=>{});
    let quota=null;
    try {
      const report=JSON.parse(await run(executable,['usage','--json']));
      const windows=(report.command?.data?.groups || []).flatMap(group=>(group.buckets || [])
        .filter(b=>Number.isFinite(b.remaining_fraction)).map(b=>({name:group.name+' · '+b.window,
          remainingPercent:b.remaining_fraction*100,minutes:null,resetAt:b.reset_time || null})));
      if(windows.length) quota={source:'agy usage --json',updatedAt:new Date().toISOString(),windows};
    } catch { /* Older versions/accounts may omit structured quota buckets. */ }
    return {available:caps.readOnly,auth:'authenticated',models,capabilities:caps,quota,reason:caps.readOnly?null:
      'Antigravity '+version+' 尚未通过只读验证。请临时改用其他已验证的只读职位。'};
  } catch(error) {
    if (error.code===-32000 || /authentication required/i.test(error.message)) return {available:false,auth:'unauthenticated',models:[],reason:'请运行所选 agy acp --login 完成 Google 登录'};
    throw error;
  } finally { await rpc.close(); await fs.rmdir(cwd).catch(()=>{}); }
}

async function safeLocation(cwd,location) {
  if(typeof location!=='string' || !path.isAbsolute(location)) return false;
  const canonical=await fs.realpath(cwd);
  let actual=path.normalize(location);
  for (;;) {
    try {actual=await fs.realpath(actual);break;}
    catch(error) {if(error.code!=='ENOENT') return false; const parent=path.dirname(actual); if(parent===actual)return false; actual=parent;}
  }
  const relative=path.relative(canonical,actual);
  return !path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep);
}

async function strictProfile(access) {
  // agy requires a relative --app-data-dir under its provider-owned .gemini.
  // --cli_dir_name is then resolved *inside* that folder. Each access level
  // has an immutable profile. The user's ordinary CLI settings stay untouched.
  const name='ai-council-dispatch-v1-'+access;
  const folder=path.join(os.homedir(),'.gemini',name,'settings');
  await fs.mkdir(folder,{recursive:true});
  const file=path.join(folder,'settings.json');
  const permissions={deny:['execute_url(*)','read_url(*)','unsandboxed(*)','command(*)'],ask:['mcp(*)']};
  if(access==='read-only') permissions.deny.push('write_file(*)');
  const content=JSON.stringify({toolPermission:'strict',permissions});
  const pending=path.join(folder,randomUUID()+'.tmp');
  await fs.writeFile(pending,content,{flag:'wx',mode:0o600});
  try {await fs.link(pending,file);}
  catch(error) {if(error.code!=='EEXIST') throw error;}
  finally {await fs.unlink(pending);}
  const existing=await fs.readFile(file,'utf8');
  if(existing !== content) throw new Error('Dispatch 专用 Antigravity 严格权限配置已变化，请检查 '+file);
  return ['--app-data-dir',name,'--cli_dir_name','settings'];
}

export async function configureAgySession(rpc,sessionId,session,{model,effort}) {
  let response=session;
  let observed=configOptions(session,'model')?.currentValue || session.models?.currentModelId || null;
  for (const [category,value] of [['model',model],['thought_level',effort]]) {
    if(!value) continue;
    const opt=configOptions(response,category) || configOptions(session,category);
    if(!opt || !values(opt).some(item=>item.value===value)) throw new Error('ACP 当前会话没有此选项 '+value);
    if(opt.currentValue===value) continue;
    response=await rpc.request('session/set_config_option',{sessionId,configId:opt.id,value}) ?? {};
    // A model switch needs a fresh confirmation. An effort-only delta may omit
    // the model, in which case retain the latest confirmed value, not the default.
    const current=configOptions(response,'model')?.currentValue;
    if(!model) return current || observed;
    const reported=current ?? response.models?.currentModelId;
    if(category==='model' || reported!=null) observed=reported;
    if(observed!==model) throw new Error('Antigravity 未确认所选模型 '+model+
      '（实际返回 '+(observed || '未知')+'），未发送任务。请重新检测运行时并检查职位设置。');
  }
  return observed;
}

export async function openAgy(options) {
  const {executable,version,cwd,access,bridge,onEvent=()=>{}}=options;
  if(access==='read-only' && !verifiedReadOnlyVersions.has(version)) throw new Error('Antigravity '+version+' 尚未验证只读控制，已暂停派工。请在设置中重新检测版本。');
  if(access==='workspace-write' && !verifiedWriteVersions.has(version)) throw new Error('此版本的 Antigravity 尚未验证项目写入控制；请选择只读职位或已验证的可写运行时');
  if(!['read-only','workspace-write'].includes(access)) throw new Error('未知 Antigravity 权限范围');
  const profile=await strictProfile(access);
  let id,active,observed=null,observedSource=null;
  const tools=new Map();
  const rpc=new Rpc(executable,[...launchArgs,...profile],{cwd,
    onEvent:(method,p)=>{
      if(method!=='session/update' || !active || p.sessionId!==id) return;
      const u=p.update || {};
      if(u.sessionUpdate==='agent_message_chunk' && u.content?.type==='text'){
        active.text+=u.content.text;
        onEvent('text',{text:u.content.text,sessionId:id});
      } else if (['tool_call','tool_call_update'].includes(u.sessionUpdate)) {
        const tool={...tools.get(u.toolCallId),...u};
        tools.set(u.toolCallId,tool);
        onEvent('tool',{title:tool.title || tool.kind,status:u.status,kind:tool.kind,itemId:u.toolCallId,sessionId:id,
          text:u.content?.map(b=>b.content?.text).filter(Boolean).join('\n').slice(0,8000),
          readPaths:u.status==='completed'?acpReadPaths(cwd,tool):[]});
      } else if(u.sessionUpdate==='usage_update') onEvent('usage',{sessionId:id,usage:{used:u.used,size:u.size}});
      else if(u.sessionUpdate==='current_mode_update') onEvent('status',{sessionId:id,mode:u.currentModeId});
    },
    onRequest:async(method,p)=>{
      if(method!=='session/request_permission' || p.sessionId!==id || !active) throw new Error('不支持的 ACP 请求');
      const t={...tools.get(p.toolCall?.toolCallId),...p.toolCall};
      const permitted=await permitAgyTool(t,cwd,access,!!bridge,{
        confirmEdits:options.confirmEdits,onApproval:options.onApproval,sessionId:id
      });
      if(!permitted) onEvent('tool',{sessionId:id,itemId:t.toolCallId,title:t.title,kind:t.kind,status:'denied',message:'当前职位权限已拒绝此操作'});
      const choice=p.options.find(o=>o.kind===(permitted?'allow_once':'reject_once'));
      return {outcome:choice?{outcome:'selected',optionId:choice.optionId}:{outcome:'cancelled'}};
    }
  });
  try{
    const hello=await initialize(rpc,version);
    const caps=capabilities(hello,version);
    const method=options.sessionId?(hello.agentCapabilities?.sessionCapabilities?.resume?'session/resume':'session/load'):'session/new';
    const mcpServers=bridge?[{name:'dispatch',command:bridge.command,args:bridge.args,env:Object.entries(bridge.env).map(([name,value])=>({name,value}))}]:[];
    const session=await rpc.request(method,{cwd,mcpServers,...(options.sessionId?{sessionId:options.sessionId}:{})},60000);
    id=session.sessionId || options.sessionId;
    if (!id || (options.sessionId && id!==options.sessionId)) throw new Error('ACP 会话绑定无效');
    observed=await configureAgySession(rpc,id,session,options);
    observedSource=observed?'ACP session config':null;
    onEvent('binding',{sessionId:id,model:observed,modelSource:observedSource,executable,version,access});
    return {id,executable,version,capabilities:caps,
      async prompt(text){
        if(active)throw new Error('当前会话仍在运行');
        active={text:''}; tools.clear();
        try {
          const result=await rpc.request('session/prompt',{sessionId:id,prompt:[{type:'text',text}]},0);
          if(result.stopReason!=='end_turn') throw new Error('Antigravity 本轮结束状态 '+result.stopReason);
          return {text:active.text,model:observed,modelSource:observedSource,usage:result.usage || null,turnId:null};
        } catch(e) {throw providerFailure('Antigravity',e.message,e.code);}
        finally {active=null;}
      },
      async steer(){throw new Error('此 ACP 版本仅支持在下一轮发送插话');},
      async cancel(){rpc.notify('session/cancel',{sessionId:id});},
      close:()=>rpc.close()
    };
  } catch(error){await rpc.close();throw error;}
}

export async function permitAgyTool(tool,cwd,access,hasBridge,policy={}){
  if(tool.name==='call_mcp_tool') return hasBridge && tool.kind==='execute' &&
    tool.rawInput?.ServerName==='dispatch' && dispatchToolNames.includes(tool.rawInput.ToolName);
  const allowed=tool.kind==='read' || tool.kind==='search' || (access==='workspace-write' && tool.kind==='edit');
  if (!allowed || !Array.isArray(tool.locations) || !tool.locations.length) return false;
  const paths=tool.locations.map(l=>l.path);
  if(!(await Promise.all(paths.map(file=>safeLocation(cwd,file)))).every(Boolean)) return false;
  if(tool.kind==='edit' && policy.confirmEdits) {
    if(!policy.onApproval) return false;
    return (await policy.onApproval({title:'编辑项目文件',operation:'edit',paths,scope:cwd,
      sessionId:policy.sessionId,itemId:tool.toolCallId}))===true;
  }
  return true;
}
