import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { localURL } from './preview.mjs';
import { tableCheckPage } from './preview-check-page.mjs';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const retention = 20;
const limitPerConversation = 24;
export function createPreviewNetworkTracker(webRequest, getContents) {
  const frames=new Map(), requests=new Map();
  function stateFor(id) {
    let state=frames.get(id);
    if(!state) {state={id,pending:0,version:0,failures:0,readers:0};frames.set(id,state);}
    return state;
  }
  function release(state) {
    if(!state.pending && !state.readers)frames.delete(state.id);
  }
  // Observe only Fetch/XHR from a Dispatch preview. Chrome labels both 'xhr'.
  // A request may already be in progress when the user clicks Save or Replay.
  webRequest.onBeforeRequest((details,done)=>{
    try {
      if(details.resourceType==='xhr' && !requests.has(details.id)) {
        const contents=getContents(), frame=details.frame;
        if(contents && details.webContentsId===contents.id && frame && !frame.isDestroyed() &&
            frame.parent===contents.mainFrame && /^dispatch-preview-[a-f\d-]{36}$/i.test(frame.name)) {
          const state=stateFor(frame.frameTreeNodeId);
          requests.set(details.id,state);
          state.pending++;state.version++;
        }
      }
    } catch { /* Electron may destroy the requesting frame before this callback. */ }
    finally {done({});}
  });
  function finish(id,failed) {
    const state=requests.get(id);
    if(!state)return;
    requests.delete(id); state.pending--;state.version++;
    if(failed)state.failures++;
    release(state);
  }
  webRequest.onCompleted(e=>finish(e.id,e.statusCode>=400));
  webRequest.onErrorOccurred(e=>finish(e.id,true));
  return frame=>{
    const state=stateFor(frame.frameTreeNodeId), failures=state.failures;
    state.readers++;
    return {get pending(){return state.pending;},get version(){return state.version;},
      get failed(){return state.failures!==failures;}, close(){state.readers--;release(state);}};
  };
}
function checkedString(value, max, label) {
  if (typeof value !== 'string' || value.length > max) throw Error(label+'无效或过长');
  return value;
}
function previewVisible(conversationId, frameName) {
  const pane = document.getElementById('local-preview');
  const frame = pane?.querySelector('iframe');
  if (!frame || frame.name!==frameName || pane.hidden || pane.dataset.conversationId!==conversationId) return false;
  const r = frame.getBoundingClientRect();
  return frame.checkVisibility({visibilityProperty:true,opacityProperty:true}) && r.width>0 && r.height>0 &&
    r.left<innerWidth && r.right>0 && r.top<innerHeight && r.bottom>0;
}
function execute(frame, fn, ...args) {
  const code = '('+fn.toString()+')(...'+JSON.stringify(args)+')';
  let timer;
  const timeout = new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('预览页面未响应')),4500);});
  return Promise.race([frame.executeJavaScript(code),timeout]).finally(()=>clearTimeout(timer));
}
async function bindPage(contents, conversationId, frameName) {
  if (typeof frameName!=='string' || !/^dispatch-preview-[a-f\d-]{36}$/i.test(frameName)) throw Error('请先打开当前会话的本地页面预览');
  const main=contents.mainFrame;
  const frame=main.frames.find(child=>child.name===frameName);
  if (!frame || frame.isDestroyed()) throw Error('预览页已关闭，请打开保存时的页面');
  const url=localURL(frame.url);
  const check=async()=>{
    if (frame.isDestroyed() || frame.parent!==main || frame.url!==url ||
        !await execute(main,previewVisible,conversationId,frameName))
      throw Error('预览已切换或收起，请在原会话中打开书签页面');
  };
  await check();
  return {url,frame,check,call:async(action,args={})=>{
    await check();
    const raw=await execute(frame,tableCheckPage,action,{...args,url,until:Date.now()+4000});
    await check();
    return raw;
  }};
}

function tableChoices(raw) {
  if (!Array.isArray(raw) || raw.length>32) throw Error('无法识别预览中的表格');
  return raw.map(item=>({key:checkedString(item.key,2000,'表格标识'),label:checkedString(item.label,1000,'表名')}));
}
function checkedSnapshot(raw) {
  if (!raw || typeof raw!=='object' || JSON.stringify(raw).length>150000) throw Error('页面数据超出可保存范围');
  const cells=row=>{
    if(!Array.isArray(row) || row.length>32) throw Error('表格列数超出可保存范围');
    return row.map(value=>checkedString(value,1000,'单元格'));
  };
  if (!Array.isArray(raw.rows) || raw.rows.length>200 || !Array.isArray(raw.controls) || raw.controls.length>100)
    throw Error('表格行数或控件数超出可保存范围');
  return {key:checkedString(raw.key,2000,'表格标识'),label:checkedString(raw.label,1000,'表名'),
    headers:cells(raw.headers),rows:raw.rows.map(cells),controls:raw.controls.map(control=>({
      key:checkedString(control.key,1200,'控件标识'),value:control.value===null?null:checkedString(control.value,800,'控件值'),
      display:checkedString(control.display,1000,'筛选说明'),
    }))};
}

async function stableTable(page,key,controls,network,initialState) {
  const until=Date.now()+3800;
  const seenStates=initialState?[initialState]:[];
  let previous, stableSince, lastVersion;
  while (Date.now()<until) {
    if(network?.failed)throw Error('本次预览的数据请求失败，无法确认最新的表格结果');
    if(network?.pending) {
      previous=undefined;
      await page.check();
      await delay(110);
      continue;
    }
    const version=network?.version;
    const raw=await page.call('read',{key,controls,allowRestore:!!controls});
    if (raw?.restoreState) {
      const step=await page.call('apply',{key,controls,seenStates});
      if (step?.fromState) seenStates.push(step.fromState);
      previous=undefined;
      await delay(110);
      continue;
    }
    if (raw?.busy!==true && !network?.pending && network?.version===version) {
      const current=checkedSnapshot(raw);
      if (current.key!==key) throw Error('表格标识已改变');
      const serialized=JSON.stringify(current);
      if (serialized===previous && version===lastVersion) {
        if (Date.now()-stableSince>=450) return current;
      } else {
        previous=serialized; lastVersion=version; stableSince=Date.now();
      }
    } else { previous=undefined; }
    await delay(110);
  }
  if(network?.pending)throw Error('预览仍有数据请求未完成，等待超时，请在加载完成后复验');
  throw Error('表格仍在载入或持续变化，请在页面稳定后复验');
}
// A presentation hint only. The original columns, each raw row, the verdict
// and the row-by-row evidence remain strict even for an exact column join.
export function joinedColumnsHint(expected,observed) {
  const a=expected.headers, b=observed.headers;
  if(a.length!==b.length+1 || !expected.rows.length || expected.rows.length!==observed.rows.length ||
     a.some(s=>!s || s.length>50) || new Set(a).size!==a.length || new Set(b).size!==b.length ||
     expected.rows.some(r=>r.length!==a.length) || observed.rows.some(r=>r.length!==b.length)) return '';
  for(let i=0;i<b.length;i++) {
    if(b.some((value,j)=>j!==i && value!==a[j<i?j:j+1])) continue;
    for (const [left,right] of [[i,i+1],[i+1,i]]) {
      const combined=b[i].replace(/\s+/gu,'');
      if(!['','及','和','与','、','/','&'].some(join=>
        combined===(a[left]+join+a[right]).replace(/\s+/gu,''))) continue;
      if(!expected.rows.every((row,r)=>row[left] && row[right] && observed.rows[r].every((v,j)=>
        v===(j===i ? row[left]+' '+row[right] : row[j<i?j:j+1])))) continue;
      return '「'+a[left]+'」和「'+a[right]+'」合为一列。按新列对照，'+expected.rows.length+' 行的内容和顺序均一致。书签仍按原来的 '+a.length+' 列核对。';
    }
  }
  return '';
}

function compare(expected,observed) {
  const headerChanged=JSON.stringify(expected.headers)!==JSON.stringify(observed.headers);
  const before=expected.rows.map(row=>JSON.stringify(row)), after=observed.rows.map(row=>JSON.stringify(row));
  const changes=[];
  let count=0;
  for(let i=0;i<Math.max(before.length,after.length);i++) {
    if (before[i]===after[i]) continue;
    count++;
    if(changes.length<12) changes.push({row:i+1,expected:expected.rows[i]??null,actual:observed.rows[i]??null});
  }
  const status=headerChanged || count ? 'different':'passed';
  const parts=[];
  if(headerChanged) parts.push('表头已变：'+expected.headers.join(' / ')+' → '+observed.headers.join(' / '));
  if(count) {
    const sameRows=before.length===after.length && JSON.stringify(before.sort())===JSON.stringify(after.sort());
    parts.push(sameRows?'行内容相同，'+count+' 个行位置的顺序不同':'预期 '+before.length+' 行，实际 '+after.length+' 行，'+count+' 个行位置有差异');
    if(count>changes.length) parts.push('列出前 '+changes.length+' 处');
  } else if(!headerChanged) parts.push(observed.rows.length+' 行的内容与顺序均一致');
  const hint=headerChanged ? joinedColumnsHint(expected,observed) : '';
  return {status,message:hint || parts.join('；'),actual:observed.rows,actualHeaders:observed.headers,changes};
}

export function createPreviewChecks(journal, getContents, watchRequests) {
  // Independent, additive schema; older conversation and event rows stay in place.
  journal.db.exec(`CREATE TABLE IF NOT EXISTS preview_checks_v1 (
    id TEXT PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    name TEXT NOT NULL, url TEXT NOT NULL, createdAt TEXT NOT NULL, baselineJson TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS preview_checks_chat_v1 ON preview_checks_v1(conversationId);
    CREATE TABLE IF NOT EXISTS preview_check_runs_v1 (
    id TEXT PRIMARY KEY, bookmarkId TEXT NOT NULL REFERENCES preview_checks_v1(id) ON DELETE CASCADE,
    at TEXT NOT NULL, outcomeJson TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS preview_check_history_v1 ON preview_check_runs_v1(bookmarkId);`);
  const inFlight=new Map();
  function conversation(id) {
    if(typeof id!=='string' || !uuid.test(id) || !journal.one('SELECT id FROM conversations WHERE id=?',id))
      throw Error('请在已保存的会话中使用复验书签');
    return id;
  }
  function bookmark(conversationId,id) {
    if (typeof id!=='string' || !uuid.test(id)) throw Error('书签标识无效');
    const saved=journal.one('SELECT * FROM preview_checks_v1 WHERE conversationId=? AND id=?',conversationId,id);
    if(!saved) throw Error('当前会话中找不到此书签');
    return saved;
  }
  function publicView(saved) {
    const {id,name,url,createdAt,baseline}=saved;
    const runs=journal.rows('SELECT id,at,outcomeJson FROM preview_check_runs_v1 WHERE bookmarkId=? ORDER BY rowid DESC',id)
      .map(({id,at,outcome})=>({id,at,...outcome}));
    return {id,name,url,createdAt,tableLabel:baseline.label,headers:baseline.headers,
      controls:baseline.controls.map(item=>item.display),expected:baseline.rows,runs};
  }
  function exclusive(cid, operation, work) {
    const current=inFlight.get(cid);
    if(current) {
      if(current.operation===operation && operation.startsWith('run:')) return current.promise;
      throw Error('当前预览已有保存或复验操作，请稍候');
    }
    const promise=Promise.resolve().then(work).finally(()=>inFlight.delete(cid));
    inFlight.set(cid,{operation,promise});
    return promise;
  }
  return {
    list({conversationId}) {
      return journal.rows('SELECT * FROM preview_checks_v1 WHERE conversationId=? ORDER BY rowid DESC',conversation(conversationId)).map(publicView);
    },
    getRun({conversationId,bookmarkId,runId}) {
      const saved=bookmark(conversation(conversationId),bookmarkId);
      const row=journal.one('SELECT id,at,outcomeJson FROM preview_check_runs_v1 WHERE bookmarkId=? AND id=?',bookmarkId,runId);
      if(!row)throw Error('当前会话中找不到这次实测，请重新复验');
      return {bookmark:{name:saved.name,url:saved.url,tableLabel:saved.baseline.label,
        controls:saved.baseline.controls.map(c=>c.display),expected:saved.baseline.rows},run:{id:row.id,at:row.at,...row.outcome}};
    },
    async inspect({conversationId,frameName}) {
      const page=await bindPage(getContents(),conversation(conversationId),frameName);
      return {url:page.url,tables:tableChoices(await page.call('inspect'))};
    },
    save({conversationId,frameName,name,tableKey}) {
      const cid=conversation(conversationId);
      const title=checkedString(name,80,'书签名称').trim();
      if(!title) throw Error('请输入书签名称');
      return exclusive(cid,'save',async()=>{
        const page=await bindPage(getContents(),cid,frameName);
        const choices=tableChoices(await page.call('inspect'));
        if(!choices.length) throw Error('当前预览中没有可见的 HTML 表格');
        const selected=tableKey || (choices.length===1 && choices[0].key);
        if(!selected || choices.filter(table=>table.key===selected).length!==1) throw Error('请选择能唯一识别的表格');
        const network=watchRequests?.(page.frame);
        let baseline;
        try {baseline=await stableTable(page,selected,undefined,network);} finally {network?.close();}
        const id=randomUUID();
        journal.tx(()=>{
          if(journal.one('SELECT COUNT(*) AS n FROM preview_checks_v1 WHERE conversationId=?',cid).n>=limitPerConversation)
            throw Error('当前会话已保存 24 个书签，请先移除不用的书签');
          journal.run('INSERT INTO preview_checks_v1(id,conversationId,name,url,createdAt,baselineJson) VALUES(?,?,?,?,?,?)',
            id,cid,title,page.url,new Date().toISOString(),JSON.stringify(baseline));
        });
        return publicView(bookmark(cid,id));
      });
    },
    run({conversationId,frameName,id}) {
      const cid=conversation(conversationId), saved=bookmark(cid,id);
      return exclusive(cid,'run:'+id,async()=>{
        let outcome;
        try {
          const page=await bindPage(getContents(),cid,frameName);
          if(page.url!==saved.url) throw Error('当前地址与书签不同，请打开 '+saved.url);
          const {key,controls}=saved.baseline;
          const network=watchRequests?.(page.frame);
          try {
            const action=await page.call('apply',{key,controls});
            if(action?.applied!==true) throw Error('表格正在载入，请稍后复验');
            outcome=compare(saved.baseline,await stableTable(page,key,controls,network,action.fromState));
          } finally {network?.close();}
        } catch(error) {
          outcome={status:'unavailable',message:String(error.message || error).slice(0,2000),actual:null,actualHeaders:null,changes:[]};
        }
        journal.tx(()=>{
          bookmark(cid,id);
          journal.run('INSERT INTO preview_check_runs_v1(id,bookmarkId,at,outcomeJson) VALUES(?,?,?,?)',
            randomUUID(),id,new Date().toISOString(),JSON.stringify(outcome));
          journal.run('DELETE FROM preview_check_runs_v1 WHERE bookmarkId=? AND rowid NOT IN (SELECT rowid FROM preview_check_runs_v1 WHERE bookmarkId=? ORDER BY rowid DESC LIMIT ?)',id,id,retention);
        });
        return publicView(saved);
      });
    },
    remove({conversationId,id}) {
      const cid=conversation(conversationId);
      bookmark(cid,id);
      if(inFlight.has(cid)) throw Error('复验操作正在进行，请稍后移除');
      journal.run('DELETE FROM preview_checks_v1 WHERE conversationId=? AND id=?',cid,id);
      return true;
    },
  };
}
