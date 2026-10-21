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

test('图片工具恢复后可搜索排序，路由和上传包均包含', () => {
  const { orderTools } = require('../miniprogram/utils/tool-order');
  const app = require('../miniprogram/app.json');
  const project = require('../project.config.json');
  for (const keyword of ['图片', '水印', '裁切', '证件照']) assert.equal(filterTools(tools, keyword)[0].id, 'image-compressor');
  assert.equal(orderTools(tools, ['image-compressor', 'text-counter']).some((tool) => tool.id === 'image-compressor'), true);
  assert.equal(app.pages.includes('pages/tools/image-compressor/index'), true);
  assert.ok(!project.packOptions.ignore.some((rule) => rule.type === 'folder' && rule.value === 'pages/tools/image-compressor'));
});
