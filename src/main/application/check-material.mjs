const statusNames={passed:'通过',different:'有差异',unavailable:'无法复验'};
const excerptLimit=8000;

function rowText(row) {
  if (row === null) return '无此行';
  return row.map(value=>String(value)).join(' ｜ ');
}
function describeRun(bookmark,run) {
  const lines=[
    '复验书签「'+bookmark.name+'」 · '+statusNames[run.status],
    '页面：'+bookmark.url,
    '表格：'+bookmark.tableLabel,
    '保存的筛选：'+(bookmark.controls.join('、')||'无'),
    '实测时间：'+run.at,
    run.message,
    '期望 '+bookmark.expected.length+' 行，'+(run.actual===null?'此次未取得实际行。':'实际 '+run.actual.length+' 行。'),
  ];
  if (run.status==='different') {
    for (const change of run.changes) lines.push('第 '+change.row+' 行｜期望 '+rowText(change.expected)+'；实际 '+rowText(change.actual));
  } else if (run.status==='passed') {
    for (const [index,row] of run.actual.entries()) lines.push('第 '+(index+1)+' 行｜'+rowText(row));
  }
  const full=lines.join('\n');
  return full.length<=excerptLimit?full:full.slice(0,excerptLimit)+'…（派工材料已截短）';
}

// Only material explicitly chosen from a real run is retained here. Its baseline
// and observed result must remain available when a bookmark or older run expires.
function ensureTable(journal) {
  journal.db.exec(`CREATE TABLE IF NOT EXISTS cited_preview_runs (
    conversationId TEXT NOT NULL REFERENCES conversations(id), bookmarkId TEXT NOT NULL,
    runId TEXT NOT NULL, materialJson TEXT NOT NULL, PRIMARY KEY(conversationId,bookmarkId,runId))`);
}
function saved(journal,conversationId,bookmarkId,runId) {
  return journal.one('SELECT materialJson FROM cited_preview_runs WHERE conversationId=? AND bookmarkId=? AND runId=?',
    conversationId,bookmarkId,runId)?.material;
}
export async function citeCheckRun(checks,journal,{conversationId,bookmarkId,runId}) {
  if (![conversationId,bookmarkId,runId].every(value=>typeof value==='string' && value.length>0 && value.length<=100))
    throw Error('复验引用无效');
  ensureTable(journal);
  const existing=saved(journal,conversationId,bookmarkId,runId);
  if (existing) return existing;
  const {bookmark,run}=await checks.getRun({conversationId,bookmarkId,runId});
  if (!run || !Object.hasOwn(statusNames,run.status)) throw Error('当前会话中找不到这次实测，请重新复验');
  const material={kind:'check',bookmarkId,runId,name:bookmark.name,status:run.status,at:run.at,summary:describeRun(bookmark,run)};
  journal.run('INSERT OR IGNORE INTO cited_preview_runs VALUES(?,?,?,?)',conversationId,bookmarkId,runId,JSON.stringify(material));
  return saved(journal,conversationId,bookmarkId,runId);
}
export function resolveCheckMaterial(journal,conversationId,{bookmarkId,runId}) {
  if (typeof bookmarkId!=='string' || typeof runId!=='string') throw Error('复验引用无效');
  ensureTable(journal);
  const material=saved(journal,conversationId,bookmarkId,runId);
  if (!material) throw Error('找不到本会话已引用的实测记录，请从复验结果加入派工');
  return material;
}
