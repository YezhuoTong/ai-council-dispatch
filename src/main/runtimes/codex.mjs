import path from 'node:path';
import { Rpc } from './transport.mjs';
import { planCodexSkills, codexSkillInput } from './codex-skills.mjs';
import { providerFailure } from './errors.mjs';
import { dispatchToolNames } from './dispatch-tool-names.mjs';
import { codexReadPaths } from './read-paths.mjs';

const clientInfo = { name:'ai_council_dispatch', title:'AI Council Studio Dispatch', version:'0.1.0' };
const compactVersions = new Set(['codex-cli 0.174.0-alpha.17', 'codex-cli 0.177.1']);
export const supportsManualCompact = version => compactVersions.has(version);
export const codexCaps = { discoverModels:true, stream:true, tools:true, approvals:true, cancel:true, steer:true, resume:true, usage:true, nativeSkills:true, readOnly:true, workspaceWrite:true };
const input = text => [{type:'text', text}];

async function initialize(rpc) {
  await rpc.request('initialize', {clientInfo, capabilities:{experimentalApi:false}});
  rpc.notify('initialized');
}
export async function inspectCodex(executable,version,connect=(...args)=>new Rpc(...args)) {
  const rpc = connect(executable, ['app-server'], {jsonrpc:false});
  try {
    await initialize(rpc);
    const account = await rpc.request('account/read', {refreshToken:false});
    const models = [];
    const cursors = new Set();
    let cursor = null;
    do {
      if (cursors.has(cursor) || cursors.size >= 100) throw Error('Codex 模型列表分页异常，请重新检测');
      cursors.add(cursor);
      const page = await rpc.request('model/list', {cursor, limit:100});
      for (const m of page.data || []) {
        if (m?.hidden || typeof m?.model !== 'string' || !m.model.trim()) continue;
        const efforts=Array.isArray(m.supportedReasoningEfforts)
          ? m.supportedReasoningEfforts.map(e=>e?.reasoningEffort).filter(e=>typeof e==='string' && e) : [];
        models.push({id:m.model, name:m.displayName || m.model, efforts, default:m.isDefault===true});
      }
      cursor = page.nextCursor;
    } while (cursor);
    const authenticated = Boolean(account.account) || account.requiresOpenaiAuth === false;
    const limits=authenticated?await rpc.request('account/rateLimits/read',{},5000).catch(()=>null):null;
    const windows=Object.entries(limits?.rateLimits || {}).filter(([,w])=>Number.isFinite(w?.usedPercent)).map(([name,w])=>({
      name,remainingPercent:100-w.usedPercent,minutes:w.windowDurationMins ?? null,resetAt:w.resetsAt?new Date(w.resetsAt*1000).toISOString():null
    }));
    return {available:authenticated, auth:authenticated?'authenticated':'unauthenticated', models, capabilities:{...codexCaps,compact:supportsManualCompact(version)},
      quota:windows.length?{source:'Codex account/rateLimits/read',updatedAt:new Date().toISOString(),windows}:null,
      reason:authenticated?null:'请使用所选程序运行 codex login'};
  } finally { await rpc.close(); }
}

function bridgeLaunch(bridge) {
  const args = ['app-server'];
  const env = {...process.env};
  if (bridge) {
    // Let MCP inherit only explicitly named values. Secrets stay out of argv.
    // Runtime shell tools must not inherit the MCP transport credentials.
    const variables = Object.keys(bridge.env);
    const add = (key, value) => args.push('-c', key+'='+JSON.stringify(value));
    add('mcp_servers.dispatch.command', bridge.command);
    add('mcp_servers.dispatch.args', bridge.args);
    add('mcp_servers.dispatch.env_vars', variables);
    add('mcp_servers.dispatch.required', true);
    add('mcp_servers.dispatch.enabled_tools',dispatchToolNames);
    for (const name of dispatchToolNames) add('mcp_servers.dispatch.tools.'+name+'.approval_mode','approve');
    add('shell_environment_policy.exclude', [...variables, '*TOKEN*', '*SECRET*', '*KEY*']);
    Object.assign(env,bridge.env);
  }
  return {args,env};
}

export async function openCodex(options,connect=(...args)=>new Rpc(...args)) {
  const {executable,cwd,access,model,effort,bridge,onEvent = () => {}} = options;
  if(options.maintenance && (!supportsManualCompact(options.version) || !options.sessionId || bridge || access!=='read-only'))
    throw Error('压缩需要已验证的 Codex 版本和只读原生会话绑定');
  const {args,env} = bridgeLaunch(bridge);
  let threadId, turn, active, selectedModel, source, usage;
  const sessionPolicy = access === 'read-only' ? {type:'readOnly',networkAccess:false} :
    {type:'workspaceWrite',writableRoots:[cwd],networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true};
  const emit = (type,payload) => onEvent(type, {...payload, sessionId:threadId,turnId:turn || payload.turnId});
  const rpc = connect(executable,args,{cwd,env,jsonrpc:false,
    onDisconnect:error => active?.reject(error),
    onRequest:async (method,p) => {
      if (p.threadId && p.threadId !== threadId) throw new Error('其他会话的请求');
      if (method === 'item/permissions/requestApproval') return {permissions:{},scope:'turn'};
      if (method === 'mcpServer/elicitation/request') {
        emit('tool',{title:'已拒绝 MCP 表单',method,server:p.serverName,mode:p.mode,metadataKeys:Object.keys(p._meta || {})});
        return {action:'decline',content:null};
      }
      // Shell approvals can grant execution outside the sandbox. Never grant a
      // project task an elevation. In-sandbox ordinary tools run without this.
      if (method.endsWith('/requestApproval')) {
        const detail = {method,reason:p.reason || null,command:p.command || null,cwd:p.cwd || cwd};
        emit('tool',{title:'已拒绝沙箱外授权',...detail});
        return {decision:'decline'};
      }
      throw new Error('不支持的运行时请求 '+method);
    },
    onEvent:(method,p) => {
      if (!active || (p.threadId && p.threadId !== threadId)) return;
      if (p.turnId && turn && p.turnId !== turn) return;
      if(active.maintenance) {
        if(p.threadId!==threadId) return;
        if(method==='turn/started' && !turn) {
          turn=p.turn.id; emit('compact_native',{method,turnId:turn});
        } else if(turn && p.turnId===turn && (method==='item/started' || method==='item/completed') && p.item.type==='contextCompaction') {
          if(method==='item/started') {active.item=p.item.id;active.completedItem=null;}
          if(method==='item/completed' && p.item.id===active.item) active.completedItem=p.item.id;
          emit('compact_native',{method,itemId:p.item.id,kind:p.item.type});
        } else if(turn && p.turnId===turn && method==='thread/tokenUsage/updated') {
          usage=p.tokenUsage; emit('compact_native',{method,usage});
        } else if(turn && method==='turn/completed' && p.turn.id===turn) {
          emit('compact_native',{method,status:p.turn.status});
          if(p.turn.status!=='completed') {
            const error=providerFailure('Codex',p.turn.error?.message || '压缩轮次 '+p.turn.status,p.turn.error?.codexErrorInfo);
            error.compactionRejected=p.turn.status==='failed';
            active.reject(error);
          }
          else if(!active.item || active.completedItem!==active.item) active.reject(new Error('轮次结束但未收到匹配的原生压缩完成记录'));
          else active.resolve({turnId:turn,itemId:active.item,usage});
        }
        return;
      }
      if (method === 'turn/started') { turn = p.turn.id; emit('binding',{turnId:turn,model:selectedModel,modelSource:source}); }
      else if (method === 'model/rerouted') { selectedModel=p.toModel; source='model/rerouted'; emit('binding',{model:selectedModel,modelSource:source}); }
      else if (method === 'thread/tokenUsage/updated') { usage=p.tokenUsage; emit('usage',{usage}); }
      else if (method === 'item/agentMessage/delta') { active.deltas += p.delta; emit('text',{text:p.delta,itemId:p.itemId}); }
      else if (method === 'item/commandExecution/outputDelta' || method === 'item/fileChange/outputDelta') emit('tool',{title:'工具输出',text:p.delta?.slice(0,8000),itemId:p.itemId});
      else if (method === 'item/started' || method === 'item/completed') {
        const i=p.item;
        if (i.type==='agentMessage' && method === 'item/completed') active.final=i.text;
        else if (!['agentMessage','userMessage','reasoning'].includes(i.type)) emit('tool',{title:i.tool || i.command || i.type,kind:i.type,itemId:i.id,server:i.server,status:i.status || method.split('/')[1],output:i.aggregatedOutput?.slice(0,8000),files:i.changes?.map(c=>c.path),readPaths:codexReadPaths(cwd,method,i)});
      } else if (method === 'turn/completed' && (!turn || turn === p.turn.id)) {
        if (p.turn.status !== 'completed') active.reject(providerFailure('Codex',p.turn.error?.message || '运行时轮次 '+p.turn.status,p.turn.error?.codexErrorInfo));
        else active.resolve({text:active.final || active.deltas, model:selectedModel,modelSource:source,usage,turnId:p.turn.id});
      } else if (method === 'error') emit('status',{message:p.error?.message || '运行时错误',willRetry:p.willRetry});
    }
  });
  try {
    await initialize(rpc);
    const account = await rpc.request('account/read',{refreshToken:false});
    if (!account.account && account.requiresOpenaiAuth !== false) throw new Error('Codex 未登录。请运行所选 codex login');
    // Disable inherited MCPs and plugins for this thread so a read-only role
    // cannot write using a user's unrelated external tools.
    const configResult = await rpc.request('config/read',{includeLayers:false,cwd});
    const cfg = configResult.config || {};
    const config = {};
    for (const name of Object.keys(cfg.mcp_servers || {})) if (name!=='dispatch' || !bridge) config['mcp_servers.'+name+'.enabled']=false;
    for (const name of Object.keys(cfg.plugins || {})) config['plugins.'+name+'.enabled']=false;
    config['features.multi_agent']=false;
    const method = options.sessionId ? 'thread/resume' : 'thread/start';
    const bound = await rpc.request(method,{cwd,model:model || undefined,sandbox:access,approvalPolicy:options.maintenance?'never':'on-request',approvalsReviewer:'user',config,
      ...(options.sessionId?{threadId:options.sessionId,excludeTurns:true}:{})},60000);
    if (bound.sandbox?.type !== sessionPolicy.type || path.resolve(bound.cwd).toLowerCase() !== path.resolve(cwd).toLowerCase()) throw new Error('Codex 未确认请求的工作目录或沙箱，已中止');
    if (options.sessionId && bound.thread.id !== options.sessionId) throw new Error('续接返回了不同的原生线程');
    if(options.maintenance && bound.thread.status?.type==='active') throw Error('原生线程已有正在运行的轮次');
    threadId=bound.thread.id; selectedModel=bound.model; source=method;
    const skills=await planCodexSkills(rpc,options.nativeSkillCandidates,cwd);
    emit('binding',{model:selectedModel,modelSource:source,executable,version:options.version,access});
    return { id:threadId,executable,version:options.version,capabilities:{...codexCaps,compact:supportsManualCompact(options.version)},nativeSkillIds:skills.filter(s=>s.native).map(s=>s.candidate.id),
      async compact() {
        if(!options.maintenance || active) throw Error('当前会话不能执行手动压缩');
        let resolve,reject;
        const done=new Promise((ok,no)=>{resolve=ok;reject=no;});
        done.catch(()=>{});
        active={maintenance:true,resolve,reject}; turn=null; usage=null;
        const timeout=setTimeout(()=>reject(new Error('压缩通知超时，结果待核对')),180000);
        try {
          try { await rpc.request('thread/compact/start',{threadId}); }
          catch(error) {
            // A numbered JSON-RPC rejection confirms the host declined the operation.
            if(Number.isInteger(error.code)) error.compactionRejected=true;
            throw error;
          }
          return await done;
        } finally {clearTimeout(timeout);active=null;turn=null;}
      },
      async prompt(text,{images=[]}={}) {
        if(options.maintenance) throw Error('维护会话仅可执行上下文压缩');
        if (active) throw new Error('当前会话仍在运行');
        let resolve,reject;
        const done = new Promise((ok,no)=>{resolve=ok;reject=no;});
        done.catch(()=>{});
        active={resolve,reject,deltas:'',final:''}; turn=null; usage=null;
        try {
          const prepared=await codexSkillInput(text,skills);
          for(const image of images) prepared.input.push({type:'image',url:image.url});
          const started=await rpc.request('turn/start',{threadId,input:prepared.input,effort:effort || undefined,sandboxPolicy:sessionPolicy});
          turn=started.turn.id;
          if(images.length) emit('image_input',{method:'turn/start',status:'accepted',turnId:turn,
            images:images.map(({captureId,sha256})=>({captureId,sha256}))});
          for(const notice of prepared.notices) emit('skill_load',notice);
          return await done;
        } finally { active=null; turn=null; }
      },
      async steer(text) { if (options.maintenance || !active || !turn) throw new Error('当前没有可插话的业务轮次'); await rpc.request('turn/steer',{threadId,expectedTurnId:turn,input:input(text)}); },
      async cancel() { if (turn) await rpc.request('turn/interrupt',{threadId,turnId:turn},5000); else await rpc.close(); },
      close:()=>rpc.close()
    };
  } catch (error) { await rpc.close(); throw error; }
}
