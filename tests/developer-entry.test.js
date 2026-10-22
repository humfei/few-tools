const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const { createRequire } = require('node:module');

test('开发者入口仅在云端明确授权后出现，失败隐藏且迟到响应不能重新显示', async () => {
  const filename = path.resolve(__dirname, '../miniprogram/pages/settings/index.js');
  const localRequire = createRequire(filename);
  let handler;
  let navigate = 0;
  let response = async () => ({ allowed: false });
  new Script(fs.readFileSync(filename, 'utf8'), { filename }).runInNewContext({
    Page(value) { handler = value; },
    wx: { navigateTo() { navigate += 1; } },
    require(name) { return name === '../../utils/aa-cloud' ? { request: (...args) => response(...args) } : localRequire(name); },
  });
  handler.data = structuredClone(handler.data);
  handler.setData = value => Object.assign(handler.data, value);
  assert.equal(handler.data.showDeveloper, false);
  await handler.refreshDeveloperAccess();
  handler.onDeveloper();
  assert.equal(navigate, 0);
  response = async () => ({ allowed: true });
  await handler.refreshDeveloperAccess();
  handler.onDeveloper();
  assert.equal(navigate, 1);
  response = async () => { throw new Error('网络异常'); };
  await handler.refreshDeveloperAccess();
  assert.equal(handler.data.showDeveloper, false);
  let finish;
  response = () => new Promise(resolve => { finish = resolve; });
  const first = handler.refreshDeveloperAccess();
  response = async () => ({ allowed: false });
  await handler.refreshDeveloperAccess();
  finish({ allowed: true });
  await first;
  assert.equal(handler.data.showDeveloper, false);
});
