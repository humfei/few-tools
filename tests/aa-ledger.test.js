const test = require('node:test');
const assert = require('node:assert/strict');
const { amountToCents, createLedger, restoreLedger, summarize } = require('../miniprogram/utils/aa-ledger');

test('金额精确到分且拒绝无效输入', () => {
  assert.equal(amountToCents('0.29'), 29);
  for (const value of ['', '0', '-1', '1.001', '1e2', '1000001']) assert.throws(() => amountToCents(value));
});
test('尾差按名单分配且支持垫付者不分摊', () => {
  const ledger = createLedger('聚餐', ['甲', '乙', '丙']);
  ledger.expenses = [{ id: '1', note: '餐费', cents: 100, payer: 2, participants: [1, 0, 2] }];
  assert.deepEqual(summarize(ledger).members.map((row) => row.share), [34, 33, 33]);
  ledger.expenses[0].participants = [0, 1];
  assert.deepEqual(summarize(ledger).members.map((row) => row.balance), [-50, -50, 100]);
});
test('多笔垫付的转账方案使每人余额归零', () => {
  const ledger = createLedger('旅行', ['甲', '乙', '丙', '丁']);
  ledger.expenses = [
    { id: '1', note: '住宿', cents: 12001, payer: 0, participants: [0, 1, 2, 3] },
    { id: '2', note: '打车', cents: 2300, payer: 2, participants: [1, 2] },
    { id: '3', note: '门票', cents: 900, payer: 3, participants: [0, 3] },
  ];
  const result = summarize(ledger);
  assert.equal(result.total, 15201);
  assert.equal(result.members.reduce((sum, row) => sum + row.share, 0), 15201);
  const balances = result.members.map((row) => row.balance);
  result.transfers.forEach(({ from, to, cents }) => { assert.ok(cents > 0); balances[from] += cents; balances[to] -= cents; });
  assert.deepEqual(balances, [0, 0, 0, 0]);
  assert.deepEqual(restoreLedger(ledger), ledger);
});
test('拒绝重复名字、越界成员和损坏记录', () => {
  assert.throws(() => createLedger('账本', ['甲', '甲']));
  const ledger = createLedger('账本', ['甲', '乙']);
  for (const participants of [[], [0, 0], [2]]) {
    ledger.expenses = [{ id: '1', note: '餐费', cents: 10, payer: 0, participants }];
    assert.throws(() => restoreLedger(ledger));
  }
  assert.throws(() => restoreLedger({}));
});
