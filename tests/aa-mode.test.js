const test = require('node:test');
const assert = require('node:assert/strict');
const createPage = require('../miniprogram/pages/tools/aa-ledger/controller');
const { createLedger } = require('../miniprogram/utils/aa-ledger');
const { localRequest, LOCAL_PREFIX } = require('../miniprogram/utils/aa-local');

function device() {
  const storage = new Map();
  const calls = [];
  let apiResult = () => { throw new Error('cloud function not found'); };
  return {
    storage, calls,
    cloud: {
      init() {},
      async callFunction({ data }) {
        calls.push(data);
        return { result: await apiResult(data) };
      },
    },
    getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
    getStorageSync: key => structuredClone(storage.get(key)),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    showModal(options) { this.modal = options; },
    navigateTo({ url }) { this.url = url; },
    navigateBack() { this.back = true; },
    showToast() {},
    nextTick(fn) { fn(); },
    respond(fn) { apiResult = fn; },
  };
}

async function open(api, options = {}) {
  const page = createPage(api);
  page.setData = patch => Object.assign(page.data, patch);
  page.prepareInvitationCover = async () => '/mock/cover.png';
  await page.onLoad(options);
  await page.onShow();
  return page;
}

function event(dataset = {}) {
  return { currentTarget: { dataset } };
}

async function switchLocal(api, page) {
  page.onSwitchMode();
  assert.ok(api.modal.confirmText.length <= 4);
  await api.modal.success({ confirm: true });
}

async function createBook(page) {
  page.setData({ titleInput: '露营', creatorIndex: 0, familyDraft: [{ name: '甲' }, { name: '乙' }] });
  await page.onNewBookSubmit();
}

test('云函数失效时阻止空列表，取消不切换，重试恢复原有云端列表', async () => {
  const api = device();
  const page = await open(api);
  assert.equal(page.data.blocked, true);
  assert.match(page.data.cloudProblem, /云服务/);
  assert.equal(page.data.localMode, false);
  page.onSwitchMode();
  assert.match(api.modal.content, /不支持邀请或同步/);
  await api.modal.success({ confirm: false });
  assert.equal(api.storage.size, 0);
  api.respond(() => ({ ok: true, data: { books: [{ id: 'cloud-1', total: 123 }] } }));
  await page.onRetryConnection();
  assert.equal(page.data.cloudProblem, '');
  assert.equal(page.data.blocked, false);
  assert.equal(page.data.books[0].amount, '1.23');
  api.respond(() => ({ ok: false, code: 'SERVER' }));
  await page.onPullDownRefresh();
  assert.equal(page.data.blocked, false);
  assert.equal(page.data.books[0].id, 'cloud-1');
  assert.match(page.data.cloudProblem, /云服务/);
  await switchLocal(api, page);
  assert.deepEqual(page.data.books, []);
  assert.equal(page.data.localMode, true);
});

test('切换后可在无云能力的设备记账、编辑、标记转账、管理成员和删除，重进仍为本地模式', async () => {
  const api = device();
  const list = await open(api);
  await switchLocal(api, list);
  assert.equal(list.data.localMode, true);
  assert.equal(list.data.cloudReady, false);
  list.onNewBook();
  assert.match(api.url, /new=1&local=1/);
  const page = await open(api, { new: '1', local: '1' });
  await createBook(page);
  assert.equal(page.data.ready, true);
  assert.equal(page.data.memberIndex, 0);
  const id = page.ledgerId;
  assert.match(id, /^local-/);
  await page.onAdd(event());
  page.setData({ payer: 1, note: '午餐', amount: '40.50' });
  await page.onSave();
  assert.equal(page.data.total, '40.50');
  assert.equal(page.data.transfers[0].amount, '20.25');
  await page.onAdd(event({ id: page.data.expenses[0].id }));
  page.setData({ note: '晚餐' });
  await page.onSave();
  page.onTransferStatus(event({ index: 0 }));
  await api.modal.success({ confirm: true });
  await page.onPullDownRefresh();
  assert.equal(page.data.transfers[0].paid, true);
  await page.onMembersOpen();
  await page.onPrepareShare();
  assert.equal(page.data.invitationPanel, false);
  assert.equal(page.data.shareReady, false);
  assert.equal(page.onShareAppMessage().path, '/pages/index/index');
  const reopened = await open(api);
  assert.equal(reopened.data.localMode, true);
  assert.equal(reopened.data.books[0].amount, '40.50');
  reopened.onOpenBook(event({ id }));
  assert.ok(api.url.endsWith('id=' + id + '&local=1'));
  reopened.onManageBook(event({ id }));
  assert.ok(api.url.endsWith('id=' + id + '&manage=1&local=1'));
  const manage = await open(api, { id, local: '1', manage: '1' });
  assert.equal(manage.data.expenses[0].note, '晚餐');
  manage.onInlineMemberName({ currentTarget: { dataset: { index: 1 } }, detail: { value: '小乙' } });
  await manage.onSaveConfiguration();
  assert.equal(api.back, true);
  assert.equal(localRequest(api, 'load', { ledgerId: id }).ledger.members[1], '小乙');
  await reopened.onShow();
  reopened.onDeleteBook(event({ id }));
  assert.match(api.modal.title, /本地/);
  await api.modal.success({ confirm: true });
  assert.deepEqual(localRequest(api, 'list').books, []);
  assert.deepEqual(api.calls.map(item => item.action), ['list']);
});

test('切回云端失败保留本地模式和记录，恢复后两份列表互不覆盖且不上传', async () => {
  const api = device();
  const list = await open(api);
  await switchLocal(api, list);
  const local = await open(api, { new: '1', local: '1' });
  await createBook(local);
  await list.onShow();
  const id = local.ledgerId;
  await list.onSwitchMode();
  assert.match(list.data.error, /已保留本地模式/);
  assert.equal(list.data.books[0].id, id);
  assert.equal((await open(api)).data.localMode, true);
  api.respond(() => ({ ok: true, data: { books: [{ id: 'remote', title: '露营', total: 900 }] } }));
  await list.onSwitchMode();
  assert.equal(list.data.localMode, false);
  assert.equal((await open(api)).data.books[0].id, 'remote');
  await switchLocal(api, list);
  assert.equal(list.data.books[0].id, id);
  assert.equal(list.data.books[0].amount, '0.00');
  assert.ok(api.calls.every(item => item.action === 'list' && Object.keys(item).length === 1));
});

test('新建云账本失败后可保留表单切到本机，重新生成独立编号', async () => {
  const api = device();
  const page = await open(api, { new: '1' });
  const original = page.ledgerId;
  assert.match(page.data.cloudProblem, /云服务/);
  await createBook(page);
  assert.equal(page.data.ready, false);
  assert.equal(page.data.familyDraft.length, 2);
  await switchLocal(api, page);
  assert.notEqual(page.ledgerId, original);
  assert.equal(page.data.titleInput, '露营');
  assert.equal(page.data.creatorIndex, 0);
  await page.onNewBookSubmit();
  assert.equal(page.data.ready, true);
  assert.equal(localRequest(api, 'list').books[0].title, '露营');
  assert.deepEqual(api.calls.map(item => item.action), ['getProfile', 'save']);
});

test('云端支出写入失败，另存失败保留云端编辑状态，确认成功后草稿可继续保存到副本', async () => {
  const api = device();
  const ledger = createLedger('云端账本', ['甲', '乙']);
  ledger.expenses.push({ id: 'lunch', note: '午餐', payer: 0, cents: 1000, participants: [0, 1] });
  api.respond(({ action }) => action === 'load'
    ? { ok: true, data: { ledger, memberIndex: 1, revision: 5, shareToken: 'secret', avatars: { 1: 'avatar-url' }, transferStatus: { paid: [true] } } }
    : { ok: false, code: 'SERVER' });
  const page = await open(api, { id: 'cloud-1' });
  assert.equal(page.data.cloudProblem, '');
  await page.onAdd(event());
  page.setData({ note: '门票', amount: '20', payer: 1 });
  await page.onSave();
  assert.equal(page.data.editing, true);
  assert.match(page.data.cloudProblem, /云服务/);
  const write = api.setStorageSync;
  api.setStorageSync = () => { throw new Error('full'); };
  await switchLocal(api, page);
  assert.equal(page.ledgerId, 'cloud-1');
  assert.equal(page.data.localMode, false);
  assert.match(page.data.error, /存储空间/);
  api.setStorageSync = write;
  await switchLocal(api, page);
  assert.equal(page.data.localMode, true);
  assert.equal(page.data.transferStatus.paid[0], true);
  assert.equal(page.data.shareToken, '');
  assert.equal(page.data.editing, true);
  assert.equal(page.data.note, '门票');
  assert.equal(page.data.total, '10.00');
  await page.onSave();
  await page.onRetry();
  assert.equal(page.data.total, '30.00');
  assert.equal(page.data.memberIndex, 1);
  assert.doesNotMatch(JSON.stringify(api.storage.get(LOCAL_PREFIX + page.ledgerId)), /secret|avatar-url/);
  assert.equal(api.calls.filter(item => item.action === 'save').length, 1);
  assert.equal(ledger.expenses.length, 1);
});

test('参与和分享入口始终校验云端身份，不可借本地模式查看或复制他人的账目', async () => {
  const api = device();
  await switchLocal(api, await open(api));
  const page = await open(api, { share: 'invite', local: '1' });
  assert.equal(page.data.localMode, false);
  assert.equal(page.data.blocked, true);
  assert.equal(api.calls.at(-1).action, 'joinOptions');
  await switchLocal(api, page);
  assert.equal(api.url, '/pages/tools/aa-ledger/index');
  assert.equal(page.data.readOnly, true);
  assert.deepEqual(localRequest(api, 'list').books, []);
  api.respond(() => ({ ok: false, code: 'CLAIM', message: '请先绑定' }));
  await page.onRetryConnection();
  assert.equal(page.data.invitationUnavailable, true);
  assert.equal(page.data.cloudProblem, '');
  const joined = await open(api, { member: 'joined' });
  assert.equal(api.calls.at(-1).action, 'viewMember');
  assert.equal(joined.data.invitationUnavailable, true);
  assert.equal(joined.data.localMode, false);
});

test('权限错误、冲突和本地读写失败不会被当成云服务故障', async () => {
  const api = device();
  api.respond(() => ({ ok: false, code: 'AUTH', message: '未授权' }));
  const page = await open(api);
  assert.equal(page.data.error, '未授权');
  assert.equal(page.data.cloudProblem, '');
  api.respond(() => ({ ok: false, code: 'CONFLICT', message: '版本冲突' }));
  const book = await open(api, { new: '1' });
  await createBook(book);
  assert.equal(book.data.conflict, true);
  assert.equal(book.data.cloudProblem, '');
  api.getStorageInfoSync = () => { throw new Error('unavailable'); };
  const local = await open(api, { local: '1' });
  assert.equal(local.data.blocked, true);
  assert.match(local.data.error, /本地/);
  assert.equal(local.data.cloudProblem, '');
});

test('从明细返回时优先采用刚切换的本地模式，迟到的云端刷新不能替换列表', async () => {
  const api = device();
  api.respond(() => ({ ok: true, data: { books: [{ id: 'cloud', total: 1000 }] } }));
  const list = await open(api);
  let finish;
  api.respond(({ action }) => action === 'list'
    ? new Promise(resolve => { finish = resolve; })
    : { ok: false, code: 'SERVER' });
  const pending = list.onPullDownRefresh();
  const page = await open(api, { new: '1' });
  await switchLocal(api, page);
  await createBook(page);
  await list.onShow();
  finish({ ok: true, data: { books: [{ id: 'late', total: 2000 }] } });
  await pending;
  assert.equal(list.data.books[0].id, page.ledgerId);
  assert.equal(list.data.localMode, true);
  assert.equal(list.data.loading, false);
  assert.equal(list.data.busy, false);
});

test('无法写入偏好时仍能读取本地账本，支出未能写入时保留草稿并提示', async () => {
  const api = device();
  delete api.cloud;
  const book = await open(api, { new: '1', local: '1' });
  await createBook(book);
  const list = await open(api);
  api.setStorageSync = () => { throw new Error('full'); };
  await switchLocal(api, list);
  assert.match(list.data.error, /重启前有效/);
  assert.equal(list.data.books[0].id, book.ledgerId);
  assert.equal((await open(api)).data.localMode, true);
  await book.onAdd(event());
  book.setData({ note: '交通', amount: '50', payer: 1 });
  await book.onSave();
  assert.equal(book.data.editing, true);
  assert.equal(book.data.note, '交通');
  assert.equal(book.data.total, '0.00');
  assert.match(book.data.error, /存储空间/);
  assert.equal(book.data.cloudProblem, '');
});

test('删除支出时云服务不可用，保留原支出并移开遮挡切换入口的明细弹窗', async () => {
  const api = device();
  const ledger = createLedger('周末聚餐', ['甲', '乙']);
  ledger.expenses.push({ id: 'lunch', note: '午餐', payer: 1, cents: 200, participants: [0, 1] });
  api.respond(({ action }) => action === 'load'
    ? { ok: true, data: { revision: 1, ledger } }
    : { ok: false, code: 'SERVER' });
  const page = await open(api, { id: 'cloud' });
  const lunch = event({ id: 'lunch' });
  page.onExpenseDetail(lunch);
  assert.ok(page.data.detail);
  page.onDelete(lunch);
  await api.modal.success({ confirm: true });
  assert.equal(page.data.detail, null);
  assert.equal(page.data.expenses.length, 1);
  assert.match(page.data.cloudProblem, /云服务/);
});
