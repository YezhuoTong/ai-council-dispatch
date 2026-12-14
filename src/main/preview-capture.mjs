import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { nativeImage } from 'electron';
import { localURL } from './preview.mjs';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const limit = 8 * 1024 * 1024;
function location(dataDir, conversationId, id) {
  if (!uuid.test(conversationId) || !uuid.test(id)) throw Error('截图或会话标识无效');
  return path.join(dataDir, 'preview-captures', conversationId, id);
}
function describe(info, image) {
  const width = Math.min(140, image.getSize().width);
  return {id:info.id, url:info.url, width:info.width, height:info.height,
    thumbnail:image.resize({width}).toDataURL()};
}

// Executed in the workbench document. A local preview never receives a Dispatch bridge.
function visibleSelection(conversationId, frameName, rect) {
  const pane = document.getElementById('local-preview');
  const frame = pane?.querySelector('iframe');
  if (!frame || frame.name !== frameName || pane.hidden || pane.dataset.conversationId !== conversationId) return null;
  const bounds = frame.getBoundingClientRect();
  const left = bounds.left + frame.clientLeft + rect.x, top = bounds.top + frame.clientTop + rect.y;
  const right = left + rect.width, bottom = top + rect.height;
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > frame.clientWidth + 0.5 ||
      rect.y + rect.height > frame.clientHeight + 0.5 || left < 0 || top < 0 ||
      right > innerWidth + 0.5 || bottom > innerHeight + 0.5) return null;
  for (const x of [left + 1,(left + right) / 2,right - 1]) {
    for (const y of [top + 1,(top + bottom) / 2,bottom - 1]) {
      if (document.elementFromPoint(x,y) !== frame) return null;
    }
  }
  return {left,top,right,bottom};
}

export async function capturePreview(contents, dataDir, {conversationId, frameName, rect}) {
  const id = randomUUID(), prefix = location(dataDir, conversationId, id);
  if (!/^dispatch-preview-[a-f\d-]{36}$/i.test(frameName) || !rect ||
      ![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite) || rect.width < 5 || rect.height < 5)
    throw Error('请在预览页面内框选一块区域');
  const frame = contents.mainFrame.frames.find(child => child.name === frameName);
  if (!frame) throw Error('预览页面已切换，请重新框选');
  const url = localURL(frame.url);
  const script = '(' + visibleSelection.toString() + ')(...' + JSON.stringify([conversationId,frameName,rect]) + ')';
  const bounds = await contents.mainFrame.executeJavaScript(script);
  if (!bounds) throw Error('请在完整可见的预览区域内重新框选');
  const zoom = contents.getZoomFactor();
  const x = Math.ceil(bounds.left * zoom), y = Math.ceil(bounds.top * zoom);
  const width = Math.floor(bounds.right * zoom) - x, height = Math.floor(bounds.bottom * zoom) - y;
  if (width < 2 || height < 2 || width * height > 12000000) throw Error('请缩小截图范围或调整页面缩放');
  const image = await contents.capturePage({x,y,width,height}, {stayAwake:true});
  if (image.isEmpty() || frame.isDestroyed() || localURL(frame.url) !== url ||
      JSON.stringify(await contents.mainFrame.executeJavaScript(script)) !== JSON.stringify(bounds))
    throw Error('页面在截图期间已变化，请重新框选');
  const bytes = image.toPNG();
  if (bytes.length > limit) throw Error('截图超过 8 MiB，请缩小框选范围');
  const info = {id, conversationId, url, width:bytes.readUInt32BE(16), height:bytes.readUInt32BE(20),
    sha256:createHash('sha256').update(bytes).digest('hex')};
  await mkdir(path.dirname(prefix),{recursive:true});
  await writeFile(prefix + '.png',bytes,{flag:'wx'});
  try { await writeFile(prefix + '.json',JSON.stringify(info),{flag:'wx'}); }
  catch (error) { await rm(prefix + '.png',{force:true}); throw error; }
  return describe(info,image);
}

export async function savedCapture(dataDir, conversationId, id, fullSize = false) {
  const prefix = location(dataDir,conversationId,id);
  if ((await stat(prefix + '.png')).size > limit) throw Error('截图超出大小限制');
  const [meta, bytes] = await Promise.all([readFile(prefix + '.json','utf8'),readFile(prefix + '.png')]);
  const info = JSON.parse(meta);
  if (info.id !== id || info.conversationId !== conversationId ||
      createHash('sha256').update(bytes).digest('hex') !== info.sha256) throw Error('截图记录不匹配');
  if (fullSize) return {id:info.id,url:info.url,width:info.width,height:info.height,
    thumbnail:'data:image/png;base64,'+bytes.toString('base64')};
  return describe(info,nativeImage.createFromBuffer(bytes));
}
