const crypto = require('node:crypto');
const { summarize } = require('./ledger');
const COLLECTION = 'aa_data';
const IDS = ['devtest-personal', 'devtest-family'];
const MARKER = 'developer-fixture-v1';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = message => { throw Object.assign(new Error(message), { code: 'INVALID' }); };

function fixture(index) {
  const ledger = {
    version: 1, title: index ? '测试 · 周末小队' : '测试 · 好友聚餐',
    members: ['记账人', '小林', '小禾', '长辈'], settlementMode: index ? 'family' : 'personal',
    expenses: [
      { id: 'meal', note: '聚餐', cents: 36000, payer: 0, participants: [0, 1, 2, 3], paidAt: Date.now() - 3600000 },
      { id: 'ride', note: '交通', cents: 8000, payer: 1, participants: [0, 1, 2], paidAt: Date.now() },
    ],
    freeMembers: [3],
  };
  if (index) Object.assign(ledger, { familyNames: ['熊猫队', '布丁队', '布丁队', '熊猫队'], familyRepresentatives: [0, 1] });
  summarize(ledger);
  return ledger;
}

async function developerAction(db, event, context, read, bookSummary) {
  const allowed = (process.env.DEVELOPER_OPENIDS || '').split(/[\s,;]+/).filter(Boolean).includes(context.OPENID);
  if (event.action === 'developerAccess') return { allowed, openid: context.OPENID };
  if (!allowed) throw Object.assign(new Error('当前账号没有开发者权限'), { code: 'AUTH' });
  const owner = hash(context.OPENID);
  const catalogId = `catalog_${owner}`;
  const idFor = id => `book_${owner}_${id}`;
  if (event.action === 'developerList') {
    const states = await Promise.all(IDS.map(id => read(db.collection(COLLECTION).doc(idFor(id)))));
    return { books: states.flatMap((state, i) => state && state.testFixture === MARKER && state.ledger && !state.deleted
      ? [{ ...bookSummary(IDS[i], state), bindings: Object.keys(state.claims || {}).length, visitors: Object.keys(state.visitors || {}).length, inviting: !!state.shareToken }] : []) };
  }
  if (!['developerSeed', 'developerReset', 'developerClear'].includes(event.action)) fail('不支持的开发操作');
  if (event.action === 'developerReset' && !IDS.includes(event.ledgerId)) fail('只能重置测试账本');
  return db.runTransaction(async tx => {
    const catalogDoc = tx.collection(COLLECTION).doc(catalogId);
    const catalog = await read(catalogDoc) || { books: [] };
    let books = catalog.books || [];
    let changed = 0;
    for (const [index, id] of IDS.entries()) {
      if (event.action === 'developerReset' && id !== event.ledgerId) continue;
      const doc = tx.collection(COLLECTION).doc(idFor(id));
      const old = await read(doc);
      if (old && old.testFixture !== MARKER) fail('同名数据不是测试账本，操作已取消');
      if (event.action === 'developerSeed' && old && old.ledger && !old.deleted) continue;
      if (event.action !== 'developerSeed' && (!old || old.deleted || !old.ledger)) continue;
      const next = { ...old, testFixture: MARKER, revision: (old && old.revision || 0) + 1, updatedAt: Date.now(),
        shareToken: '', claims: {}, visitors: {}, removedVisitors: {}, transferStatus: { version: (old && old.transferStatus && old.transferStatus.version || 0) + 1, paid: [] } };
      delete next._id;
      delete next.requestId;
      delete next.digest;
      if (event.action === 'developerSeed') Object.assign(next, { ledger: fixture(index), creatorIndex: 0, deleted: false });
      if (event.action === 'developerClear') Object.assign(next, { ledger: null, deleted: true });
      await doc.set({ data: next });
      books = books.filter(book => book.id !== id);
      if (next.ledger) books.push(bookSummary(id, next));
      changed += 1;
    }
    if (books.length > 500) fail('账本数量已达上限');
    await catalogDoc.set({ data: { books } });
    return { changed };
  });
}

module.exports = { developerAction };
