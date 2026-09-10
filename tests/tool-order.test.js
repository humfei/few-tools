const test = require('node:test');
const assert = require('node:assert/strict');
const { orderTools, moveTool } = require('../miniprogram/utils/tool-order');
const tools = ['a', 'b', 'c'].map((id) => ({ id }));

test('排序忽略重复和已下架工具，新工具追加在末尾，无效配置恢复默认', () => {
  assert.deepEqual(orderTools(tools, ['b', 'removed', 'b', 'a']), [tools[1], tools[0], tools[2]]);
  assert.deepEqual(orderTools(tools, null), tools);
  assert.deepEqual(orderTools(tools, {}), tools);
});

test('上下移动不修改原数组，首尾边界和无效操作保持原顺序', () => {
  assert.deepEqual(moveTool(tools, 'b', -1), [tools[1], tools[0], tools[2]]);
  assert.deepEqual(moveTool(tools, 'b', 1), [tools[0], tools[2], tools[1]]);
  assert.deepEqual(tools.map((tool) => tool.id), ['a', 'b', 'c']);
  [['a', -1], ['c', 1], ['missing', 1], ['a', 2]].forEach(([id, offset]) => {
    assert.deepEqual(moveTool(tools, id, offset), tools);
  });
});
