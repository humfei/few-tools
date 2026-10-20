const STORAGE_KEY = 'few-tools:aa-ledger:v1';

function amountToCents(value) {
  const text = String(value).trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) throw new Error('金额最多两位小数');
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents <= 0 || cents > 100000000) throw new Error('金额须大于 0 且不超过 100 万元');
  return cents;
}

function money(cents) {
  return (cents / 100).toFixed(2);
}

function createLedger(title, names) {
  const members = names.map((name) => name.trim());
  if (members.length < 2 || members.length > 20 || members.some((name) => !name || name.length > 12)) throw new Error('请填写 2–20 位成员，每个名字 1–12 字');
  if (new Set(members).size !== members.length) throw new Error('成员名字不能重复');
  if (!title.trim() || title.trim().length > 24) throw new Error('账本名称请填写 1–24 字');
  return { version: 1, title: title.trim(), members, expenses: [] };
}

function validateExpense(expense, count) {
  if (!expense || typeof expense.id !== 'string' || typeof expense.note !== 'string' || !expense.note.trim() || expense.note.length > 40 || !Number.isSafeInteger(expense.cents) || expense.cents < 1 || expense.cents > 100000000) throw new Error('支出数据无效');
  const validIndex = (index) => Number.isInteger(index) && index >= 0 && index < count;
  if (!validIndex(expense.payer) || !Array.isArray(expense.participants) || !expense.participants.length || expense.participants.some((index) => !validIndex(index)) || new Set(expense.participants).size !== expense.participants.length) throw new Error('请选择垫付人和分摊成员');
  if (expense.paidAt !== undefined && (!Number.isSafeInteger(expense.paidAt) || !Number.isFinite(new Date(expense.paidAt).getTime()))) throw new Error('付款时间无效');
  return expense;
}

function paymentFields(time = Date.now()) {
  const value = new Date(time);
  const pad = (part) => String(part).padStart(2, '0');
  return { paymentDate: `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`, paymentTime: `${pad(value.getHours())}:${pad(value.getMinutes())}` };
}

function parsePaymentTime(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error('请选择完整的付款日期和时间');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const value = new Date(year, month - 1, day, hour, minute);
  if (year < 1900 || year > 2100 || value.getFullYear() !== year || value.getMonth() !== month - 1 || value.getDate() !== day || value.getHours() !== hour || value.getMinutes() !== minute) throw new Error('付款时间无效');
  return value.getTime();
}

function sortExpenses(expenses, mode) {
  return expenses.map((expense, index) => ({ expense, index })).sort((a, b) => {
    if (mode === 'timeline') {
      const left = a.expense.paidAt;
      const right = b.expense.paidAt;
      if (left === undefined && right !== undefined) return 1;
      if (right === undefined && left !== undefined) return -1;
      if (left !== undefined && right !== undefined && left !== right) return right - left;
    }
    return b.index - a.index;
  }).map((item) => item.expense);
}

function restoreLedger(value) {
  if (!value || value.version !== 1 || typeof value.title !== 'string' || !Array.isArray(value.members) || value.members.some((name) => typeof name !== 'string') || !Array.isArray(value.expenses) || value.expenses.length > 1000) throw new Error('账本格式异常，原记录未被覆盖');
  const ledger = createLedger(value.title, value.members);
  if (value.settlementMode !== undefined) {
    const configured = configureSettlement(ledger, value.settlementMode, value.familyNames);
    ledger.settlementMode = configured.settlementMode;
    if (configured.familyNames) ledger.familyNames = configured.familyNames;
  }
  if (value.familyRepresentatives !== undefined) ledger.familyRepresentatives = configureRepresentatives(ledger, value.familyRepresentatives).familyRepresentatives;
  ledger.expenses = value.expenses.map((expense) => {
    validateExpense(expense, ledger.members.length);
    return { ...expense, participants: expense.participants.slice() };
  });
  if (new Set(ledger.expenses.map((expense) => expense.id)).size !== ledger.expenses.length) throw new Error('支出编号重复');
  if (value.freeMembers !== undefined) return configureFreeMembers(ledger, value.freeMembers);
  return ledger;
}

function expenseShares(ledger, expense) {
  validateExpense(expense, ledger.members.length);
  const freeMembers = validateFreeMembers(ledger.freeMembers, ledger.members.length);
  const participants = expense.participants.filter((index) => !freeMembers.includes(index)).sort((a, b) => a - b);
  if (!participants.length) throw new Error(`「${expense.note}」只有受邀成员参与，请至少选择一位非受邀成员承担费用`);
  const base = Math.floor(expense.cents / participants.length);
  const remainder = expense.cents % participants.length;
  return expense.participants.slice().sort((a, b) => a - b).map((index) => ({
    index, name: ledger.members[index], invited: freeMembers.includes(index),
    cents: freeMembers.includes(index) ? 0 : base + (participants.indexOf(index) < remainder ? 1 : 0),
  }));
}

function summarize(ledger) {
  validateFreeMembers(ledger.freeMembers, ledger.members.length);
  const members = ledger.members.map((name) => ({ name, paid: 0, share: 0, balance: 0 }));
  let total = 0;
  ledger.expenses.forEach((expense) => {
    validateExpense(expense, members.length);
    total += expense.cents;
    members[expense.payer].paid += expense.cents;
    expenseShares(ledger, expense).forEach(({ index, cents }) => { members[index].share += cents; });
  });
  members.forEach((member) => { member.balance = member.paid - member.share; });
  let accounts = members;
  if (ledger.settlementMode === 'family') {
    const { familyNames } = configureSettlement(ledger, 'family', ledger.familyNames);
    const representatives = configureRepresentatives(ledger, ledger.familyRepresentatives).familyRepresentatives;
    accounts = [];
    members.forEach((member, index) => {
      let family = accounts.find((item) => item.name === familyNames[index]);
      if (!family) { family = { name: familyNames[index], representative: ledger.members[representatives.find((i) => familyNames[i] === familyNames[index])], paid: 0, share: 0, balance: 0, people: [] }; accounts.push(family); }
      family.paid += member.paid;
      family.share += member.share;
      family.balance += member.balance;
      family.people.push(member.name);
    });
  }
  const debtors = accounts.map((member, index) => ({ index, amount: -member.balance })).filter((item) => item.amount > 0);
  const creditors = accounts.map((member, index) => ({ index, amount: member.balance })).filter((item) => item.amount > 0);
  const transfers = [];
  let debtor = 0;
  let creditor = 0;
  while (debtor < debtors.length && creditor < creditors.length) {
    const from = debtors[debtor];
    const to = creditors[creditor];
    const cents = Math.min(from.amount, to.amount);
    transfers.push({ from: from.index, to: to.index, cents });
    from.amount -= cents;
    to.amount -= cents;
    if (!from.amount) debtor += 1;
    if (!to.amount) creditor += 1;
  }
  return { total, members, accounts, transfers };
}

function configureSettlement(ledger, mode, names) {
  if (!['personal', 'family'].includes(mode)) throw new Error('请选择个人 AA 或家庭 AA');
  const next = { ...ledger, settlementMode: mode };
  if (mode === 'family' || names !== undefined) {
    if (!Array.isArray(names) || names.length !== ledger.members.length || names.some((name) => typeof name !== 'string' || !name.trim() || Array.from(name.trim()).length > 12)) throw new Error('请为每位成员填写所属家庭，家庭名称为 1–12 个字');
    next.familyNames = names.map((name) => name.trim());
    if (JSON.stringify(next.familyNames) !== JSON.stringify(ledger.familyNames)) delete next.familyRepresentatives;
  }
  return next;
}

function configureRepresentatives(ledger, indices) {
  if (ledger.settlementMode !== 'family') return ledger;
  const families = [...new Set(ledger.familyNames)];
  const selected = indices === undefined ? families.map((family) => ledger.familyNames.indexOf(family)) : indices;
  if (!Array.isArray(selected) || selected.length !== families.length || selected.some((i) => !Number.isInteger(i) || i < 0 || i >= ledger.members.length) || new Set(selected.map((i) => ledger.familyNames[i])).size !== families.length) throw new Error('请为每个家庭选择一位结算负责人');
  return { ...ledger, familyRepresentatives: selected.slice() };
}

function validateFreeMembers(indices, count) {
  if (indices === undefined) return [];
  if (!Array.isArray(indices) || indices.some((index) => !Number.isInteger(index) || index < 0 || index >= count) || new Set(indices).size !== indices.length) throw new Error('受邀成员设置无效');
  if (indices.length === count) throw new Error('请至少保留一位非受邀成员承担费用');
  return indices;
}

function configureFreeMembers(ledger, indices) {
  const next = { ...ledger, freeMembers: validateFreeMembers(indices, ledger.members.length).slice() };
  summarize(next);
  return next;
}

module.exports = { STORAGE_KEY, amountToCents, money, createLedger, validateExpense, restoreLedger, summarize, paymentFields, parsePaymentTime, sortExpenses, configureSettlement, configureFreeMembers, expenseShares, configureRepresentatives };
