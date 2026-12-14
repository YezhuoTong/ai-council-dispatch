import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';

test('双人独立建议模式重启后保留，不能静默换成普通派工或使用可写职位', () => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'Dispatch-template-'));
  let catalog = new Catalog(temp.path);
  try {
    const pair = {name:'比较',text:'请让@点子王和@审查官独立出方案',roleId:'manager',
      mentions:['ideator','reviewer'],independent:true};
    const saved = catalog.saveTemplate(pair);
    assert.throws(() => catalog.saveTemplate({...pair,mentions:['ideator']}), /两位/);
    assert.throws(() => catalog.saveTemplate({...pair,text:'@前端设计师 @点子王',mentions:['frontend','ideator']}), /只读/);
    assert.throws(() => catalog.saveTemplate({...pair,text:'只剩@点子王'}),/正文/);
    const plain = catalog.saveTemplate({name:'普通',text:'看看页面'});
    catalog.close();
    catalog = new Catalog(temp.path);
    assert.deepEqual(catalog.get('template',saved.id),{...pair,id:saved.id});
    assert.equal(catalog.get('template',plain.id).independent,false);
  } finally { catalog.close(); temp.remove(); }
});
