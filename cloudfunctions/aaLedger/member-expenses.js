const crypto = require('node:crypto');
const { validateExpense, summarize } = require('./ledger');
const { resetChangedPlan } = require('./transfer-status');
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

async function memberBookId(db, event, read) {
  if (event.memberBook !== undefined) {
    if (!/^(owner_[a-f0-9]{64}|book_[a-f0-9]{64}_[a-zA-Z0-9-]{8,80})$/.test(event.memberBook || '')) fail('NOT_FOUND', '账本不存在');
    return event.memberBook;
  }
  if (!/^[a-f0-9]{48}$/.test(event.token || '')) fail('SHARE', '邀请已失效');
  const snapshot = await read(db.collection('aa_data').doc(`share_${hash(event.token)}`));
  if (!snapshot) fail('SHARE', '邀请已失效');
  return snapshot.ownerId;
}

function confirmedMember(state, owner, event) {
  if (!state || !state.ledger || state.deleted) fail('NOT_FOUND', '账本不存在');
  if (event.token !== undefined && state.shareToken !== event.token) fail('SHARE', '邀请已失效');
  const claim = (state.claims || {})[owner];
  if (!claim || claim.status !== 'confirmed' || !Number.isInteger(claim.index) || !state.ledger.members[claim.index] || (state.removedVisitors || {})[owner]) fail('AUTH', '请先绑定账本成员');
  return claim.index;
}

async function memberExpense(db, event, owner, read, bookSummary) {
  const id = await memberBookId(db, event, read);
  return db.runTransaction(async tx => {
    const doc = tx.collection('aa_data').doc(id);
    const state = await read(doc);
    const index = confirmedMember(state, owner, event);
    if ((state.ledger.freeMembers || []).includes(index)) fail('AUTH', '当前成员仅可查看账本');
    if (event.action === 'memberExpenseEditor') {
      const expense = event.expenseId ? state.ledger.expenses.find(item => item.id === event.expenseId) : null;
      if (event.expenseId && (!expense || (state.expenseCreators || {})[expense.id] !== owner)) fail('AUTH', '只能修改自己创建的支出');
      return { revision: state.revision, expenseCount: state.ledger.expenses.length,
        members: state.ledger.members, freeMembers: state.ledger.freeMembers || [], expenses: expense ? [expense] : [] };
    }
    if (!/^[a-zA-Z0-9-]{8,100}$/.test(event.requestId || '')) fail('INVALID', '保存请求无效');
    const digest = hash(JSON.stringify({ expense: event.expense, expenseId: event.expenseId || '' }));
    const last = (state.memberWrites || {})[owner];
    if (last && last.requestId === event.requestId && last.digest === digest) return { revision: state.revision };
    if (state.revision !== event.revision) fail('CONFLICT', '账本有新的修改，请重新打开支出后再试');
    const input = event.expense || {};
    if (typeof input.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(input.id)) fail('INVALID', '支出编号无效');
    let expense;
    try {
      expense = validateExpense({ id: input.id, note: input.note, cents: input.cents, payer: input.payer, participants: input.participants, ...(input.paidAt !== undefined ? { paidAt: input.paidAt } : {}) }, state.ledger.members.length);
    } catch (error) { fail('INVALID', error.message); }
    const existing = state.ledger.expenses.find(item => item.id === expense.id);
    if (event.expenseId) {
      if (expense.id !== event.expenseId || !existing || (state.expenseCreators || {})[expense.id] !== owner) fail('AUTH', '只能修改自己创建的支出');
    } else if (existing) fail('CONFLICT', '支出已存在，请刷新后再试');
    const ledger = { ...state.ledger, expenses: existing ? state.ledger.expenses.map(item => item.id === expense.id ? expense : item) : [...state.ledger.expenses, expense] };
    summarize(ledger);
    if (ledger.expenses.length > 1000) fail('INVALID', '单个账本最多记录 1000 笔');
    const next = { ...state, ledger, revision: state.revision + 1, updatedAt: Date.now(),
      expenseCreators: { ...(state.expenseCreators || {}), [expense.id]: owner },
      memberWrites: { ...(state.memberWrites || {}), [owner]: { requestId: event.requestId, digest } } };
    delete next._id;
    delete next.requestId;
    delete next.digest;
    resetChangedPlan(state, next);
    const match = /^book_([a-f0-9]{64})_(.+)$/.exec(id);
    const catalogDoc = match ? tx.collection('aa_data').doc(`catalog_${match[1]}`) : null;
    const catalog = catalogDoc ? await read(catalogDoc) : null;
    await doc.set({ data: next });
    if (catalogDoc) await catalogDoc.set({ data: { books: [...(catalog && catalog.books || []).filter(book => book.id !== match[2]), bookSummary(match[2], next)] } });
    return { revision: next.revision };
  });
}

module.exports = { memberExpense, memberBookId, confirmedMember };
