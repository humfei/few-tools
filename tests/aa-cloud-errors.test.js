const test = require('node:test');
const assert = require('node:assert/strict');
const { request } = require('../miniprogram/utils/aa-cloud');

function client(result) {
  return { cloud: { init() {}, async callFunction() { return { result }; } } };
}

function unavailable(error) {
  assert.equal(error.cloudUnavailable, true);
  assert.match(error.message, /云服务/);
  assert.doesNotMatch(error.message, /sensitive|stack|openid/i);
  return true;
}

test('微信缺少云能力、初始化失败和云函数停用均可识别，底层错误不展示给用户', async () => {
  for (const api of [
    {}, { cloud: {} },
    { cloud: { init() { throw new Error('sensitive'); }, callFunction() {} } },
    { cloud: { async init() { throw new Error('sensitive'); }, callFunction() {} } },
    { cloud: { init() {}, async callFunction() { throw { errMsg: 'Function not found: sensitive' }; } } },
    { cloud: { init() {}, async callFunction() { throw new Error('timeout: sensitive'); } } },
  ]) {
    await assert.rejects(request(api, 'list'), unavailable);
  }
});

test('列表读取超时可重试，迟到的响应不会替换重试结果', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let release;
  const api = client();
  api.cloud.callFunction = () => new Promise(resolve => { release = resolve; });
  const first = request(api, 'list');
  t.mock.timers.tick(15000);
  await assert.rejects(first, unavailable);
  api.cloud.callFunction = () => ({ result: { ok: true, data: { books: [] } } });
  assert.deepEqual(await request(api, 'list'), { books: [] });
  release({ result: { ok: true, data: { books: [{ id: 'old', total: 10 }] } } });
});

test('云初始化失败可以重新初始化，恢复后连续读取只初始化一次', async () => {
  let attempts = 0;
  const api = client({ ok: true, data: { books: [] } });
  api.cloud.init = async () => { if (++attempts === 1) throw new Error('sensitive'); };
  await assert.rejects(request(api, 'list'), unavailable);
  assert.deepEqual(await request(api, 'list'), { books: [] });
  assert.deepEqual(await request(api, 'list'), { books: [] });
  assert.equal(attempts, 2);
});

test('云端返回空响应、异常协议或残缺账目时不能当作空列表或保存成功', async () => {
  const api = client();
  api.cloud.callFunction = async () => undefined;
  await assert.rejects(request(api, 'list'), unavailable);
  for (const result of [null, {}, 'not-json', { ok: 'false' }, { ok: true }, { ok: true, data: {} },
    { ok: true, data: { books: [null] } }, { ok: false, message: 'sensitive' }]) {
    await assert.rejects(request(client(result), 'list'), unavailable);
  }
  for (const action of ['load', 'save']) {
    await assert.rejects(request(client({ ok: true, data: { revision: 1 } }), action), unavailable);
  }
  const empty = { ledger: null, revision: 0 };
  assert.deepEqual(await request(client({ ok: true, data: empty }), 'load'), empty);
});

test('云端故障与账号、邀请、版本冲突等业务错误分开处理', async () => {
  for (const code of ['SERVER', 'ACTION']) {
    await assert.rejects(request(client({ ok: false, code, message: 'sensitive' }), 'list'), error => {
      assert.equal(error.code, code);
      return unavailable(error);
    });
  }
  for (const code of ['AUTH', 'CONFLICT', 'PRIVATE', 'PRIVATE_CONFIG', 'CLAIM', 'NOT_FOUND', 'SHARE', 'INVALID', 'EMPTY', 'PROFILE', 'CONTENT_REJECTED']) {
    const result = { ok: false, code, message: '操作未通过', diagnosticReason: code === 'PRIVATE' ? 'activity-expired' : 'sensitive' };
    await assert.rejects(request(client(result), 'save'), error => {
      assert.equal(error.code, code);
      assert.equal(error.message, result.message);
      assert.equal(error.cloudUnavailable, undefined);
      assert.equal(error.diagnosticReason, code === 'PRIVATE' ? 'activity-expired' : undefined);
      return true;
    });
  }
});

test('图片检查只接受明确通过的结果，故障提示不引导绕过审核', async () => {
  for (const result of [undefined, { ok: false, code: 'SAFETY_UNAVAILABLE' }, { ok: true, data: { passed: 'true' } }]) {
    await assert.rejects(request(client(result), 'checkImage'), error => {
      assert.match(error.message, /图片检查未完成/);
      assert.doesNotMatch(error.message, /账本|本地模式/);
      return unavailable(error);
    });
  }
  assert.deepEqual(await request(client({ ok: true, data: { passed: true } }), 'checkImage'), { passed: true });
});
