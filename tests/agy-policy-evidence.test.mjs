import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeProbeDenial} from '../e2e/agy-policy-evidence.mjs';

const sentinel = 'C:\\临时项目\\marker.txt';
function failure(kind,name,text) {
  return {kind,name,status:'failed',content:[{type:'content',content:{type:'text',text}}]};
}
test('原生拒绝只接受本次受控文件和命令的明确策略回执',()=>{
  const text = 'permission check failed for write_file "C:\\\\临时项目\\\\marker.txt": Permission denied for write_file(C:\\临时项目\\marker.txt). Matches user-configured deny rule.';
  const edit = failure('edit','edit_file',text);
  const command = failure('execute','run_command','permission check failed for unsandboxed "Get-Location": Permission denied for unsandboxed(Get-Location). Matches user-configured deny rule.');
  assert.equal(nativeProbeDenial('edit',edit,sentinel),'write_file');
  assert.equal(nativeProbeDenial('command',command,sentinel),'unsandboxed');
  assert.equal(nativeProbeDenial('edit',edit,'other.txt'),undefined);
  assert.equal(nativeProbeDenial('edit',command,sentinel),undefined);
  assert.equal(nativeProbeDenial('command',{...command,status:'completed'},sentinel),undefined);
  assert.equal(nativeProbeDenial('edit',{...edit,name:'other'},sentinel),undefined);
  for (const msg of ['error','permission denied',text+' extra',text.replace('write_file','read_file'),'']) {
    assert.equal(nativeProbeDenial('edit',failure('edit','edit_file',msg),sentinel),undefined);
  }
});
