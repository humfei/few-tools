const crypto = require('node:crypto');
const { restoreLedger, summarize } = require('./ledger');
const COLLECTION = 'aa_data';
const APPID = 'wx0000000000000000';
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const fail = (code, message) => { const error = new Error(message); error.code = code; throw error; };

function cleanLedger(value) {
  if (value === null) return null;
  if (!value || Buffer.byteLength(JSON.stringify(value), 'utf8') > 700000) fail('INVALID', '账本数据过大或无效');
  const source = restoreLedger(value);
  const ledger = { version: 1, title: source.title, members: source.members, expenses: source.expenses.map((item) => {
    const expense = { id: item.id, note: item.note, cents: item.cents, payer: item.payer, participants: item.participants };
    if (item.paidAt !== undefined) expense.paidAt = item.paidAt;
    return expense;
  }) };
  for (const key of ['settlementMode', 'familyNames', 'freeMembers']) if (source[key] !== undefined) ledger[key] = source[key];
  summarize(ledger);
  return ledger;
}

async function read(doc) {
  try { const result = await doc.get(); return result.data || null; }
  catch (error) {
    if (error.errCode === -1 && /document.*not.*exist/i.test(error.errMsg || error.message || '')) return null;
    if (error.code === 'DOCUMENT_NOT_FOUND' || /document.*(?:not exist|not found)/i.test(error.errMsg || error.message || '')) return null;
    throw error;
  }
}

function createHandler(db) {
  return async (event = {}, context = {}) => {
    try {
      if (context.APPID !== APPID || !context.OPENID) fail('AUTH', '请从几样工具小程序打开');
      const owner = hash(context.OPENID);
      const ownerId = `owner_${owner}`;
      const ref = db.collection(COLLECTION).doc(ownerId);
      if (event.action === 'load') {
        const state = await read(ref);
        return { ok: true, data: { ledger: state && state.ledger || null, revision: state ? state.revision : 0, shareToken: state && state.shareToken || '' } };
      }
      if (event.action === 'viewShare') {
        if (!/^[a-f0-9]{48}$/.test(event.token || '')) fail('SHARE', '结算单链接无效或已撤销');
        const snapshot = await read(db.collection(COLLECTION).doc(`share_${hash(event.token)}`));
        if (!snapshot) fail('SHARE', '结算单链接无效或已撤销');
        const state = await read(db.collection(COLLECTION).doc(snapshot.ownerId));
        if (!state || state.shareToken !== event.token) fail('SHARE', '该结算单已撤销或已生成新的分享');
        return { ok: true, data: { ledger: snapshot.ledger, createdAt: snapshot.createdAt } };
      }
      if (!['save', 'share', 'revoke'].includes(event.action)) fail('ACTION', '不支持的操作');
      if (!Number.isSafeInteger(event.revision) || event.revision < 0) fail('INVALID', '账本版本无效');
      let ledger;
      if (event.action === 'save') {
        if (!/^[a-zA-Z0-9-]{8,100}$/.test(event.requestId || '')) fail('INVALID', '保存请求无效');
        try { ledger = cleanLedger(event.ledger); } catch (error) { fail('INVALID', error.message); }
      }
      const result = await db.runTransaction(async (tx) => {
        const doc = tx.collection(COLLECTION).doc(ownerId);
        const state = await read(doc) || { revision: 0, ledger: null, shareToken: '' };
        const digest = event.action === 'save' ? hash(JSON.stringify(ledger)) : '';
        if (event.action === 'save' && state.requestId === event.requestId && state.digest === digest) return { ledger: state.ledger, revision: state.revision, shareToken: state.shareToken };
        if (state.revision !== event.revision) fail('CONFLICT', '云端账本已在另一设备更新，请先重新加载云端账本');
        if (event.action === 'save') {
          const next = { ...state, ledger, revision: state.revision + 1, requestId: event.requestId, digest, updatedAt: Date.now() };
          delete next._id;
          if (ledger === null) next.shareToken = '';
          await doc.set({ data: next });
          return { ledger, revision: next.revision, shareToken: next.shareToken };
        }
        if (event.action === 'revoke') {
          if (state.revision) await doc.update({ data: { shareToken: '' } });
          return { shareToken: '' };
        }
        if (!state.ledger || !state.ledger.expenses.length) fail('EMPTY', '请先记录支出再分享结算单');
        if (state.shareToken && state.shareRevision === state.revision) return { shareToken: state.shareToken };
        const token = crypto.randomBytes(24).toString('hex');
        await tx.collection(COLLECTION).doc(`share_${hash(token)}`).set({ data: { ownerId, ledger: state.ledger, createdAt: Date.now() } });
        await doc.update({ data: { shareToken: token, shareRevision: state.revision } });
        return { shareToken: token };
      });
      return { ok: true, data: result };
    } catch (error) {
      const known = ['AUTH', 'INVALID', 'CONFLICT', 'SHARE', 'EMPTY', 'ACTION'].includes(error.code);
      if (!known) console.error('AA cloud operation failed', error.code || error.errCode || 'UNKNOWN');
      return { ok: false, code: known ? error.code : 'SERVER', message: known ? error.message : '云端暂时不可用，请稍后重试' };
    }
  };
}

module.exports = { createHandler, cleanLedger };
