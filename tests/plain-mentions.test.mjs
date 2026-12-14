import assert from 'node:assert/strict';
import test from 'node:test';
import { collaborationReason, mentionStarts, plainMentions } from '../src/renderer/plain-mentions.ts';

const roles = ['点子', '点子王', '前端设计师', 'Claude 顾问', 'QA'].map((name, i) => ({ name, id: String(i) }));
const names = (text, selected = []) => plainMentions(text, roles, selected).map(h => h.name);

test('正文里取最长的职位名，按出现顺序只建议一次，保留原始文字位置', () => {
  const text = '🌱请让@点子王想方案，再请@前端设计师实现。@点子王复看，问@Claude 顾问。';
  const hints = plainMentions(text, roles, []);
  assert.deepEqual(names(text), ['点子王', '前端设计师', 'Claude 顾问']);
  assert.deepEqual(names(text, ['1', '3']), ['前端设计师']);
  for (const { start, name } of hints) assert.equal(text.slice(start, start + name.length + 1), '@' + name);
  assert.deepEqual(names('引用\ufffc后，再请@点子看看'), ['点子']);
});

test('电子邮件、链接、转义、标识符、Markdown 代码和被截断的职位名不触发建议', () => {
  assert.deepEqual(names('dev+team@QA.test /@点子王 https://x.test/@前端设计师 \\@点子王 @QAteam @QA_dev @QA.dev'), []);
  assert.deepEqual(names('`@点子王`\n```js\n@前端设计师\n```\n~~~\n@QA\n~~~\n请@点子王看下'), ['点子王']);
  assert.deepEqual(names('未闭合示例 ```\n@点子王'), []);
  assert.deepEqual(names('@前端\n设计师 @前端\ufffc设计师 @@QA'), []);
});

test('同名和停用职位留给界面明确说明，不推断授权', () => {
  const same = [...roles, { id: 'other', name: '点子王', enabled: false }];
  const hits = plainMentions('@点子王，请先看一下。', same, []);
  assert.deepEqual(hits[0].matches.map(r => r.id), ['1', 'other']);
  assert.deepEqual(plainMentions('@点子王', same, ['other']), []);
});

test('网址参数和片段、邮件链接既不弹出菜单，也不被识别成待选职位', () => {
  for (const prefix of [
    'https://example.test/?to=', 'https://example.test/#', 'http://localhost:3000/#/users?name=',
    '请查看https://example.test/path?tag=1&assignee=', '//example.test/#',
    'www.example.test/?owner=', 'mailto:', 'MAILTO:test@example.test?subject=',
  ]) {
    for (const suffix of ['@', '@点', '@点子王']) {
      assert.deepEqual(mentionStarts(prefix + suffix), [], prefix + suffix);
      assert.deepEqual(names(prefix + suffix), []);
    }
    const text = prefix + '@点子王，请@前端设计师核对。';
    assert.deepEqual(mentionStarts(text), [text.lastIndexOf('@')]);
    assert.deepEqual(names(text), ['前端设计师']);
  }
  assert.deepEqual(names('看[说明](https://example.test/?to=@点子王)后问@QA'), ['QA']);
  assert.deepEqual(names('查看 https://example.test/#@点子王 后交给 @点子王'), ['点子王']);
});

test('普通菜单与文字提示共用协作者限制，避免自派、重复和独立建议越权', () => {
  const manager = {id:'manager', canDelegate:true};
  const author = {id:'author', canDelegate:false, access:'workspace-write'};
  const reader = {id:'reader', canDelegate:false, access:'read-only'};
  assert.match(collaborationReason(manager, manager, [], false), /主职位/);
  assert.match(collaborationReason(reader, author, [], false), /不能派工/);
  assert.match(collaborationReason(reader, manager, ['reader'], false), /已选/);
  assert.match(collaborationReason(author, manager, [], true), /只读/);
  assert.match(collaborationReason(reader, manager, ['one','two'], true), /已选满/);
  assert.equal(collaborationReason(reader, manager, ['one'], true), '');
  assert.equal(collaborationReason(author, manager, ['one','two'], false), '');
});
