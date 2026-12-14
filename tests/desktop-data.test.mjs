import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';
import { PreviewServer,localURL } from '../src/main/preview.mjs';
test('role and project scoped contexts, documented rollback, stable ordering after reopening',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'Dispatch catalog '));
  let c=new Catalog(dir);
  try{
    const roles=c.roles();
    const skill=c.importResource('skill','C:/example/SKILL.md','v1',dir);
    c.authorize(dir);c.saveResource({...skill,body:'v2',roleIds:['manager']});
    assert.match(c.context(roles[0],dir),/v2/);
    assert.equal(c.context(roles[1],dir),'');assert.equal(c.context(roles[0],dir+'2'),'');
    c.revert(skill.id);
    assert.match(c.context(roles[0],dir),/v1/);
    c.saveRole({...c.roles()[1],skills:[skill.id]});
    assert.match(c.context(roles[1],dir),/v1/);
    c.saveRole({...c.roles()[1],skills:[]});
    assert.equal(c.context(roles[1],dir),'');
    c.reorder(roles.map(r=>r.id).reverse());c.close();c=new Catalog(dir);
    assert.equal(c.roles()[0].id,'factchecker');assert.equal(c.roles().length,9);
    const changed=c.saveRole({...roles[0],model:'existing-choice'});
    c.bind([{id:'codex',available:true,models:[{id:'detected'}]}]);assert.equal(c.get('role',changed.id).model,'existing-choice');
  }finally{c.close();}
});
test('HTML snapshot permits only registered artifacts for the task',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'Dispatch preview '));
  const files=['index.html','sample.json','other.txt'].map((name,i)=>({path:name,frozenPath:path.join(dir,name),taskId:i<2?'a':'b',conversationId:'c'}));
  await Promise.all(files.map(f=>writeFile(f.frozenPath,f.path)));
  const p=new PreviewServer();await p.start();
  try{
    const {url}=await p.inspect(files[0],files);
    assert.equal(await (await fetch(url)).text(),'index.html');
    assert.equal(await (await fetch(new URL('sample.json',url))).text(),'sample.json');
    assert.equal((await fetch(new URL('other.txt',url))).status,404);
    assert.throws(()=>localURL('file:///C:/Windows/'));assert.throws(()=>localURL('http://127.0.0.1.example.org/'));
    assert.ok(localURL('http://localhost:3000/home'));
  }finally{p.close();}
});
