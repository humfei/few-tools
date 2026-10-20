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

test('已确认成员只能改自己的名字，更新版本和目录，原分享保留且旧保存不能覆盖', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'rename-book';
  const save = { action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'rename-save-001' };
  await run(save);
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  const rename = (name, user = '成员') => run({ action: 'renameSelf', token, name, index: 0, OPENID: '创建人' }, user);
  assert.equal((await rename('新名字')).code, 'CLAIM');
  await run({ action: 'requestClaim', token, index: 1 }, '成员');
  assert.equal((await rename('新名字')).code, 'CLAIM');
  const claim = (await run({ action: 'bindings', ledgerId })).data.claims[0];
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'confirm' });
  for (const name of ['', '甲', '字'.repeat(13)]) assert.equal((await rename(name)).code, 'INVALID');
  assert.equal((await rename(' 小林 ')).ok, true);
  assert.equal((await rename('小林')).ok, true);
  const current = (await run({ action: 'load', ledgerId })).data;
  assert.deepEqual(current.ledger.members, ['甲', '小林']);
  assert.deepEqual(current.ledger.expenses, ledger().expenses);
  assert.equal(current.revision, 2);
  assert.equal((await run({ action: 'list' })).data.books[0].revision, 2);
  assert.equal((await run(save)).code, 'CONFLICT');
  assert.deepEqual((await run({ action: 'viewShare', token }, '成员')).data.ledger.members, ['甲', '乙']);
  const newToken = (await run({ action: 'share', ledgerId, revision: 2 })).data.shareToken;
  assert.deepEqual((await run({ action: 'viewShare', token: newToken }, '成员')).data.ledger.members, ['甲', '小林']);
  assert.equal((await rename('其他名字')).code, 'SHARE');
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'revoke' });
  assert.equal((await run({ action: 'renameSelf', token: newToken, name: '其他名字' }, '成员')).code, 'CLAIM');
});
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

test('改名弹窗仅确认成员可用，取消和无效输入不保存，失败不提示成功', async () => {
  const modals = [];
  const toasts = [];
  const calls = [];
  let failure = false;
  const p = page({ showModal: (value) => modals.push(value), showToast: (value) => toasts.push(value) }, async (action, payload) => {
    calls.push({ action, ...payload });
    if (failure) throw new Error('这个名字已有人使用');
    return { name: payload.name };
  });
  p.options = { share: 'a'.repeat(48) };
  p.setData({ readOnly: true, identity: { status: 'pending' } });
  p.onRenameSelf();
  assert.equal(modals.length, 0);
  p.setData({ identity: { status: 'confirmed' } });
  p.onRenameSelf();
  const dialog = modals[0];
  assert.equal(dialog.editable, true);
  await dialog.success({ confirm: false });
  await dialog.success({ confirm: true, content: '  ' });
  assert.equal(calls.length, 0);
  assert.equal(toasts.length, 1);
  await dialog.success({ confirm: true, content: ' 小林 ' });
  assert.deepEqual(calls, [{ action: 'renameSelf', token: p.options.share, name: '小林' }]);
  assert.equal(modals[1].title, '名称已修改');
  assert.equal(p.data.busy, false);
  failure = true;
  await dialog.success({ confirm: true, content: '小明' });
  assert.equal(p.data.error, '这个名字已有人使用');
  assert.equal(modals.length, 2);
  assert.equal(p.data.busy, false);
});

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
  await p.onLoad({ id: 'legacy' });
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
  await other.onLoad({ id: 'legacy' });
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
  await p.onLoad({ id: 'legacy' });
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
  await assert.rejects(request({}, 'load'), /更新微信/);
  await assert.rejects(request({ cloud: { init() {}, async callFunction() { throw new Error('网络'); } } }, 'save'), /连接失败/);
  await assert.rejects(request({ cloud: { init() {}, async callFunction() { return { result: { ok: false, code: 'CONFLICT', message: '冲突' } }; } } }, 'save'), { code: 'CONFLICT' });
  assert.equal(fs.readFileSync(path.join(__dirname, '../cloudfunctions/aaLedger/ledger.js'), 'utf8'), fs.readFileSync(path.join(__dirname, '../miniprogram/utils/aa-ledger.js'), 'utf8'));
});


test('多账本独立保存、列表兼容旧账本和旧分享，同名账本不覆盖', async () => {
  const handle = createHandler(database());
  const run = async (event, user = '甲') => handle(event, context(user));
  await run({ action: 'save', ledger: ledger(), revision: 0, requestId: 'legacy-0001' });
  const oldToken = (await run({ action: 'share', revision: 1 })).data.shareToken;
  for (const ledgerId of ['trip-0001', 'trip-0002']) {
    const saved = await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'create-0001' });
    assert.equal(saved.data.revision, 1);
  }
  const books = (await run({ action: 'list' })).data.books;
  assert.equal(books.length, 3);
  assert.deepEqual(new Set(books.map((item) => item.id)), new Set(['legacy', 'trip-0001', 'trip-0002']));
  assert.equal(books[0].total, 10000);
  assert.equal(books[0].ledger, undefined);
  assert.equal((await run({ action: 'viewShare', token: oldToken }, '乙')).data.ledger.title, '出游');
  assert.equal((await run({ action: 'list', ownerId: '甲' }, '乙')).data.books.length, 0);
  assert.equal((await run({ action: 'load', ledgerId: 'trip-0001' }, '乙')).code, 'NOT_FOUND');
  const first = (await run({ action: 'share', ledgerId: 'trip-0001', revision: 1 })).data.shareToken;
  const second = (await run({ action: 'share', ledgerId: 'trip-0002', revision: 1 })).data.shareToken;
  await run({ action: 'revoke', ledgerId: 'trip-0001', revision: 1 });
  assert.equal((await run({ action: 'viewShare', token: first }, '乙')).code, 'SHARE');
  assert.equal((await run({ action: 'viewShare', token: second }, '乙')).ok, true);
  const update = { action: 'save', ledgerId: 'trip-0002', revision: 1, requestId: 'update-0001', ledger: { ...ledger(), title: '第二次旅行' } };
  assert.equal((await run(update)).data.revision, 2);
  assert.equal((await run(update)).data.revision, 2);
  assert.equal((await run({ ...update, requestId: 'update-0002' })).code, 'CONFLICT');
  assert.equal((await run({ action: 'load', ledgerId: 'trip-0001' })).data.ledger.title, '出游');
  assert.equal((await run({ action: 'list' })).data.books.find((item) => item.id === 'trip-0002').title, '第二次旅行');
  assert.equal((await run({ action: 'load', ledgerId: '../trip-0001' })).code, 'INVALID');
});

test('新建账本失败重试复用编号，保存后刷新仍打开本账本，列表只读摘要', async () => {
  const handle = createHandler(database());
  let offline = false;
  const call = async (action, payload) => {
    if (offline) throw new Error('网络断开');
    const result = await handle({ action, ...payload }, context('甲'));
    if (!result.ok) throw Object.assign(new Error(result.message), { code: result.code });
    return result.data;
  };
  const p = page({}, call);
  await p.onLoad({ new: '1' });
  const id = p.ledgerId;
  offline = true;
  assert.equal(await p.commit(ledger()), false);
  offline = false;
  assert.equal(await p.commit(ledger()), true);
  assert.equal(p.ledgerId, id);
  await p.onRetry();
  assert.equal(p.data.title, '出游');
  const q = page({}, call);
  await q.onLoad({ new: '1' });
  assert.notEqual(q.ledgerId, id);
  await q.commit({ ...ledger(), title: '下次旅行' });
  const list = page({ getStorageSync() { assert.fail('列表不读旧备份'); } }, call);
  await list.onLoad();
  assert.equal(list.data.listMode, true);
  assert.equal(list.data.books.length, 2);
  assert.equal(list.data.books.find((item) => item.id === id).amount, '100.00');
  assert.equal((await call('load', { ledgerId: id })).ledger.title, '出游');
  offline = true;
  await list.loadBooks();
  assert.equal(list.data.blocked, true);
  assert.equal(list.data.books.length, 2);
});


test('删除单本账本撤销分享且可重试，不影响其他账本，过期修改不能恢复已删账本', async () => {
  const handle = createHandler(database());
  const run = (event, user = '甲') => handle(event, context(user));
  for (const ledgerId of ['legacy', 'trip-0001']) await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'create-0001' });
  const token = (await run({ action: 'share', ledgerId: 'trip-0001', revision: 1 })).data.shareToken;
  const remove = { action: 'delete', ledgerId: 'trip-0001', revision: 1, requestId: 'delete-0001' };
  assert.equal((await run(remove, '乙')).code, 'NOT_FOUND');
  assert.equal((await run({ ...remove, revision: 0 })).code, 'CONFLICT');
  assert.equal((await run({ action: 'list' })).data.books.length, 2);
  assert.equal((await run(remove)).ok, true);
  assert.equal((await run(remove)).ok, true);
  assert.equal((await run({ action: 'load', ledgerId: 'trip-0001' })).code, 'NOT_FOUND');
  assert.equal((await run({ action: 'viewShare', token }, '乙')).code, 'SHARE');
  assert.equal((await run({ action: 'list' })).data.books.length, 1);
  assert.equal((await run({ action: 'save', ledgerId: 'trip-0001', ledger: ledger(), revision: 2, requestId: 'revive-0001' })).code, 'NOT_FOUND');
  assert.equal((await run({ action: 'delete', ledgerId: 'legacy', revision: 1, requestId: 'delete-0002' })).ok, true);
  assert.equal((await run({ action: 'list' })).data.books.length, 0);
});

test('删除确认取消不发请求，失败保留列表，重试沿用请求号', async () => {
  let modal;
  let fail = true;
  const calls = [];
  const p = page({ showModal(value) { modal = value; } }, async (action, payload) => {
    calls.push({ action, ...payload });
    if (fail) throw new Error('连接失败');
    return {};
  });
  p.setData({ listMode: true, books: [{ id: 'trip-0001', title: '旅行', revision: 1 }, { id: 'trip-0002', title: '聚餐', revision: 1 }] });
  const event = { currentTarget: { dataset: { id: 'trip-0001' } } };
  p.onDeleteBook(event);
  await modal.success({ confirm: false });
  assert.equal(calls.length, 0);
  assert.equal(p.data.busy, false);
  p.onDeleteBook(event);
  await modal.success({ confirm: true });
  assert.equal(p.data.books.length, 2);
  fail = false;
  p.onDeleteBook(event);
  await modal.success({ confirm: true });
  assert.equal(calls[0].requestId, calls[1].requestId);
  assert.equal(p.data.books.length, 1);
  assert.equal(p.data.books[0].id, 'trip-0002');
  assert.equal(p.data.busy, false);
});


test('家庭负责人保存到云端和分享，拒绝重复家庭或越界负责人', async () => {
  const handle = createHandler(database());
  const value = { ...ledger(), settlementMode: 'family', familyNames: ['家庭1', '家庭2'], familyRepresentatives: [0, 1] };
  const event = { action: 'save', ledgerId: 'family-0001', revision: 0, requestId: 'family-0001', ledger: value };
  assert.deepEqual((await handle(event, context('甲'))).data.ledger.familyRepresentatives, [0, 1]);
  const token = (await handle({ action: 'share', ledgerId: 'family-0001', revision: 1 }, context('甲'))).data.shareToken;
  assert.deepEqual((await handle({ action: 'viewShare', token }, context('乙'))).data.ledger.familyRepresentatives, [0, 1]);
  for (const indices of [[0, 0], [0, 2], [1]]) {
    assert.equal((await handle({ ...event, revision: 1, requestId: 'invalid-0001', ledger: { ...value, familyRepresentatives: indices } }, context('甲'))).code, 'INVALID');
  }
});


test('分享在服务端隐藏受邀姓名和参与明细，垫付、负责人及尾差仍正确', async () => {
  const { shareLedger } = require('../cloudfunctions/aaLedger/share-ledger');
  const { summarize } = require('../miniprogram/utils/aa-ledger');
  for (const payer of [0, 2]) {
    const source = { version: 1, title: '旅行', members: ['小明', '小林', '爷爷'], freeMembers: [2], settlementMode: 'family', familyNames: ['青松组', '晴川组', '青松组'], familyRepresentatives: [0, 1], expenses: [{ id: '1', note: '晚餐', cents: 101, payer, participants: [0, 1, 2] }] };
    const view = shareLedger(source);
    assert.ok(!JSON.stringify(view).includes('爷爷'));
    assert.equal(view.expenses[0].participants.length, 2);
    assert.deepEqual(summarize(view).accounts.map((row) => [row.name, row.paid, row.share, row.balance]), summarize(source).accounts.map((row) => [row.name, row.paid, row.share, row.balance]));
    assert.equal(source.members[2], '爷爷');
    const handle = createHandler(database());
    await handle({ action: 'save', ledger: source, revision: 0, requestId: 'privacy-0001' }, context('甲'));
    const token = (await handle({ action: 'share', revision: 1 }, context('甲'))).data.shareToken;
    const snapshot = await handle({ action: 'viewShare', token }, context('乙'));
    assert.ok(!JSON.stringify(snapshot).includes('爷爷'));
    assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger.members[2], '爷爷');
  }
  const source = { version: 1, title: '聚餐', members: ['小明', '爷爷'], freeMembers: [1], expenses: [{ id: '1', note: '餐费', cents: 100, payer: 0, participants: [0, 1] }] };
  assert.equal(summarize(shareLedger(source)).total, 100);
  const representative = { ...source, settlementMode: 'family', familyNames: ['青松组', '青松组'], familyRepresentatives: [1] };
  assert.ok(!JSON.stringify(shareLedger(representative)).includes('爷爷'));
});


test('认领使用可信账号且须创建人确认，受邀身份隐藏，其他成员完整，撤销恢复隐藏', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const source = { ...ledger(), members: ['小明', '小林', '爷爷'], freeMembers: [2], expenses: [{ ...ledger().expenses[0], participants: [0, 1, 2] }] };
  await run({ action: 'save', ledgerId: 'claim-book', ledger: source, revision: 0, requestId: 'claim-save-001' });
  const token = (await run({ action: 'share', ledgerId: 'claim-book', revision: 1 })).data.shareToken;
  const view = (user) => run({ action: 'viewShare', token }, user);
  assert.equal((await view('创建人')).data.identity.status, 'owner');
  assert.equal((await view('创建人')).data.hideInvited, false);
  assert.ok(!JSON.stringify((await view('访客')).data.ledger).includes('爷爷'));
  assert.equal((await run({ action: 'claimOptions', token }, '长辈账号')).data.members[2].name, '爷爷');
  const pending = await run({ action: 'requestClaim', token, index: 2, OPENID: '创建人' }, '长辈账号');
  assert.match(pending.data.code, /^\d{6}$/);
  assert.equal((await run({ action: 'requestClaim', token, index: 2 }, '长辈账号')).data.code, pending.data.code);
  assert.equal((await view('长辈账号')).data.identity.status, 'pending');
  let claims = (await run({ action: 'bindings', ledgerId: 'claim-book' })).data.claims;
  const invitedId = claims[0].id;
  assert.equal((await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: invitedId, decision: 'confirm' }, '访客')).code, 'NOT_FOUND');
  assert.equal((await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: invitedId, decision: 'confirm' })).ok, true);
  assert.equal((await view('长辈账号')).data.identity.status, 'confirmed');
  assert.equal((await view('长辈账号')).data.hideInvited, true);
  assert.ok(!JSON.stringify((await view('长辈账号')).data.ledger).includes('爷爷'));
  await run({ action: 'requestClaim', token, index: 0 }, '普通成员');
  claims = (await run({ action: 'bindings', ledgerId: 'claim-book' })).data.claims;
  const normalId = claims.find((item) => item.name === '小明').id;
  await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: normalId, decision: 'confirm' });
  assert.equal((await view('普通成员')).data.hideInvited, false);
  assert.ok(JSON.stringify((await view('普通成员')).data.ledger).includes('爷爷'));
  await run({ action: 'requestClaim', token, index: 0 }, '冒领账号');
  claims = (await run({ action: 'bindings', ledgerId: 'claim-book' })).data.claims;
  const duplicate = claims.find((item) => item.status === 'pending').id;
  assert.equal((await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: duplicate, decision: 'confirm' })).code, 'CLAIM');
  await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: normalId, decision: 'revoke' });
  assert.equal((await view('普通成员')).data.hideInvited, true);
  await run({ action: 'revoke', ledgerId: 'claim-book', revision: 1 });
  assert.equal((await run({ action: 'requestClaim', token, index: 1 }, '访客')).code, 'SHARE');
});


test('分享页认领提交后展示确认码，身份刷新后仍只读且不显示受邀姓名', async () => {
  const { shareLedger } = require('../cloudfunctions/aaLedger/share-ledger');
  const source = { ...ledger(), members: ['小明', '小林', '爷爷'], freeMembers: [2], expenses: [{ ...ledger().expenses[0], participants: [0, 1, 2] }] };
  const calls = [];
  const p = page({}, async (action, payload) => {
    calls.push({ action, ...payload });
    if (action === 'viewShare') return { ledger: shareLedger(source), hideInvited: true, identity: { status: 'confirmed' }, createdAt: Date.now() };
    if (action === 'claimOptions') return { members: source.members.map((name, index) => ({ name, index })) };
    if (action === 'requestClaim') return { code: '123456' };
    assert.fail('认领不应写入账目');
  });
  await p.onLoad({ share: 'a'.repeat(48) });
  await p.onClaimOpen();
  p.onClaimSelect({ detail: { value: '2' } });
  await p.onClaimSubmit();
  assert.equal(p.data.identity.code, '123456');
  assert.equal(p.data.claimPanel, false);
  await p.onRetry();
  assert.equal(p.data.identity.status, 'confirmed');
  assert.equal(p.data.readOnly, true);
  assert.equal(p.data.freeNamesText, '');
  assert.ok(!p.data.members.includes('爷爷'));
  assert.ok(!JSON.stringify(p.data.rows).includes('爷爷'));
  assert.equal(calls.find((item) => item.action === 'requestClaim').index, 2);
});
