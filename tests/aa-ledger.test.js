const test = require('node:test');
const assert = require('node:assert/strict');
const { amountToCents, createLedger, restoreLedger, summarize, paymentFields, parsePaymentTime, sortExpenses } = require('../miniprogram/utils/aa-ledger');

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

test('付款时间采用本地日期时间，拒绝溢出日期和无效时间，兼容旧记录', () => {
  const time = parsePaymentTime('2024-02-29', '13:45');
  assert.deepEqual(paymentFields(time), { paymentDate: '2024-02-29', paymentTime: '13:45' });
  for (const [date, clock] of [['2023-02-29', '13:45'], ['2024-01-01', '24:00'], ['', '12:00'], ['2024-01-01', '12:60']]) assert.throws(() => parsePaymentTime(date, clock));
  const ledger = createLedger('测试', ['甲', '乙']);
  const expense = { id: '1', note: '车费', cents: 100, payer: 0, participants: [0, 1] };
  ledger.expenses = [expense];
  assert.equal(restoreLedger(ledger).expenses[0].paidAt, undefined);
  ledger.expenses = [{ ...expense, paidAt: time }];
  assert.equal(restoreLedger(ledger).expenses[0].paidAt, time);
  for (const paidAt of [null, '2024-01-01', NaN, Infinity]) assert.throws(() => restoreLedger({ ...ledger, expenses: [{ ...expense, paidAt }] }));
});

test('时间线按付款时间倒序，同时间按记录倒序，未知时间置后且不改变原数组', () => {
  const expenses = [{ id: '旧' }, { id: '后付', paidAt: 2000 }, { id: '先付', paidAt: 1000 }, { id: '同刻', paidAt: 2000 }];
  assert.deepEqual(sortExpenses(expenses, 'record').map((item) => item.id), ['同刻', '先付', '后付', '旧']);
  assert.deepEqual(sortExpenses(expenses, 'timeline').map((item) => item.id), ['同刻', '后付', '先付', '旧']);
  assert.deepEqual(expenses.map((item) => item.id), ['旧', '后付', '先付', '同刻']);
});
