const test = require('node:test');
const assert = require('node:assert/strict');
const { invitationTitleLines, createInvitationCover } = require('../miniprogram/utils/aa-receipt');
test('邀请封面完整换行长名称，生成图按当前账本名称绘制', async () => {
  const title = '国庆假期一家人一起出发去旅行的共同账本';
  const lines = invitationTitleLines(title, value => Array.from(value).length * 64);
  assert.equal(lines.join(''), title);
  assert.ok(lines.every(line => Array.from(line).length * 64 <= 820));
  const text = [];
  const context = new Proxy({ measureText(value) { return { width: Array.from(value).length * 64 }; }, fillText(value) { text.push(value); } }, { get(target, name) { return target[name] || (() => {}); } });
  const canvas = { getContext() { return context; } };
  const api = { createSelectorQuery() { return { select() { return this; }, fields() { return this; }, exec(done) { done([{ node: canvas }]); } }; }, canvasToTempFilePath(options) { options.success({ tempFilePath: 'cover.png' }); } };
  assert.equal(await createInvitationCover(api, '清远之旅'), 'cover.png');
  assert.ok(text.includes('清远之旅'));
  text.length = 0;
  await createInvitationCover(api, '周末露营');
  assert.ok(text.includes('周末露营'));
  assert.ok(!text.includes('清远之旅'));
});
