const { contextBridge, ipcRenderer } = require('electron');
const actions = new Set([
  'snapshot','project.pick','project.reveal','refs.pick','roles.save','roles.portrait','roles.reorder','settings.save','data.pick',
  'portraits.capture','portraits.apply','portraits.undo','portraits.remove',
  'runtime.detect','conversation.send','conversation.interrupt','conversation.stop','conversation.compact','approval',
  'resource.import','resource.save','resource.revert','template.save','template.remove',
  'artifact.preview','preview.url','preview.capture','preview.thumbnail','preview.image','review.record','link.open','clipboard.copyText','data.export',
  'preview.checks.list','preview.checks.inspect','preview.checks.save','preview.checks.run','preview.checks.remove','preview.checks.cite',
  'advice.choose','materials.inspect','away.get','away.start','away.seen','away.end','resolution.options','resolution.record'
]);
contextBridge.exposeInMainWorld('dispatch', {
  call(name, body = {}) {
    if (!actions.has(name)) return Promise.reject(new Error('未知操作'));
    return ipcRenderer.invoke('dispatch:request', name, body);
  },
  onPreviewError(callback) {
    if (typeof callback !== 'function') throw TypeError('需要回调函数');
    const listener = (_event, failure) => callback(failure);
    ipcRenderer.on('dispatch:preview-error', listener);
    return () => ipcRenderer.removeListener('dispatch:preview-error', listener);
  },
  onChange(callback) {
    if (typeof callback !== 'function') throw TypeError('需要回调函数');
    const listener = () => callback();
    ipcRenderer.on('dispatch:change', listener);
    return () => ipcRenderer.removeListener('dispatch:change', listener);
  }
});
