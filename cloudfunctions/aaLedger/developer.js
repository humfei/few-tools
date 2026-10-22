const crypto = require('node:crypto');
const { developerUsers } = require('./developer-users');
const { summarize } = require('./ledger');
const COLLECTION = 'aa_data';
const IDS = ['devtest-personal', 'devtest-family'];
const MARKER = 'developer-fixture-v1';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = message => { throw Object.assign(new Error(message), { code: 'INVALID' }); };

function fixture(index) {
  const shuffle = values => {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [result[i], result[j]] = [result[j], result[i]]; }
    return result;
  };
  const pick = values => values[crypto.randomInt(values.length)];
  const count = crypto.randomInt(4, 9);
  const members = ['记账人', ...shuffle(['小林', '小禾', '阿宁', '小夏', '小满', '小雨', '小悠', '阿乐', '小川', '小青']).slice(0, count - 2), '长辈'];
  const ledger = {
    version: 1,
    title: '测试 · ' + pick(index ? ['海边小住', '山间露营', '周末野餐', '古城漫游', '温泉小聚'] : ['好友聚餐', '周末看展', '城市漫步', '羽毛球局', '咖啡小聚']),
    members, settlementMode: index ? 'family' : 'personal', freeMembers: [count - 1], expenses: [],
  };
  const expenseCount = crypto.randomInt(3, 9);
  const now = Date.now();
  for (let i = 0; i < expenseCount; i++) {
    const participants = i === 0 ? members.map((_, n) => n) : shuffle(members.map((_, n) => n)).slice(0, crypto.randomInt(2, count + 1)).sort((a, b) => a - b);
    ledger.expenses.push({ id: crypto.randomBytes(12).toString('hex'), note: pick(['午餐', '晚餐', '打车', '门票', '饮料', '零食', '停车费']), cents: crypto.randomInt(1000, 80001), payer: i % (count - 1), participants, paidAt: now - crypto.randomInt(1, 72) * 3600000 });
  }
  if (index) {
    const groups = shuffle(['熊猫队', '海豚队', '白兔队', '布丁队', '汤圆队', '奶茶队']).slice(0, crypto.randomInt(2, 4));
    ledger.familyNames = members.map((_, n) => groups[n % groups.length]);
    ledger.familyRepresentatives = groups.map((_, n) => n);
  }
  summarize(ledger);
  return ledger;
}

async function developerAction(db, event, context, read, bookSummary, cloud) {
  const allowed = (process.env.DEVELOPER_OPENIDS || '').split(/[\s,;]+/).filter(Boolean).includes(context.OPENID);
  if (event.action === 'developerAccess') return { allowed, openid: context.OPENID };
  if (!allowed) throw Object.assign(new Error('当前账号没有开发者权限'), { code: 'AUTH' });
  if (['developerUserPreview', 'developerUserReset'].includes(event.action)) return developerUsers(db, cloud, event, context);
  const owner = hash(context.OPENID);
  const catalogId = `catalog_${owner}`;
  const idFor = id => `book_${owner}_${id}`;
  if (event.action === 'developerList') {
    const states = await Promise.all(IDS.map(id => read(db.collection(COLLECTION).doc(idFor(id)))));
    return { books: states.flatMap((state, i) => state && state.testFixture === MARKER && state.ledger && !state.deleted
      ? [{ ...bookSummary(IDS[i], state), bindings: Object.keys(state.claims || {}).length, visitors: Object.keys(state.visitors || {}).length, inviting: !!state.shareToken }] : []) };
  }
  if (!['developerSeed', 'developerRegenerate', 'developerReset', 'developerClear'].includes(event.action)) fail('不支持的开发操作');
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
      if (!['developerSeed', 'developerRegenerate'].includes(event.action) && (!old || old.deleted || !old.ledger)) continue;
      const next = { ...old, testFixture: MARKER, revision: (old && old.revision || 0) + 1, updatedAt: Date.now(),
        shareToken: '', claims: {}, visitors: {}, removedVisitors: {}, transferStatus: { version: (old && old.transferStatus && old.transferStatus.version || 0) + 1, paid: [] } };
      delete next._id;
      delete next.requestId;
      delete next.digest;
      if (['developerSeed', 'developerRegenerate'].includes(event.action)) Object.assign(next, { ledger: fixture(index), creatorIndex: 0, deleted: false });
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
