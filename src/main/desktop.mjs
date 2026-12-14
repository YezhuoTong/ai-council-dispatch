import { app,BrowserWindow,clipboard,dialog,ipcMain,Menu,protocol,session,shell,webFrameMain } from 'electron';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { readFile,stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Catalog } from './catalog.mjs';
import { Engine } from './application/engine.mjs';
import { resolveFeedback } from './application/feedback-materials.mjs';
import { canonicalProject,reference,overlaps } from './application/files.mjs';
import { runtimeDetector, runtimePreflight } from './runtimes/index.mjs';
import { localURL,PreviewServer } from './preview.mjs';
import { capturePreview,savedCapture } from './preview-capture.mjs';
import { recordReview } from './application/human-review.mjs';
import { recordResolution, resolutionOptions } from './application/task-resolution.mjs';
import { createPreviewChecks,createPreviewNetworkTracker } from './preview-checks.mjs';
import { citeCheckRun } from './application/check-material.mjs';
import { recordAdviceChoice } from './application/advice-choice.mjs';
import { createAwayBriefings } from './application/away-briefing.mjs';
import { resolveDesktopProfile } from './desktop-profile.mjs';
import { desktopDiagnostics } from './desktop-diagnostics.mjs';

const root=app.getAppPath(), ui='dispatch://studio/index.html';
protocol.registerSchemesAsPrivileged([{scheme:'dispatch',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const homeData=path.join(process.env.LOCALAPPDATA || app.getPath('userData'),'AI-Council-Dispatch-OSS');
const explicitData=process.env.DISPATCH_DATA_DIR;
app.setName('AI Council Studio Dispatch');
let dir, profile, previews, log;
let win, catalog, engine, previewChecks, away, detected=[], notice, quitting=false, closed=false;
const legacyRoots=[path.join(path.dirname(homeData),'AI-Council-Dispatch'),
  path.join(os.homedir(),'.ai-council-dispatch')].filter(existsSync).map(p=>realpathSync(p));
function changed(){
  if(!notice && !quitting) notice=setTimeout(()=>{
    notice=null;
    if(win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed())
      win.webContents.send('dispatch:change');
  },65);
}
const settings=()=>{
  const value=catalog.settings();
  return {...value,paths:{...Object.fromEntries(detected.filter(x=>x.available).map(x=>[x.id,x.path])),...value.paths}};
};
const detect=runtimeDetector({
  settings:()=>catalog.settings(),stopped:()=>quitting,
  publish:result=>{catalog.bind(result);detected=result;changed();},
});
const preflight=runtimePreflight({settings,detected:()=>detected,detect});
function snapshot() {
  const journal=engine.snapshot();
  return {...journal,artifacts:journal.artifacts.map(({frozenPath,...rest})=>rest),roles:catalog.roles(),
    settings:catalog.settings(),runtimes:detected,project:catalog.project(),resources:catalog.list('resource'),
    templates:catalog.list('template'),portraitOutfits:catalog.list('portrait-outfit'),dataDir:dir,legacyDataDirs:profile.legacyDataDirs,
    bridge:{connected:true,transport:'stdio → loopback',active:journal.tasks.filter(t=>t.status==='running').length}};
}
async function choose(options){
  const result=await dialog.showOpenDialog(win,options);return result.canceled?[]:result.filePaths;
}
function projectAllowed(p){
  const value=canonicalProject(p);
  if([dir,root,...legacyRoots].some(protectedPath=>overlaps(value,protectedPath))
    || value===path.parse(value).root) throw Error('请选择独立项目目录。此路径与工作台、旧版工程或数据目录重叠。');
  return value;
}
function selectedProject(){
  const selected=catalog.project();
  if(!selected) throw Error('请先选择一个本机项目');
  return projectAllowed(selected);
}
function authorizedConversation(id) {
  const c=engine.store.one('SELECT * FROM conversations WHERE id=?',id);
  if(!c || !catalog.get('project',projectAllowed(c.project))) throw Error('未找到已授权项目会话');
  return c;
}
function checkRole(id) {
  const role=catalog.get('role',id);
  if(!role?.enabled) throw Error('职位不存在或已停用');
  const rt=detected.find(i=>i.id===role.runtime);
  if(!rt?.available) throw Error(rt?.reason || '运行时尚未就绪，请先完成检测');
  if(role.access==='read-only' && !rt.capabilities?.readOnly) throw Error(role.name+' 的运行时无法强制只读，请在职位编辑中选择支持的绑定');
  if(role.access==='workspace-write' && !rt.capabilities?.workspaceWrite) throw Error(role.name+' 的运行时不支持项目写入，请在职位编辑中选择支持的绑定');
  return role;
}
const handlers={
  snapshot,
  'clipboard.copyText':p=>{
    if(typeof p.text!=='string' || p.text.length>1_048_576) throw Error('单次最多复制 1048576 个字符');
    clipboard.writeText(p.text);return true;
  },
  'project.reveal':async p=>{
    const conversation=engine.store.one('SELECT project FROM conversations WHERE id=?',p.conversationId);
    if(!conversation) throw Error('找不到这次会话的项目');
    const project=projectAllowed(conversation.project);
    if(!catalog.get('project',project)) throw Error('项目授权未登记');
    const error=await shell.openPath(project);
    if(error) throw Error('无法打开项目目录：'+error);
  },
  'project.pick':async()=>{const [selected]=await choose({title:'选择允许 Agent 处理的项目',properties:['openDirectory','createDirectory']});if(!selected)return catalog.project();const p=projectAllowed(selected);catalog.authorize(p);return p;},
  'refs.pick':async p=>{const prior=p.conversationId&&authorizedConversation(p.conversationId);
    const project=prior?projectAllowed(prior.project):selectedProject();
    if(!catalog.get('project',project))throw Error('项目授权未登记');
    const files=await choose({title:'引用项目中的文件',defaultPath:project,properties:['openFile','multiSelections']});return files.map(f=>reference(project,f).path);},
  'roles.save':p=>catalog.saveRole(p.role),
  'roles.portrait':p=>catalog.setRolePortrait(p),
  'portraits.capture':p=>catalog.capturePortraitOutfit(p),
  'portraits.apply':p=>catalog.applyPortraitOutfit(p),
  'portraits.undo':p=>catalog.undoPortraitOutfit(p),
  'portraits.remove':p=>catalog.removePortraitOutfit(p),
  'roles.reorder':p=>catalog.reorder(p.ids),
  'settings.save':async p=>{
    const before=catalog.settings().paths;
    const next=catalog.setSettings(p.settings);
    const pathsChanged=JSON.stringify(before)!==JSON.stringify(next.paths);
    if(pathsChanged) {
      detected=detected.map(info=>before[info.id]===next.paths[info.id] ? info : {
        id:info.id,name:info.name,available:false,reason:'正在重新检测',models:[],capabilities:{},
      });
      changed();
    }
    if(pathsChanged || p.detect===true) await detect();
  },
  'runtime.detect':detect,
  'conversation.send':async p=>{
    const prior=p.conversationId&&authorizedConversation(p.conversationId);
    const project=prior?projectAllowed(prior.project):selectedProject();
    if(!catalog.get('project',project))throw Error('项目授权未登记，请重新选择项目');
    if(!Array.isArray(p.mentions)||p.mentions.length>100)throw Error('职位引用无效');
    const roleId=p.roleId||prior?.roleId||catalog.settings().defaultRoleId;
    await preflight([roleId,...p.mentions].map(id=>typeof id==='string'?catalog.get('role',id):undefined));
    if(quitting)throw Error('工作台正在关闭');
    checkRole(roleId);
    p.mentions.forEach(checkRole);
    if(typeof p.text!=='string'||!p.text.trim()||p.text.length>65536)throw Error('请输入 1 至 65536 个字符');
    if(p.refs && (!Array.isArray(p.refs)||p.refs.length>64))throw Error('文件引用过多');
    return engine.send({project,text:p.text,roleId,mentions:p.mentions,independent:p.independent===true,
      refs:(p.refs||[]).map(f=>reference(project,f).path),materials:p.materials,conversationId:p.conversationId});
  },
  'conversation.stop':p=>engine.stop(p.id),
  'conversation.compact':p=>{
    const conversation=engine.store.one('SELECT * FROM conversations WHERE id=?',p.id);
    if(!conversation || !catalog.get('project',projectAllowed(conversation.project))) throw Error('未找到已授权项目会话');
    const role=checkRole(conversation.roleId), rt=detected.find(i=>i.id===role.runtime);
    const attempt=engine.store.one('SELECT executable,version FROM attempts WHERE id=?',p.attemptId);
    if(!rt?.capabilities.compact || !attempt || rt.version!==attempt.version ||
        (rt.path!==attempt.executable && !rt.pathAliases?.includes(attempt.executable)))
      throw Error('当前 Codex 程序与保存的压缩能力不匹配');
    return engine.compactions.begin(p.id,p.attemptId);
  },
  'conversation.interrupt':p=>{if(typeof p.text!=='string'||!p.text.trim()||p.text.length>65536)throw Error('插话内容无效');return engine.interrupt(p.id,p.text);},
  approval:p=>{if(typeof p.allow!=='boolean')throw Error('确认值无效');return engine.approve(p.id,p.allow);},
  'resource.import':async p=>{
    if(!['skill','rule'].includes(p.kind))throw Error('文档类型无效');
    const skill=p.kind==='skill';
    const [selected]=await choose({title:skill?'选择含 SKILL.md 的目录':'导入规则文档',properties:[skill?'openDirectory':'openFile'],...(skill?{}:{filters:[{name:'文本规则',extensions:['md','txt']}]})});
    if(!selected)return;
    const source=realpathSync(skill?path.join(selected,'SKILL.md'):selected);
    if((await stat(source)).size>200000)throw Error('文档超过 200 KB');
    return catalog.importResource(p.kind,source,await readFile(source,'utf8'),catalog.project());
  },
  'resource.save':p=>catalog.saveResource(p.resource),
  'resource.revert':p=>catalog.revert(p.id),
  'template.save':p=>catalog.saveTemplate(p),'template.remove':p=>catalog.removeTemplate(p.id),
  'artifact.preview':p=>{
    const file=engine.store.one('SELECT * FROM artifacts WHERE id=?',p.id);
    const siblings=file ? engine.store.rows('SELECT * FROM artifacts WHERE taskId=? ORDER BY rowid',file.taskId) : [];
    return previews.inspect(file,siblings);
  },
  'preview.url':p=>localURL(p.url),
  'preview.capture':p=>{authorizedConversation(p.conversationId);return capturePreview(win.webContents,dir,p);},
  'preview.thumbnail':p=>{authorizedConversation(p.conversationId);return savedCapture(dir,p.conversationId,p.id);},
  'preview.image':p=>{authorizedConversation(p.conversationId);return savedCapture(dir,p.conversationId,p.id,true);},
  ...Object.fromEntries(['list','inspect','save','run','remove'].map(action=>[
    'preview.checks.'+action,p=>{authorizedConversation(p.conversationId);return previewChecks[action](p);},
  ])),
  'preview.checks.cite':p=>{authorizedConversation(p.conversationId);return citeCheckRun(previewChecks,engine.store,p);},
  'advice.choose':p=>{authorizedConversation(p.conversationId);return recordAdviceChoice(engine.store,p);},
  'materials.inspect':p=>{
    authorizedConversation(p.conversationId);
    return resolveFeedback(engine.store,dir,p.conversationId,p.materials);
  },
  'resolution.options':p=>{authorizedConversation(p.conversationId);return resolutionOptions(engine.store,p);},
  'resolution.record':p=>{authorizedConversation(p.conversationId);return recordResolution(engine.store,p);},
  ...Object.fromEntries(['get','start','seen','end'].map(action=>[
    'away.'+action,p=>{
      const project=p.conversationId?authorizedConversation(p.conversationId).project:selectedProject();
      if(p.project && p.project!==project)throw Error('项目已切换，请重新打开离席简报');
      return away[action]({...p,project});
    },
  ])),
  'review.record':p=>recordReview(engine,p,({project,roleIds})=>{
    if(!catalog.get('project',projectAllowed(project)))throw Error('项目授权未登记');
    roleIds.forEach(checkRole);
  }),
  'link.open':p=>{const u=new URL(p.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('仅支持 HTTP(S) 地址');return shell.openExternal(u.href);},
  'data.export':async()=>{const to=await dialog.showSaveDialog(win,{title:'导出会话、职位与配置',defaultPath:'Dispatch-export.json',filters:[{name:'JSON',extensions:['json']}]});if(to.canceled)return;const data=snapshot();writeFileSync(to.filePath,JSON.stringify(data,null,2));return to.filePath;},
  'data.pick':async()=>{
    if(explicitData) throw Error('当前数据目录由 DISPATCH_DATA_DIR 指定');
    const [selected]=await choose({title:'选择 Dispatch 数据目录，重启后切换',properties:['openDirectory','createDirectory']});
    if(!selected)return;
    const target=realpathSync.native(selected);
    if(target===dir)return target;
    if(overlaps(target,root)||legacyRoots.some(p=>overlaps(target,p))||catalog.list('project').some(p=>overlaps(target,p.path))) throw Error('数据目录必须独立于程序和项目');
    const {readdir}=await import('node:fs/promises');
    if((await readdir(target)).length && !existsSync(path.join(target,'catalog.sqlite'))) throw Error('请选择空目录或已有 Dispatch 数据目录');
    profile.saveLocation(target);return target;
  }
};
async function boot(){
  await app.whenReady();
  Menu.setApplicationMenu(null);
  protocol.handle('dispatch',async req=>{
    const u=new URL(req.url), rel=decodeURIComponent(u.pathname).slice(1);
    if(u.hostname!=='studio'||!/^(index\.html|workbench\.(js|css)|assets\/[\w.-]+)$/.test(rel))return new Response(null,{status:404});
    const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
    try {return new Response(await readFile(path.join(root,'dist',rel)),{headers:{'Content-Type':types[path.extname(rel)]||'application/octet-stream'}});}catch{return new Response(null,{status:404});}
  });
  session.defaultSession.setPermissionRequestHandler((_w,_p,done)=>done(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.on('will-download',e=>e.preventDefault());
  catalog=new Catalog(dir);
  engine=new Engine({dbPath:path.join(dir,'dispatch.sqlite'),getRoles:()=>catalog.roles(),getSettings:settings,
    onFault:error=>log.error('engine.storage-failed',error),
    getContext:(role,project)=>({kind:'resource-snapshot',items:catalog.applicable(role,project).map(({id,kind,source,name,body})=>({id,kind,source,name,body}))}),
    getNativeSkillCandidates:(role,project)=>catalog.nativeCandidates(role,project),
    onChange:changed,bridgeCommand:process.execPath,
    bridgeArgs:[fileURLToPath(new URL('./dispatch-mcp/bridge.cjs',import.meta.url))],bridgeEnv:{ELECTRON_RUN_AS_NODE:'1'}});
  await engine.init();await previews.start();
  const previewNetwork=createPreviewNetworkTracker(session.defaultSession.webRequest,()=>win?.webContents);
  previewChecks=createPreviewChecks(engine.store,()=>win.webContents,previewNetwork);
  away=createAwayBriefings(engine.store);
  win=new BrowserWindow({width:1420,height:940,minWidth:720,minHeight:520,useContentSize:true,show:false,
    backgroundColor:'#f6f5f1',title:'AI Council Studio Dispatch',webPreferences:{preload:path.join(root,'src/preload/bridge.cjs'),
    sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,webviewTag:false,webSecurity:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  const contents=win.webContents;
  let autoRecoveredAt=0, recoveryPrompt=false;
  const canRecover=()=>!quitting && !win.isDestroyed() && !contents.isDestroyed();
  function offerRecovery() {
    if(recoveryPrompt || !canRecover())return;
    recoveryPrompt=true;
    void dialog.showMessageBox(win,{type:'warning',title:'Dispatch 界面恢复',
      message:'工作台界面未能恢复。',detail:'任务由主进程继续管理。可以重新打开界面，或稍后从桌面入口重试。诊断记录：'+log.file,
      buttons:['重新打开界面','稍后处理'],defaultId:0,cancelId:1}).then(({response})=>{
        if(response===0 && canRecover())return contents.loadURL(ui);
      }).catch(e=>log.error('renderer.manual-recovery-failed',e)).finally(()=>{recoveryPrompt=false;});
  }
  contents.on('render-process-gone',(_event,details)=>{
    if(!canRecover() || details.reason==='clean-exit')return;
    log.record('renderer.gone',{reason:details.reason,exitCode:details.exitCode});
    if(Date.now()-autoRecoveredAt<60_000){offerRecovery();return;}
    autoRecoveredAt=Date.now();
    void contents.loadURL(ui).then(()=>log.record('renderer.reloaded')).catch(e=>{
      log.error('renderer.reload-failed',e);offerRecovery();
    });
  });
  const previewFailure=(processId,routingId,message)=>{
    if(!canRecover() || contents.isCrashed())return;
    const frame=webFrameMain.fromId(processId,routingId);
    if(!frame || frame.isDestroyed() || frame.parent!==contents.mainFrame || !/^dispatch-preview-[a-f0-9-]{36}$/.test(frame.name))return;
    contents.send('dispatch:preview-error',{frame:frame.name,message});
  };
  contents.on('did-fail-load',(_event,code,description,_url,main,processId,routingId)=>{
    if(!main && code!==-3)previewFailure(processId,routingId,'页面加载失败（'+description+'）。请确认服务地址和端口，再重新加载。');
  });
  contents.on('did-frame-navigate',(_event,_url,status,_text,main,processId,routingId)=>{
    if(!main && status>=400)previewFailure(processId,routingId,'本地服务返回 HTTP '+status+'。请检查页面路径。');
  });
  win.webContents.on('will-navigate',(e,url)=>{if(url!==ui)e.preventDefault();});
  win.webContents.on('will-frame-navigate',e=>{
    if(e.isMainFrame){if(e.url!==ui)e.preventDefault();return;}
    try { localURL(e.url); } catch { e.preventDefault(); }
  });
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  ipcMain.handle('dispatch:request',async(event,method,payload)=>{
    if(event.sender!==win.webContents || event.senderFrame!==win.webContents.mainFrame || event.senderFrame.url!==ui ||
      typeof method!=='string'||!Object.hasOwn(handlers,method)) throw Error('拒绝来源未知的请求');
    try{return await handlers[method](payload||{});}finally{if(method!=='snapshot' && method!=='artifact.preview' && method!=='away.get' && method!=='resolution.options' && method!=='materials.inspect' && !method.startsWith('preview.'))changed();}
  });
  contents.once('did-finish-load',()=>{
    if(canRecover()){win.show();log.record('window.ready');}
  });
  try {await win.loadURL(ui);}
  catch(error){if(!autoRecoveredAt && !quitting)throw error;}
  detect().catch(err=>{detected=['codex','antigravity','claude'].map(id=>({id,available:false,models:[],capabilities:{},reason:err.message}));changed();});
}
function start(){
  profile=resolveDesktopProfile({homeData,explicitData,userHome:os.homedir(),platform:process.platform});
  dir=profile.dir;
  log=desktopDiagnostics(dir);
  app.setPath('userData',path.join(dir,'desktop'));
  if(!app.requestSingleInstanceLock()){app.quit();return;}
  previews=new PreviewServer(path.join(dir,'artifacts'));
  log.record('app.start',{electron:process.versions.electron});
  process.on('uncaughtExceptionMonitor',err=>log.error('main.uncaught',err));
  app.on('second-instance',()=>{
    if(quitting || !win || win.isDestroyed())return;
    if(win.isMinimized())win.restore();
    win.show();win.focus();
    if(win.webContents.isCrashed())void win.loadURL(ui).catch(e=>log.error('renderer.reopen-failed',e));
    log.record('window.reopened');
  });
  app.on('window-all-closed',()=>app.quit());
  app.on('before-quit',e=>{
    if(closed)return;
    e.preventDefault();if(quitting)return;quitting=true;
    clearTimeout(notice);
    Promise.resolve().then(()=>engine?.close()).catch(err=>log.error('engine.close-failed',err)).finally(()=>{
      try {previews.close();} catch(err){log.error('preview.close-failed',err);}
      try {catalog?.close();} catch(err){log.error('catalog.close-failed',err);}
      log.record('app.quit');closed=true;app.quit();
    });
  });
  boot().catch(err=>{log.error('startup.failed',err);dialog.showErrorBox('Dispatch 启动失败',err.message+'\n诊断记录：'+log.file);app.quit();});
}
try {start();}
catch(error){
  (log??=desktopDiagnostics(explicitData?path.join(os.tmpdir(),'Dispatch-startup'):homeData)).error('startup.failed',error);
  dialog.showErrorBox('Dispatch 启动失败',error.message+'\n诊断记录：'+log.file);
  app.exit(1);
}
