const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const { createRequire } = require('node:module');
const { createHandler } = require('../cloudfunctions/aaLedger/service');
const { createLedger } = require('../miniprogram/utils/aa-ledger');
const { request } = require('../miniprogram/utils/aa-cloud');
const context = (user) => ({ APPID: 'wx0000000000000000', OPENID: user });
function database() {
  let docs = new Map();
  const access = (map) => ({ collection: () => ({ doc: (id) => ({
    async get() { if (!map.has(id)) throw Object.assign(new Error('document not found'), { code: 'DOCUMENT_NOT_FOUND' }); return { data: structuredClone(map.get(id)) }; },
    async set({ data }) { map.set(id, structuredClone(data)); },
    async update({ data }) { map.set(id, { ...map.get(id), ...structuredClone(data) }); },
  }) }) });
  return {
    collection: (...args) => access(docs).collection(...args),
    async runTransaction(fn) { const next = structuredClone(docs); const result = await fn(access(next)); docs = next; return result; },
  };
}
function ledger() {
  const value = createLedger('出游', ['甲', '乙']);
  value.expenses = [{ id: '1', note: '餐费', cents: 10000, payer: 0, participants: [0, 1] }];
  return value;
}
test('云端按可信身份隔离账本，保存幂等，版本冲突不覆盖', async () => {
  const handle = createHandler(database());
  assert.equal((await handle({ action: 'load', OPENID: '甲' }, {})).code, 'AUTH');
  const save = { action: 'save', ledger: ledger(), revision: 0, requestId: 'request-0001' };
  const result = await handle(save, context('甲'));
  assert.equal(result.data.revision, 1);
  assert.equal((await handle(save, context('甲'))).data.revision, 1);
  assert.equal((await handle({ ...save, requestId: 'request-0002' }, context('甲'))).code, 'CONFLICT');
  assert.equal((await handle({ action: 'load', ownerId: '甲' }, context('乙'))).data.ledger, null);
  assert.equal((await handle({ ...save, ledger: { ...ledger(), expenses: [{ ...ledger().expenses[0], cents: -1 }] }, revision: 1 }, context('甲'))).code, 'INVALID');
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger.expenses[0].cents, 10000);
});

test('分享快照保持固定，其他账号只读，重新生成或撤销后旧链接失效', async () => {
  const handle = createHandler(database());
  await handle({ action: 'save', ledger: ledger(), revision: 0, requestId: 'save-0001' }, context('甲'));
  const token = (await handle({ action: 'share', revision: 1 }, context('甲'))).data.shareToken;
  assert.match(token, /^[a-f0-9]{48}$/);
  assert.equal((await handle({ action: 'share', revision: 1 }, context('甲'))).data.shareToken, token);
  const snapshot = await handle({ action: 'viewShare', token }, context('乙'));
  assert.equal(snapshot.data.ledger.title, '出游');
  assert.equal(snapshot.data.ownerId, undefined);
  await handle({ action: 'save', ledger: { ...ledger(), title: '改名' }, revision: 1, requestId: 'save-0002' }, context('甲'));
  assert.equal((await handle({ action: 'viewShare', token }, context('乙'))).data.ledger.title, '出游');
  // 他人传入分享 token 也只能保存到自己的账本。
  await handle({ action: 'save', token, ledger: ledger(), revision: 0, requestId: 'save-0003' }, context('乙'));
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger.title, '改名');
  const newToken = (await handle({ action: 'share', revision: 2 }, context('甲'))).data.shareToken;
  assert.notEqual(newToken, token);
  assert.equal((await handle({ action: 'viewShare', token }, context('乙'))).code, 'SHARE');
  await handle({ action: 'revoke', revision: 2 }, context('甲'));
  assert.equal((await handle({ action: 'viewShare', token: newToken }, context('乙'))).code, 'SHARE');
  const thirdToken = (await handle({ action: 'share', revision: 2 }, context('甲'))).data.shareToken;
  await handle({ action: 'save', ledger: null, revision: 2, requestId: 'reset-0001' }, context('甲'));
  assert.equal((await handle({ action: 'viewShare', token: thirdToken }, context('乙'))).code, 'SHARE');
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.revision, 3);
});

function page(api, cloudRequest) {
  const filename = path.resolve(__dirname, '../miniprogram/pages/tools/aa-ledger/index.js');
  let result;
  new Script(fs.readFileSync(filename, 'utf8')).runInNewContext({ Page(value) { result = value; }, wx: api, require: createRequire(filename) });
  result.data = structuredClone(result.data);
  result.setData = (value) => Object.assign(result.data, value);
  result.cloudRequest = cloudRequest;
  return result;
}

test('迁移须主动选择，云端失败保留本地，云端已有账本不读取本地', async () => {
  const local = ledger();
  const handle = createHandler(database());
  let offline = false;
  const p = page({ getStorageSync: () => local }, async (action, payload) => {
    if (offline) throw new Error('断网');
    const result = await handle({ action, ...payload }, context('甲'));
    if (!result.ok) throw Object.assign(new Error(result.message), { code: result.code });
    return result.data;
  });
  await p.onLoad();
  assert.equal(p.data.migration, true);
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger, null);
  offline = true;
  await p.onMigrate();
  assert.equal(p.data.migration, true);
  assert.equal(p.data.ready, false);
  offline = false;
  await p.onMigrate();
  assert.equal(p.data.migration, false);
  assert.equal(p.data.total, '100.00');
  assert.equal(local.expenses.length, 1);
  const other = page({ getStorageSync() { assert.fail('已有云端账本不应读本地'); } }, p.cloudRequest);
  await other.onLoad();
  assert.equal(other.data.total, '100.00');
});

test('分享页不读取本地也不写云端，无效链接不回退到自己的账本', async () => {
  const token = 'a'.repeat(48);
  const p = page({ getStorageSync() { assert.fail('不得读取本地'); } }, async (action) => {
    assert.equal(action, 'viewShare');
    return { ledger: ledger(), createdAt: Date.now() };
  });
  await p.onLoad({ share: token });
  assert.equal(p.data.readOnly, true);
  assert.equal(p.data.tab, 'settlement');
  assert.equal(await p.commit(ledger()), false);
  p.onConfigure(); p.onAdd({}); p.onReset(); p.onDelete({});
  assert.equal(p.data.editing, false);
  assert.equal(p.data.configuring, false);
  const invalid = page({}, async () => { throw new Error('分享已撤销'); });
  await invalid.onLoad({ share: 'bad' });
  assert.equal(invalid.data.blocked, true);
  assert.equal(invalid.data.ready, false);
});

test('云端清空后可主动导入本地备份，已有账本和分享页不能触发导入', async () => {
  let reads = 0;
  const p = page({ getStorageSync() { reads += 1; return ledger(); } }, async () => ({ ledger: null, revision: 2 }));
  await p.onLoad();
  assert.equal(reads, 0);
  assert.equal(p.data.migration, false);
  p.onImportBackup();
  assert.equal(reads, 1);
  assert.equal(p.data.migration, true);
  p.setData({ migration: false, ready: true });
  p.onImportBackup();
  assert.equal(reads, 1);
  p.setData({ ready: false, readOnly: true });
  p.onImportBackup();
  assert.equal(reads, 1);
});

test('保存重试沿用请求号，冲突保留输入并阻止覆盖', async () => {
  const ids = [];
  const p = page({}, async (action, value) => { ids.push(value.requestId); throw Object.assign(new Error('请刷新'), { code: ids.length === 1 ? 'NETWORK' : 'CONFLICT' }); });
  p.revision = 1;
  p.setData({ cloudReady: true, note: '保留输入' });
  assert.equal(await p.commit(ledger()), false);
  assert.equal(await p.commit(ledger()), false);
  assert.equal(ids[0], ids[1]);
  assert.equal(p.data.conflict, true);
  assert.equal(p.data.note, '保留输入');
  assert.equal(await p.commit(ledger()), false);
  assert.equal(ids.length, 2);
});

test('云端调用失败不伪装成功，前后端校验逻辑保持一致', async () => {
  await assert.rejects(request({}, 'load'), /升级微信/);
  await assert.rejects(request({ cloud: { init() {}, async callFunction() { throw new Error('网络'); } } }, 'save'), /连接失败/);
  await assert.rejects(request({ cloud: { init() {}, async callFunction() { return { result: { ok: false, code: 'CONFLICT', message: '冲突' } }; } } }, 'save'), { code: 'CONFLICT' });
  assert.equal(fs.readFileSync(path.join(__dirname, '../cloudfunctions/aaLedger/ledger.js'), 'utf8'), fs.readFileSync(path.join(__dirname, '../miniprogram/utils/aa-ledger.js'), 'utf8'));
});
