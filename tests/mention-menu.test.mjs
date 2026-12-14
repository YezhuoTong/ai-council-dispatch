import assert from 'node:assert/strict';
import test from 'node:test';
import { activeMention, duplicateNumbers, stepMention } from '../src/renderer/mention-menu.ts';
import { matchMentions } from '../src/renderer/mention-search.ts';

const rows = [
  { role: { id: 'manager', name: '项目经理' }, reason: '已是主职位' },
  { role: { id: 'guest', name: '临时Claude顾问' }, reason: '' },
  { role: { id: 'regular', name: 'Claude顾问' }, reason: '职位已停用' },
  { role: { id: 'frontend', name: '前端设计师' }, reason: '独立建议只支持只读职位' },
  { role: { id: 'reviewer', name: '审查官' }, reason: '' },
];

test('默认显示首项，完整姓名优先于子串，即使同名子串可选也不替换停用职位', () => {
  assert.equal(activeMention(rows, '', null), 0);
  assert.equal(activeMention(rows.slice(1, 3), 'claude顾问', null), 1);
  assert.equal(activeMention(rows.slice(1, 3), 'claude', null), 0);
  assert.equal(activeMention([], '没有这个职位', null), -1);
});

test('键盘或指针主动选择后用职位 ID 保持高亮，更改顺序不会改变目标', () => {
  assert.equal(activeMention(rows, '', 'guest'), 1);
  assert.equal(activeMention(rows.toReversed(), '', 'guest'), 3);
  assert.equal(activeMention(rows.slice(2), '', 'guest'), -1);
});

test('上下键循环跳过不可派工项，暂无选择时从对应端开始', () => {
  assert.equal(stepMention(rows, 1, 1), 4);
  assert.equal(stepMention(rows, 1, -1), 4);
  assert.equal(stepMention(rows, 4, 1), 1);
  assert.equal(stepMention(rows, 4, -1), 1);
  assert.equal(stepMention(rows, -1, 1), 1);
  assert.equal(stepMention(rows, -1, -1), 4);
  assert.equal(stepMention(rows.slice(0, 4), 1, 1), 1);
  assert.equal(stepMention([], -1, 1), -1);
});

test('全部禁用时仍可阅读各项原因', () => {
  const disabled = rows.filter(r => r.reason);
  assert.equal(stepMention(disabled, 0, 1), 1);
  assert.equal(stepMention(disabled, 0, -1), 2);
});

test('与搜索共享全角、大小写、空格和分隔符规则，完整姓名优先于临时职位', () => {
  const options = [rows[1], { ...rows[2], role: { id: 'regular', name: 'Claude 顾问' } }];
  for (const q of ['Claude顾问','ＣＬＡＵＤＥ顾问','ClaUde-顾问','claude_顾问']) {
    assert.equal(activeMention(options, q, null), 1);
    assert.equal(activeMention(options, q, 'guest'), 0);
  }
});

test('同名职位不能用默认回车选中，按键确认后保持 ID，选择对象消失时不回退', () => {
  const roles = [
    { id:'z', name:'点 子 王', model:'model-one' },
    { id:'a', name:'点子王', model:'model-two' },
  ];
  const numbers = duplicateNumbers(roles);
  assert.equal(numbers.get('z'), 2);
  assert.equal(numbers.get('a'), 1);
  assert.deepEqual(duplicateNumbers(roles.toReversed()), numbers);
  for (const query of ['点子王','点','DZW','ｄｚｗ','dianziwang','model-one']) {
    const matches = matchMentions(roles, query, 'animals', false).map(role => ({role, reason: ''}));
    assert.equal(matches.length, query === 'model-one' ? 1 : 2);
    assert.equal(activeMention(matches, query, null, numbers), -1);
    const index = stepMention(matches, -1, 1);
    const picked = matches[index].role.id;
    assert.equal(activeMention(matches, query, picked, numbers), index);
    assert.equal(activeMention(matches.filter(m => m.role.id !== picked), query, picked, numbers), -1);
  }
});

test('同名项即使只有一位可派工仍需明确选择，两个方向都会跳过停用职位', () => {
  const pair = [rows[2], { role: { id: 'other', name: 'Ｃｌａｕｄｅ·顾问' }, reason: '' }];
  assert.equal(activeMention(pair, 'Claude顾问', null), -1);
  for (const step of [1,-1]) assert.equal(stepMention(pair, -1, step), 1);
  assert.equal(activeMention(pair, 'Claude顾问', 'other'), 1);
});
