const test = require('node:test');
const assert = require('node:assert/strict');
const { amountToCents, createLedger, restoreLedger, summarize, paymentFields, parsePaymentTime, sortExpenses, configureSettlement, configureFreeMembers } = require('../miniprogram/utils/aa-ledger');

test('逐笔分摊明细包含受邀成员，尾差及合计与结算一致', () => {
  const { expenseShares } = require('../miniprogram/utils/aa-ledger');
  const ledger = configureFreeMembers(createLedger('出游', ['甲', '乙', '丙', '丁']), [1]);
  const expense = { id: '1', note: '午餐', cents: 101, payer: 3, participants: [2, 1, 0] };
  ledger.expenses = [expense];
  const shares = expenseShares(ledger, expense);
  assert.deepEqual(shares.map((item) => [item.index, item.cents, item.invited]), [[0, 51, false], [1, 0, true], [2, 50, false]]);
  assert.equal(shares.reduce((sum, item) => sum + item.cents, 0), 101);
  shares.forEach((item) => assert.equal(summarize(ledger).members[item.index].share, item.cents));
  assert.deepEqual(expense.participants, [2, 1, 0]);
});

test('受邀成员参与项目，费用只由该项目其余成员分摊，仍可垫付', () => {
  const ledger = configureFreeMembers(createLedger('聚餐', ['甲', '乙', '长辈', '丁']), [2]);
  ledger.expenses = [{ id: '1', note: '午餐', cents: 12001, payer: 2, participants: [0, 1, 2] }];
  const result = summarize(ledger);
  assert.deepEqual(result.members.map((row) => row.share), [6001, 6000, 0, 0]);
  assert.deepEqual(result.transfers, [{ from: 0, to: 2, cents: 6001 }, { from: 1, to: 2, cents: 6000 }]);
  assert.deepEqual(restoreLedger(ledger), ledger);
  const family = configureSettlement(ledger, 'family', ['甲家', '乙家', '甲家', '丁家']);
  assert.deepEqual(summarize(family).accounts.map((row) => row.share), [6001, 6000, 0]);
  assert.deepEqual(summarize(family).transfers, [{ from: 1, to: 0, cents: 6000 }]);
  assert.deepEqual(family.expenses[0].participants, [0, 1, 2]);
  assert.deepEqual(summarize(configureFreeMembers(ledger, [])).members.map((row) => row.share), [4001, 4000, 4000, 0]);
});

test('受邀设置拒绝损坏数据和无人承担费用的项目，不改写旧账本', () => {
  const ledger = createLedger('聚餐', ['甲', '乙', '丙']);
  ledger.expenses = [{ id: '1', note: '门票', cents: 100, payer: 0, participants: [1] }];
  for (const indices of [null, [3], [-1], [1, 1], ['1'], [0, 1, 2]]) assert.throws(() => configureFreeMembers(ledger, indices));
  assert.throws(() => configureFreeMembers(ledger, [1]), /门票.*只有受邀成员/);
  assert.throws(() => restoreLedger({ ...ledger, freeMembers: [1] }), /门票/);
  assert.equal(ledger.freeMembers, undefined);
  assert.deepEqual(restoreLedger(ledger), ledger);
});

test('金额精确到分且拒绝无效输入', () => {
  assert.equal(amountToCents('0.29'), 29);
  for (const value of ['', '0', '-1', '1.001', '1e2', '1000001']) assert.throws(() => amountToCents(value));
});

test('家庭分摊汇总成员份额而非家庭均分，只生成家庭间转账', () => {
  const ledger = configureSettlement(createLedger('聚会', ['甲', '乙', '丙']), 'family', ['甲家', '甲家', '丙家']);
  ledger.expenses = [{ id: '1', note: '晚餐', cents: 9000, payer: 0, participants: [0, 1, 2] }];
  const result = summarize(ledger);
  assert.deepEqual(result.accounts.map((item) => item.share), [6000, 3000]);
  assert.deepEqual(result.accounts.map((item) => item.paid), [9000, 0]);
  assert.deepEqual(result.transfers, [{ from: 1, to: 0, cents: 3000 }]);
  assert.deepEqual(restoreLedger(ledger), ledger);
  const personal = configureSettlement(ledger, 'personal', ledger.familyNames);
  assert.equal(summarize(personal).accounts.length, 3);
  assert.deepEqual(personal.expenses, ledger.expenses);
  assert.deepEqual(restoreLedger(personal), personal);
});

test('家庭只累计实际参与者份额，尾差守恒，支持未参与者垫付及同一家抵扣', () => {
  const ledger = configureSettlement(createLedger('旅行', ['甲', '乙', '丙', '丁']), 'family', ['一家', '一家', '二家', '二家']);
  ledger.expenses = [
    { id: '1', note: '打车', cents: 100, payer: 3, participants: [0, 1, 2] },
    { id: '2', note: '水', cents: 10, payer: 1, participants: [0] },
  ];
  const result = summarize(ledger);
  assert.deepEqual(result.accounts.map((item) => item.share), [77, 33]);
  assert.deepEqual(result.accounts.map((item) => item.balance), [-67, 67]);
  assert.deepEqual(result.transfers, [{ from: 0, to: 1, cents: 67 }]);
  const one = configureSettlement(ledger, 'family', ['同一家', '同一家', '同一家', '同一家']);
  assert.deepEqual(summarize(one).transfers, []);
  assert.equal(summarize(one).accounts[0].share, 110);
});

test('旧账本默认个人AA，缺失或无效家庭归属不会静默恢复为个人账本', () => {
  const legacy = createLedger('旧账本', ['甲', '乙']);
  assert.deepEqual(restoreLedger(legacy), legacy);
  for (const familyNames of [undefined, [], ['一家'], ['', '二家'], ['一家', null]]) {
    assert.throws(() => restoreLedger({ ...legacy, settlementMode: 'family', familyNames }));
  }
  assert.throws(() => restoreLedger({ ...legacy, settlementMode: 'unknown' }));
  assert.deepEqual(configureSettlement(legacy, 'family', [' 一家 ', '一家']).familyNames, ['一家', '一家']);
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
