const test = require('node:test');
const assert = require('node:assert/strict');
const { createLedger, STORAGE_KEY } = require('../miniprogram/utils/aa-ledger');
const { localRequest, LOCAL_PREFIX } = require('../miniprogram/utils/aa-local');

function storage() {
  const entries = new Map([[STORAGE_KEY, '旧版账本'], ['few-tools:tool-order:v1', ['aa-ledger']]]);
  return {
    getStorageInfoSync: () => ({ keys: [...entries.keys()] }),
    getStorageSync: key => structuredClone(entries.get(key)),
    setStorageSync: (key, value) => entries.set(key, structuredClone(value)),
    removeStorageSync: key => entries.delete(key),
  };
}

function create(api, ledgerId = 'local-a') {
  const ledger = createLedger('聚餐', ['小明', '小李', '小陈']);
  ledger.expenses.push({ id: '1', note: '饭钱', cents: 1001, payer: 1, participants: [0, 1, 2] });
  return localRequest(api, 'save', { ledgerId, revision: 0, ledger, creatorIndex: 1 });
}

test('本地列表只读取本机模式的账本，允许同名账本独立增删改查', () => {
  const api = storage();
  assert.deepEqual(localRequest(api, 'list').books, []);
  const first = create(api);
  const other = create(api, 'local-b');
  assert.equal(first.memberIndex, 1);
  assert.equal(first.revision, 1);
  const { books } = localRequest(api, 'list');
  assert.equal(books.length, 2);
  assert.deepEqual(books.find(item => item.id === 'local-a'), {
    id: 'local-a', title: '聚餐', revision: 1, updatedAt: first.updatedAt, members: 3, expenses: 1, total: 1001,
  });
  const ledgerId = 'local-a';
  const next = localRequest(api, 'save', { ledgerId, revision: 1, creatorIndex: 0, ledger: { ...first.ledger, title: '周末', expenses: [] } });
  assert.equal(next.memberIndex, 1);
  assert.equal(next.revision, 2);
  assert.deepEqual(localRequest(api, 'load', { ledgerId }), next);
  assert.throws(() => create(api), { code: 'CONFLICT' });
  for (const action of ['save', 'delete']) {
    assert.throws(() => localRequest(api, action, { ledgerId, revision: 1, ledger: first.ledger }), { code: 'CONFLICT' });
  }
  localRequest(api, 'delete', { ledgerId, revision: 2 });
  assert.throws(() => localRequest(api, 'load', { ledgerId }), { code: 'NOT_FOUND' });
  assert.throws(() => localRequest(api, 'save', { ledgerId, revision: 2, ledger: first.ledger }), { code: 'NOT_FOUND' });
  assert.deepEqual(localRequest(api, 'load', { ledgerId: 'local-b' }), other);
  assert.deepEqual(api.getStorageInfoSync().keys, [STORAGE_KEY, 'few-tools:tool-order:v1', LOCAL_PREFIX + 'local-b']);
});

test('本地转账标记独立校验版本，修改备注保留，分组或负责人改变转账方案时重置', () => {
  const api = storage();
  const ledgerId = 'local-a';
  const { transferStatus, ledger } = create(api);
  const mark = (status, index = 0) => localRequest(api, 'setTransferStatus', { ledgerId, key: status.key, version: status.version, index, paid: true });
  assert.throws(() => mark(transferStatus, 2), { code: 'INVALID' });
  assert.throws(() => mark({ ...transferStatus, key: '' }), { code: 'CONFLICT' });
  const paid = mark(transferStatus);
  assert.deepEqual(paid.paid, [true, false]);
  assert.throws(() => mark(transferStatus), { code: 'CONFLICT' });
  ledger.expenses[0].note = '晚饭';
  assert.deepEqual(localRequest(api, 'save', { ledgerId, ledger, revision: 1 }).transferStatus, paid);
  const family = { ...ledger, settlementMode: 'family', familyNames: ['甲', '乙', '甲'], familyRepresentatives: [0, 1] };
  const grouped = localRequest(api, 'save', { ledgerId, revision: 2, ledger: family });
  assert.deepEqual(grouped.transferStatus.paid, [false]);
  const previous = mark(grouped.transferStatus);
  const changed = localRequest(api, 'save', { ledgerId, revision: 3, ledger: { ...family, familyRepresentatives: [2, 1] } });
  assert.deepEqual(changed.transferStatus.paid, [false]);
  assert.throws(() => mark(previous), { code: 'CONFLICT' });
  assert.deepEqual(localRequest(api, 'load', { ledgerId }), changed);
});

test('拒绝非本地编号、协作操作、无效身份及损坏的支出，不写入存储', () => {
  const api = storage();
  for (const id of ['legacy', '', 'local-', 'local-../', 'cloud-abc']) assert.throws(() => create(api, id), { code: 'INVALID' });
  const ledgerId = 'local-a';
  assert.throws(() => localRequest(api, 'privateShare', { ledgerId }), { code: 'INVALID' });
  const ledger = createLedger('晚餐', ['甲', '乙']);
  assert.throws(() => localRequest(api, 'save', { ledgerId, revision: 0, ledger, creatorIndex: 2 }), { code: 'INVALID' });
  ledger.expenses.push({ id: '1', note: '晚餐', cents: 0, payer: 0, participants: [0] });
  assert.throws(() => localRequest(api, 'save', { ledgerId, revision: 0, ledger, creatorIndex: 0 }), /支出数据无效/);
  assert.deepEqual(localRequest(api, 'list').books, []);
});

test('部分记录异常时仍可打开其他账本，全部异常时不伪装为空列表', () => {
  const api = storage();
  const ledgerId = 'local-a';
  const first = create(api);
  const broken = { ...first, transferStatus: { ...first.transferStatus, paid: [] } };
  api.setStorageSync(LOCAL_PREFIX + ledgerId, broken);
  assert.throws(() => localRequest(api, 'list'), { code: 'STORAGE' });
  assert.throws(() => localRequest(api, 'save', { ledgerId, ledger: first.ledger, revision: 1 }), { code: 'STORAGE' });
  assert.throws(() => create(api), { code: 'CONFLICT' });
  assert.deepEqual(api.getStorageSync(LOCAL_PREFIX + ledgerId), broken);
  create(api, 'local-b');
  const { books, warning } = localRequest(api, 'list');
  assert.deepEqual(books.map(item => item.id), ['local-b']);
  assert.match(warning, /原记录已保留/);
});

test('本地读取、容量和删除失败给出中文提示，原账本保持不变', () => {
  const api = storage();
  const ledgerId = 'local-a';
  const { ledger } = create(api);
  const original = localRequest(api, 'load', { ledgerId });
  const fail = () => { throw new Error('Storage unavailable'); };
  const unavailable = { getStorageSync: fail, getStorageInfoSync: fail };
  assert.throws(() => localRequest(unavailable, 'list'), /无法读取/);
  assert.throws(() => localRequest(unavailable, 'load', { ledgerId }), /读取失败/);
  api.setStorageSync = fail;
  api.removeStorageSync = fail;
  ledger.expenses = [];
  assert.throws(() => localRequest(api, 'save', { ledgerId, revision: 1, ledger }), /存储空间/);
  assert.throws(() => localRequest(api, 'delete', { ledgerId, revision: 1 }), /删除失败/);
  assert.deepEqual(localRequest(api, 'load', { ledgerId }), original);
});

test('云账本复制到本机保留分组、本人和转账标记，过滤云端身份、邀请和绑定数据', () => {
  const api = storage();
  const ledgerId = 'local-copy';
  const original = {
    ...createLedger('聚餐', ['甲', '乙', '丙']),
    settlementMode: 'family', familyNames: ['一组', '二组', '一组'], familyRepresentatives: [0, 1], freeMembers: [2],
    expenses: [{ id: '1', note: '午饭', cents: 1001, payer: 1, participants: [0, 1, 2], paidAt: 1234 }],
  };
  const ledger = {
    ...original, shareToken: '云端邀请', claims: { owner: '绑定' }, avatars: { 1: '云端头像' },
    expenses: [{ ...original.expenses[0], creator: '云端身份', token: '分享凭证' }],
  };
  const payload = { ledgerId, ledger, creatorIndex: 0, paid: [true], revision: 123, shareToken: '邀请' };
  const result = localRequest(api, 'copy', payload);
  assert.deepEqual(result.ledger, original);
  assert.equal(result.memberIndex, 0);
  assert.equal(result.revision, 1);
  assert.deepEqual(result.transferStatus.paid, [true]);
  assert.equal(ledger.expenses[0].creator, '云端身份');
  assert.deepEqual(api.getStorageSync(LOCAL_PREFIX + ledgerId), result);
  assert.doesNotMatch(JSON.stringify(result), /云端|绑定|凭证|邀请/);
  assert.throws(() => localRequest(api, 'copy', payload), { code: 'CONFLICT' });
  payload.paid[0] = false;
  assert.deepEqual(localRequest(api, 'load', { ledgerId }), result);
});

test('旧账本副本保留未关联身份，缺省转账状态全部未转账，普通新建仍须选择本人', () => {
  const api = storage();
  const ledgerId = 'local-legacy';
  const { ledger } = create(api);
  const payload = { ledgerId, ledger, creatorIndex: null };
  assert.throws(() => localRequest(api, 'save', { ...payload, revision: 0 }), { code: 'INVALID' });
  for (const paid of [[true], [true, 1], null]) {
    assert.throws(() => localRequest(api, 'copy', { ...payload, paid }), { code: 'INVALID' });
  }
  const copy = localRequest(api, 'copy', payload);
  assert.deepEqual(copy.transferStatus.paid, [false, false]);
  assert.equal(copy.memberIndex, null);
  const saved = localRequest(api, 'save', { ledgerId, creatorIndex: 1, revision: 1, ledger: { ...ledger, title: '继续记账' } });
  assert.equal(saved.memberIndex, null);
  assert.deepEqual(localRequest(api, 'load', { ledgerId }), saved);
});
