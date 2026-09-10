const test = require('node:test');
const assert = require('node:assert/strict');
const { tools } = require('../miniprogram/config/tools');
const { filterTools } = require('../miniprogram/utils/tool-catalog');

test('工具名称、分类及别名均可搜索', () => {
  for (const keyword of ['文本', '文字工具', '字数', ' TEXT ']) {
    assert.deepEqual(filterTools(tools, keyword).map((tool) => tool.id), ['text-counter']);
  }
});

test('空白查询返回完整列表且不修改注册表', () => {
  const result = filterTools(tools, '  ');
  assert.deepEqual(result, tools);
  assert.notEqual(result, tools);
  result.pop();
  assert.equal(tools.length, 6);
});

test('无匹配时返回空列表', () => {
  assert.deepEqual(filterTools(tools, '不存在的工具'), []);
});
