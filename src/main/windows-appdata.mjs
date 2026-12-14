import path from 'node:path';

export function codexHostLocalCache(localAppData) {
  return path.join(localAppData,'Packages','OpenAI.Codex_2p2nqsd0c76g0','LocalCache','Local');
}

// Only these vendor installation layouts have a known counterpart under
// the packaged host. An arbitrary explicit executable must stand on its own.
export function packagedRuntimeTwin(id,file,localAppData) {
  if(!localAppData || !path.isAbsolute(file))return null;
  const relative=path.relative(localAppData,file).split(path.sep).join('/');
  if(id==='antigravity' && /^agy\/bin\/agy\.exe$/i.test(relative) ||
     id==='codex' && /^OpenAI\/Codex\/bin\/[^/]+\/codex\.exe$/i.test(relative))
    return path.join(codexHostLocalCache(localAppData),relative);
  return null;
}
