const { restoreLedger, summarize } = require('./aa-ledger');

// 每本账本只写一个存储项，直接从键名生成目录，避免目录和明细分别写入。
const LOCAL_PREFIX = 'few-tools:aa-local:v1:';
const validId = (id) => typeof id === 'string' && /^local-[a-zA-Z0-9-]{1,80}$/.test(id);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function bookIds(api) {
  try {
    return api.getStorageInfoSync().keys.filter(key => key.startsWith(LOCAL_PREFIX)).map(key => key.slice(LOCAL_PREFIX.length));
  } catch (error) {
    fail('STORAGE', '无法读取本地账本列表，请稍后重试');
  }
}

function transferPlan(ledger) {
  const { accounts, transfers } = summarize(ledger);
  const name = (index) => accounts[index].representative || accounts[index].name;
  return transfers.map(item => [name(item.from), name(item.to), item.cents]);
}

function localLedger(value) {
  // restoreLedger 会保留支出的额外字段。本地副本只留记账所需数据。
  const source = restoreLedger(value);
  const { version, title, members } = source;
  const expenses = source.expenses.map(({ id, note, cents, payer, participants, paidAt }) => ({
    id, note, cents, payer, participants, ...(paidAt === undefined ? {} : { paidAt }),
  }));
  const ledger = { version, title, members, expenses };
  for (const key of ['settlementMode', 'familyNames', 'freeMembers', 'familyRepresentatives']) {
    if (source[key] !== undefined) ledger[key] = source[key];
  }
  return ledger;
}

function validMember(ledger, index) {
  return Number.isInteger(index) && index >= 0 && index < ledger.members.length;
}

function validPaid(paid, plan) {
  return Array.isArray(paid) && paid.length === plan.length && plan.every((_, index) => typeof paid[index] === 'boolean');
}

function readBook(api, id) {
  let state;
  try { state = api.getStorageSync(LOCAL_PREFIX + id); }
  catch (error) { fail('STORAGE', '本地账本读取失败，请稍后重试'); }
  if (state === '' || state === undefined) fail('NOT_FOUND', '这本本地账本已不存在，请返回账本列表');
  try {
    const { revision, updatedAt, memberIndex, transferStatus } = state;
    const ledger = localLedger(state.ledger);
    const plan = transferPlan(ledger);
    const { key, version, paid } = transferStatus;
    if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(updatedAt) ||
        (memberIndex !== null && !validMember(ledger, memberIndex)) ||
        key !== JSON.stringify(plan) || !Number.isSafeInteger(version) || version < 0 ||
        !validPaid(paid, plan)) {
      throw new Error('本地账本格式异常');
    }
    return { revision, updatedAt, memberIndex, ledger, transferStatus: { key, version, paid: paid.slice() } };
  } catch (error) {
    fail('STORAGE', '本地账本数据异常，原记录已保留');
  }
}

function listBooks(api) {
  const ids = bookIds(api);
  const books = [];
  for (const id of ids) {
    if (!validId(id)) continue;
    try {
      const { revision, updatedAt, ledger } = readBook(api, id);
      books.push({
        id, revision, updatedAt, title: ledger.title, members: ledger.members.length,
        expenses: ledger.expenses.length, total: ledger.expenses.reduce((sum, item) => sum + item.cents, 0),
      });
    } catch (error) { /* 其他本地账本仍可打开，列表提示未读取的记录。 */ }
  }
  if (ids.length && !books.length) fail('STORAGE', '无法读取本地账本，原记录已保留，请稍后重试');
  books.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  return { books, warning: books.length < ids.length ? '部分本地账本无法读取，原记录已保留，请稍后刷新' : '' };
}

function writeBook(api, id, state) {
  try { api.setStorageSync(LOCAL_PREFIX + id, state); }
  catch (error) { fail('STORAGE', '本地账本保存失败，请检查设备存储空间后重试'); }
}

function localRequest(api, action, payload = {}) {
  if (action === 'list') return listBooks(api);
  const { ledgerId: id, revision } = payload;
  if (!validId(id) || !['load', 'save', 'copy', 'delete', 'setTransferStatus'].includes(action)) fail('INVALID', '不支持此本地账本操作');
  const copying = action === 'copy';
  const creating = copying || (action === 'save' && revision === 0);
  if (creating && bookIds(api).includes(id)) fail('CONFLICT', '本地账本已存在，请重新打开');
  const current = creating ? null : readBook(api, id);
  if (action === 'load') return current;
  if (action === 'setTransferStatus') {
    const { key, version, paid } = current.transferStatus;
    if (payload.key !== key || payload.version !== version) fail('CONFLICT', '转账方案或状态已更新，请刷新后重试');
    if (!Number.isInteger(payload.index) || payload.index < 0 || payload.index >= paid.length || typeof payload.paid !== 'boolean') fail('INVALID', '转账状态无效');
    paid[payload.index] = payload.paid;
    const transferStatus = { key, version: version + 1, paid };
    writeBook(api, id, { ...current, transferStatus });
    return transferStatus;
  }
  if (!creating && revision !== current.revision) fail('CONFLICT', '本地账本已更新，请重新打开后再试');
  if (action === 'delete') {
    try { api.removeStorageSync(LOCAL_PREFIX + id); }
    catch (error) { fail('STORAGE', '本地账本删除失败，请稍后重试'); }
    return;
  }
  const ledger = localLedger(payload.ledger);
  const memberIndex = creating ? payload.creatorIndex : current.memberIndex;
  // 旧账本可能没有创建者身份，复制和后续编辑时保持未关联。
  const unlinked = memberIndex === null && (copying || !creating);
  if (!unlinked && !validMember(ledger, memberIndex)) fail('INVALID', '请选择你在名单中的姓名');
  const plan = transferPlan(ledger);
  const key = JSON.stringify(plan);
  const previous = current && current.transferStatus;
  const transferStatus = previous && previous.key === key ? previous : {
    key, version: previous ? previous.version + 1 : 0, paid: plan.map(() => false),
  };
  if (copying && payload.paid !== undefined) {
    if (!validPaid(payload.paid, plan)) fail('INVALID', '转账标记与账本不一致，请刷新后重试');
    transferStatus.paid = payload.paid.slice();
  }
  const next = { ledger, revision: creating ? 1 : revision + 1, updatedAt: Date.now(), memberIndex, transferStatus };
  writeBook(api, id, next);
  return next;
}

module.exports = { LOCAL_PREFIX, localRequest };
