const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGroups, nextGroupName, assignGroup, hitGroup } = require('../miniprogram/utils/family-groups');

test('自动家庭不重名，成员重排和空家庭移除不改变自动家庭颜色', () => {
  const draft = [{ name: '甲', family: '家庭2', free: true }, { name: '乙', family: '家庭1' }];
  const groups = buildGroups(draft, ['家庭3']);
  assert.equal(nextGroupName(groups.map((group) => group.name)), '小鹿队');
  assert.equal(new Set(groups.map((group) => group.color)).size, 3);
  assert.equal(buildGroups([draft[0]])[0].color, groups[1].color);
  assert.deepEqual(buildGroups(draft.slice().reverse()).map(group => [group.name, group.color]).sort(), groups.filter(group => group.members.length).map(group => [group.name, group.color]).sort());
  const moved = assignGroup(draft, 0, '家庭1', groups);
  assert.equal(moved[0].free, true);
  assert.equal(moved[0].family, '家庭1');
  assert.equal(draft[0].family, '家庭2');
  assert.equal(assignGroup(draft, 9, '家庭1', groups), draft);
  assert.equal(assignGroup(draft, 0, '不存在', groups), draft);
});

test('拖动命中使用视口坐标，离开分组区和空隙不误分组', () => {
  const board = { left: 20, right: 320, top: 100, bottom: 400 };
  const rects = [
    { left: 30, right: 310, top: 110, bottom: 200, dataset: { family: '家庭1' } },
    { left: 30, right: 310, top: 220, bottom: 450, dataset: { family: '家庭2' } },
  ];
  assert.equal(hitGroup(rects, board, 60, 250), '家庭2');
  assert.equal(hitGroup(rects, board, 60, 210), '');
  assert.equal(hitGroup(rects, board, 60, 420), '');
  assert.equal(hitGroup(rects, board, 0, 150), '');
  assert.equal(hitGroup(rects, null, 60, 150), '');
});


test('组名只提供动物和食物，重复时选下一名称', () => {
  const { GROUP_STYLES, nextGroupName } = require('../miniprogram/utils/family-groups');
  assert.equal(GROUP_STYLES.length, 2);
  assert.equal(nextGroupName([]), '小鹿队');
  for (let style = 0; style < GROUP_STYLES.length; style += 1) {
    const first = nextGroupName([], style);
    assert.notEqual(nextGroupName([first], style), first);
    assert.ok(nextGroupName(GROUP_STYLES[style].names, style).length <= 12);
  }
});


test('新增和修改分组保留传入的排列顺序', () => {
  const groups = buildGroups([{ name: '甲', family: '小鹿队' }], ['小鹿队', '熊猫队', '白兔队']);
  assert.deepEqual(groups.map(group => group.name), ['小鹿队', '熊猫队', '白兔队']);
});
