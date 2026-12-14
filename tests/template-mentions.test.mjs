import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from '../src/main/catalog.mjs';
import {
  mentionStarts, rebaseTemplateMentions, resolveTemplateMentions, validateTemplateMentions,
} from '../src/main/template-mentions.mjs';

const roles = [
  {id:'ideator',name:'点子王'}, {id:'reviewer',name:'审查官'}, {id:'short',name:'点子'},
  {id:'qa',name:'QA'}, {id:'guest',name:'Claude 顾问'},
];
function span(text,roleId,name,from=0) {
  const start=text.indexOf('@'+name,from);
  assert.notEqual(start,-1);
  return {roleId,start,end:start+name.length+1};
}
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-template-mentions-'));
  let c=new Catalog(dir);
  t.after(()=>{ c.close(); rmSync(dir,{recursive:true,force:true}); });
  return {c,reopen(){ c.close(); c=new Catalog(dir); return c; }};
}

test('普通模板分别保存同名职位与纯文字，UTF-16 位置在重启、调序及改名后仍归原 ID',t=>{
  const {c,reopen}=fixture(t);
  c.saveRole({...c.get('role','reviewer'),name:'点子王'});
  const text='🌱请@点子王看看，原文「@点子王」，再问@点子王。';
  const first=span(text,'reviewer','点子王'), last=span(text,'ideator','点子王',text.lastIndexOf('@'));
  assert.equal(first.start,3);
  const template={name:'验证同名',text,mentions:['ideator','reviewer'],mentionSpans:[first,last]};
  assert.throws(()=>c.saveTemplate({...template,independent:true}),/不同/);
  const item=c.saveTemplate(template);
  assert.deepEqual(item.mentionSpans,[first,last]);
  const next=reopen();
  const saved=next.get('template',item.id);
  assert.deepEqual(saved,item);
  next.saveRole({...next.get('role','reviewer'),name:'新名字'});
  const current=next.roles().reverse();
  assert.deepEqual(resolveTemplateMentions(saved,current),[first,last]);
  assert.deepEqual(resolveTemplateMentions(saved,current.filter(r=>r.id!=='reviewer')),[last]);
  assert.deepEqual(resolveTemplateMentions(saved,[{id:'other',name:'点子王'}]),[]);
});

test('新模板验证顺序、边界、角色和授权集合，不写入半成品或未知属性',t=>{
  const {c}=fixture(t);
  const text='请让@点子王和@审查官独立想方案';
  const a=span(text,'ideator','点子王'),b=span(text,'reviewer','审查官');
  const template={name:'比方案',text,mentions:['ideator','reviewer'],independent:true,mentionSpans:[a,b]};
  for(const mentionSpans of [null,false,{},'bad',[],[null,b],[a],[b,a],[a,a,b],[a,b,b],
    [{...a,start:-1},b],[{...a,start:0},b],[{...a,end:100},b],[{...a,end:a.start},b],
    [{...a,start:a.start+1},b],[{...a,end:a.end-1},b],[{...a,end:b.start+1},b],
    [{...a,start:1.2},b],[{...a,end:String(a.end)},b],[{...a,roleId:0},b],
    [{...a,roleId:'missing'},b],[{...a,roleId:'reviewer'},{...b,roleId:'ideator'}]]){
    assert.throws(()=>c.saveTemplate({...template,mentionSpans}),/职位/);
  }
  for(const mentions of [[],['reviewer'],['ideator','reviewer','editor']])
    assert.throws(()=>c.saveTemplate({...template,mentions,independent:false}),/职位/);
  assert.throws(()=>c.saveTemplate({...template,text:'请让@新同事和@审查官独立想方案'}),/正文/);
  assert.deepEqual(c.list('template'),[]);
  const saved=c.saveTemplate({...template,mentionSpans:[{...a,access:'workspace-write'},b]});
  assert.equal(saved.independent,true);
  assert.deepEqual(saved.mentionSpans,[a,b]);
  assert.deepEqual(resolveTemplateMentions(saved,c.roles()),[a,b]);
});

test('显式空授权与旧模板有区别，同一个职位可重复授权且只保存匹配的位置',t=>{
  const {c}=fixture(t);
  const text='@点子王 另有一份 @点子王';
  const explicit=c.saveTemplate({name:'普通文字',text,mentions:[],mentionSpans:[]});
  assert.deepEqual(explicit.mentionSpans,[]);
  const legacy=c.saveTemplate({name:'旧',text,mentions:['ideator']});
  assert.equal(Object.hasOwn(legacy,'mentionSpans'),false);
  assert.deepEqual(resolveTemplateMentions(legacy,roles),[]);
  const a=span(text,'ideator','点子王'),b=span(text,'ideator','点子王',a.end);
  for(const mentionSpans of [[a],[b],[a,b]]){
    const saved=c.saveTemplate({name:'普通',text,mentions:['ideator'],mentionSpans});
    assert.deepEqual(resolveTemplateMentions(saved,roles),mentionSpans);
  }
});

test('损坏的位置数据绝不回退到按名字推测身份',()=>{
  const text='@点子王 问 @审查官';
  const a=span(text,'ideator','点子王'),b=span(text,'reviewer','审查官');
  const template={text,mentions:['ideator','reviewer']};
  assert.deepEqual(resolveTemplateMentions(template,roles),[a,b]);
  for(const mentionSpans of [null,{},[],[a],[b,a],[null],[a,b,a],[a,{...b,end:999}],[{...a,start:1},b],
    [{...a,end:1},b],[a,{...b,roleId:'other'}]]){
    assert.deepEqual(resolveTemplateMentions({...template,mentionSpans},roles),[]);
  }
  assert.deepEqual(resolveTemplateMentions({...template,mentions:[],mentionSpans:[a,b]},roles),[]);
  assert.deepEqual(resolveTemplateMentions({...template,mentions:undefined},roles),[]);
  assert.deepEqual(resolveTemplateMentions(null,roles),[]);
});

test('旧模板排除网址、代码、转义、邮箱与纯文本同名歧义，仅恢复已授权的唯一完整名字',()=>{
  const mentions=roles.map(r=>r.id);
  const text='🌱请让@点子王和@审查官合作，再问@Claude 顾问、@QA。';
  const expected=['ideator','reviewer','guest','qa'].map(id=>span(text,id,roles.find(r=>r.id===id).name));
  assert.deepEqual(resolveTemplateMentions({text,mentions},roles),expected);
  assert.deepEqual(resolveTemplateMentions({text,mentions:['short']},roles),[]);
  assert.deepEqual(resolveTemplateMentions({text,mentions},[...roles,{id:'twin',name:'点子王'}]),expected.slice(1));
  assert.deepEqual(resolveTemplateMentions({text:text+'再问@点子王',mentions},roles),expected.slice(1));
  const unsafe=['https://test.invalid/path?to=@点子王','//test.invalid/#@点子王','www.test.invalid/@点子王',
    'mailto:dest@QA.test?subject=@点子王','a@QA.org','/path/@点子王','\\@点子王',
    '`@点子王`','```\n@点子王\n```','~~~\n@点子王\n~~~'];
  for(const context of unsafe){
    const body=context+'，请@点子王看看';
    const actual=span(body,'ideator','点子王',body.lastIndexOf('@'));
    assert.deepEqual(mentionStarts(body),[actual.start]);
    assert.deepEqual(resolveTemplateMentions({text:body,mentions},roles),[actual]);
  }
  for(const invalid of ['@QA.dev','@QA123','@QA_team','@QA-team','@QA/path','未闭合 ```\n@点子王'])
    assert.deepEqual(resolveTemplateMentions({text:invalid,mentions},roles),[]);
});

test('单次正文编辑保留未被编辑的两端，前缀以 UTF-16 长度位移，纯文字不自动获得授权',()=>{
  const text='请@点子王看这里，再让@审查官检查。';
  const a=span(text,'ideator','点子王'), b=span(text,'reviewer','审查官');
  const source=Object.freeze([Object.freeze(a),Object.freeze(b)]);
  for(const after of [text,'🎬'+text,text+'追加 @QA',text.replace('看这里','🗂️核对'),text.replace('看这里','')]){
    const expected=[span(after,'ideator','点子王'),span(after,'reviewer','审查官')];
    assert.deepEqual(rebaseTemplateMentions(text,after,source),expected);
    assert.deepEqual(validateTemplateMentions({text:after,mentions:['ideator','reviewer'],mentionSpans:expected},roles),expected);
  }
  const renamed=text.replace('点子王','点子');
  assert.deepEqual(rebaseTemplateMentions(text,renamed,source),[span(renamed,'reviewer','审查官')]);
  assert.deepEqual(rebaseTemplateMentions(text,text.slice(0,b.start),source),[a]);
  assert.deepEqual(rebaseTemplateMentions(text,'请@点子王与我会合',source),[a]);
  assert.deepEqual(rebaseTemplateMentions(text,'请@点甲查官检查。',source),[]);
  assert.deepEqual(rebaseTemplateMentions(text,'',source),[]);
  assert.deepEqual(rebaseTemplateMentions('','@点子王',[]),[]);
  assert.deepEqual(rebaseTemplateMentions(text,text,[b,a]),[]);
});

test('删除或插入同名片段有歧义时取消位置，改成链接、代码、邮箱或更长的标识符也不授权',()=>{
  const text='@甲 @甲';
  const a=span(text,'a','甲'), b=span(text,'b','甲',a.end);
  for(const spans of [[a],[b],[a,b]]) assert.deepEqual(rebaseTemplateMentions(text,'@甲',spans),[]);
  assert.deepEqual(rebaseTemplateMentions('@甲',text,[a]),[]);
  const qa=span('@QA','qa','QA');
  for(const after of ['https://test.invalid/@QA','a@QA','`@QA','@QA.test','@QAteam','@QX'])
    assert.deepEqual(rebaseTemplateMentions('@QA',after,[qa]),[]);
});
