const { shareLedger } = require('./share-ledger');
const { readProfile, profileView, saveProfile, memberAvatars } = require('./profile');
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
  for (const key of ['settlementMode', 'familyNames', 'freeMembers', 'familyRepresentatives']) if (source[key] !== undefined) ledger[key] = source[key];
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

function bookSummary(id, state) {
  return { id, revision: state.revision, title: state.ledger.title, members: state.ledger.members.length,
    expenses: state.ledger.expenses.length, total: state.ledger.expenses.reduce((sum, item) => sum + item.cents, 0), updatedAt: state.updatedAt || 0 };
}

function createHandler(db, cloud) {
  return async (event = {}, context = {}) => {
    try {
      if (context.APPID !== APPID || !context.OPENID) fail('AUTH', '请从几样工具小程序打开');
      const owner = hash(context.OPENID);
      if (event.action === 'getProfile') return { ok: true, data: await profileView(await readProfile(db, owner), cloud) };
      if (event.action === 'saveProfile') return { ok: true, data: await saveProfile(db, owner, event, cloud) };
      const legacyId = `owner_${owner}`;
      const catalogId = `catalog_${owner}`;
      const ledgerId = event.ledgerId === undefined ? 'legacy' : event.ledgerId;
      if (ledgerId !== 'legacy' && (typeof ledgerId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(ledgerId))) fail('INVALID', '账本不存在');
      const ownerId = ledgerId === 'legacy' ? legacyId : `book_${owner}_${ledgerId}`;
      if (event.action === 'list') {
        const [catalog, legacy] = await Promise.all([
          read(db.collection(COLLECTION).doc(catalogId)), read(db.collection(COLLECTION).doc(legacyId)),
        ]);
        const books = (await Promise.all((catalog && catalog.books || []).map(async (item) => {
          if (Number.isSafeInteger(item.revision)) return item;
          const state = await read(db.collection(COLLECTION).doc(`book_${owner}_${item.id}`));
          return state && state.ledger && !state.deleted ? bookSummary(item.id, state) : null;
        }))).filter(Boolean);
        if (legacy && legacy.ledger) books.push(bookSummary('legacy', legacy));
        // 按已确认的微信身份查找参与账本，兼容此前已经建立的绑定。
        for (let offset = 0; ; offset += 100) {
          const result = await db.collection(COLLECTION).where({ [`claims.${owner}.status`]: 'confirmed' }).skip(offset).limit(100).get();
          for (const state of result.data) {
            if (!state.ledger || state.deleted || state._id === legacyId || state._id.startsWith(`book_${owner}_`)) continue;
            const claim = state.claims[owner];
            const hidden = (state.ledger.freeMembers || []).includes(claim.index);
            const value = hidden ? shareLedger(state.ledger) : state.ledger;
            const item = bookSummary(state._id, { ...state, ledger: value });
            if (hidden) item.members -= (value.freeMembers || []).length;
            books.push({ ...item, joined: true });
          }
          if (result.data.length < 100) break;
        }
        books.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
        return { ok: true, data: { books, legacyRevision: legacy ? legacy.revision : 0 } };
      }
      const ref = db.collection(COLLECTION).doc(ownerId);
      if (event.action === 'load') {
        const state = await read(ref);
        if ((state && state.deleted) || (ledgerId !== 'legacy' && (!state || !state.ledger))) fail('NOT_FOUND', '这本账本不存在，请返回我的账本');
        return { ok: true, data: { ledger: state && state.ledger || null, revision: state ? state.revision : 0, shareToken: state && state.shareToken || '',
          memberIndex: state && Number.isInteger(state.creatorIndex) ? state.creatorIndex : null,
          avatars: state && state.ledger ? await memberAvatars(db, { ...state, _id: ownerId }, [], cloud) : {} } };
      }
      if (['viewMember', 'viewShare', 'claimOptions', 'requestClaim', 'renameSelf', 'renameGroup'].includes(event.action)) {
        const memberAccess = event.action === 'viewMember' || (['renameSelf', 'renameGroup'].includes(event.action) && event.memberBook !== undefined);
        if (memberAccess && !/^(owner_[a-f0-9]{64}|book_[a-f0-9]{64}_[a-zA-Z0-9-]{8,80})$/.test(event.memberBook || '')) fail('NOT_FOUND', '账本不存在');
        if (!memberAccess && !/^[a-f0-9]{48}$/.test(event.token || '')) fail('SHARE', '结算单链接无效或已撤销');
        const snapshot = memberAccess ? { ownerId: event.memberBook } : await read(db.collection(COLLECTION).doc(`share_${hash(event.token)}`));
        if (!snapshot) fail('SHARE', '结算单链接无效或已撤销');
        const state = await read(db.collection(COLLECTION).doc(snapshot.ownerId));
        if (!state || !state.ledger || state.deleted || (!memberAccess && state.shareToken !== event.token)) fail('SHARE', '该结算单已撤销或已生成新的分享');
        const owns = snapshot.ownerId === legacyId || snapshot.ownerId.startsWith(`book_${owner}_`);
        const identity = owns && Number.isInteger(state.creatorIndex) ? { status: 'confirmed', index: state.creatorIndex } : (state.claims || {})[owner];
        if (memberAccess) {
          if (!identity || identity.status !== 'confirmed') fail('CLAIM', '你已不在这本账本的成员中');
          snapshot.ledger = state.ledger;
          snapshot.createdAt = state.updatedAt;
        }
        if (event.action === 'renameSelf' || event.action === 'renameGroup') {
          const name = typeof event.name === 'string' ? event.name.trim() : '';
          if (!name || name.length > 12) fail('INVALID', '名字请填写 1–12 字');
          const result = await db.runTransaction(async (tx) => {
            const doc = tx.collection(COLLECTION).doc(snapshot.ownerId);
            const latest = await read(doc);
            if (!latest || !latest.ledger || latest.deleted || (!memberAccess && latest.shareToken !== event.token)) fail('SHARE', '分享已停止，请重新打开');
            const claim = (latest.claims || {})[owner];
            if (!claim || claim.status !== 'confirmed') fail('CLAIM', '请先让记账人确认身份');
            const members = latest.ledger.members.slice();
            if (!Number.isInteger(claim.index) || claim.index < 0 || claim.index >= members.length) fail('CLAIM', '成员信息已变更，请联系记账人');
            let ledger;
            if (event.action === 'renameGroup') {
              if (latest.ledger.settlementMode !== 'family') fail('CLAIM', '当前账本没有分组');
              const groups = latest.ledger.familyNames;
              const representatives = latest.ledger.familyRepresentatives || groups.map((group, index) => groups.indexOf(group) === index ? index : -1);
              if (!representatives.includes(claim.index)) fail('CLAIM', '只有本组负责人可以修改组名');
              const previous = groups[claim.index];
              if (groups.some((group) => group !== previous && group === name)) fail('INVALID', '这个组名已被使用');
              if (previous === name) return { name };
              ledger = cleanLedger({ ...latest.ledger, familyNames: groups.map((group) => group === previous ? name : group) });
            } else {
              if (members.some((item, index) => index !== claim.index && item === name)) fail('INVALID', '这个名字已有人使用');
              if (members[claim.index] === name) return { name };
              members[claim.index] = name;
              ledger = cleanLedger({ ...latest.ledger, members });
            }
            const next = { ...latest, ledger, revision: latest.revision + 1, updatedAt: Date.now(), requestId: '', digest: '' };
            delete next._id;
            const bookMatch = /^book_([a-f0-9]{64})_(.+)$/.exec(snapshot.ownerId);
            const catalogDoc = bookMatch ? tx.collection(COLLECTION).doc(`catalog_${bookMatch[1]}`) : null;
            const catalog = catalogDoc ? await read(catalogDoc) : null;
            await doc.set({ data: next });
            if (catalogDoc) await catalogDoc.set({ data: { books: [...(catalog && catalog.books || []).filter((item) => item.id !== bookMatch[2]), bookSummary(bookMatch[2], next)] } });
            // 已分享的结算单保留当时的姓名与金额；重新分享时使用新名称。
            return { name };
          });
          return { ok: true, data: result };
        }
        if (event.action === 'viewShare' || event.action === 'viewMember') {
          const confirmed = identity && identity.status === 'confirmed';
          const invited = confirmed && ((state.ledger.freeMembers || []).includes(identity.index) || (snapshot.ledger.freeMembers || []).includes(identity.index));
          const hideInvited = !owns && (!confirmed || invited);
          const groups = state.ledger.familyNames || [];
          const representatives = state.ledger.familyRepresentatives || groups.map((group, index) => groups.indexOf(group) === index ? index : -1);
          const canRenameGroup = !!(confirmed && state.ledger.settlementMode === 'family' && representatives.includes(identity.index));
          return { ok: true, data: { ledger: hideInvited ? shareLedger(snapshot.ledger) : snapshot.ledger, createdAt: snapshot.createdAt, hideInvited,
            averageCents: Math.round(summarize(snapshot.ledger).total / snapshot.ledger.members.length),
            memberIndex: confirmed && !invited ? identity.index : null,
            avatars: hideInvited ? {} : await memberAvatars(db, { ...state, _id: snapshot.ownerId }, [], cloud),
            identity: { status: owns ? 'owner' : identity ? identity.status : 'unclaimed', code: !owns && identity && identity.status === 'pending' ? identity.code : '', canRenameGroup, groupName: canRenameGroup ? groups[identity.index] : '' } } };
        }
        if (event.action === 'claimOptions') {
          const taken = new Set(Object.values(state.claims || {}).filter((claim) => claim.status === 'confirmed').map((claim) => claim.index));
          if (Number.isInteger(state.creatorIndex)) taken.add(state.creatorIndex);
          return { ok: true, data: { members: state.ledger.members.map((name, index) => ({ name, index })).filter((item) => !taken.has(item.index)) } };
        }
        const result = await db.runTransaction(async (tx) => {
          const doc = tx.collection(COLLECTION).doc(snapshot.ownerId);
          const latest = await read(doc);
          if (!latest || !latest.ledger || latest.shareToken !== event.token) fail('SHARE', '分享已停止，请重新打开');
          if (!Number.isInteger(event.index) || event.index < 0 || event.index >= latest.ledger.members.length) fail('INVALID', '请选择成员');
          const claims = latest.claims || {};
          if (latest.creatorIndex === event.index) fail('CLAIM', '这位成员是记账人，请选择自己');
          if (claims[owner] && claims[owner].status === 'confirmed') fail('CLAIM', '已确认身份，如需更改请联系记账人');
          if (claims[owner] && claims[owner].status === 'pending' && claims[owner].index === event.index) return { code: claims[owner].code };
          if (!claims[owner] && Object.keys(claims).length >= 100) fail('CLAIM', '申请较多，请联系记账人');
          let code;
          do { code = String(crypto.randomInt(100000, 1000000)); } while (Object.values(claims).some((item) => item.status === 'pending' && item.code === code));
          claims[owner] = { id: crypto.randomBytes(12).toString('hex'), index: event.index, status: 'pending', code };
          await doc.update({ data: { claims } });
          return { code };
        });
        return { ok: true, data: result };
      }
      if (['bindings', 'reviewClaim'].includes(event.action)) {
        const result = await db.runTransaction(async (tx) => {
          const doc = tx.collection(COLLECTION).doc(ownerId);
          const state = await read(doc);
          if (!state || !state.ledger) fail('NOT_FOUND', '账本不存在');
          const claims = state.claims || {};
          if (event.action === 'reviewClaim') {
            const entry = Object.values(claims).find((item) => item.id === event.claimId);
            if (!entry || !['confirm', 'reject', 'revoke'].includes(event.decision)) fail('CLAIM', '申请已失效，请刷新');
            if (event.decision === 'confirm') {
              if (entry.index === state.creatorIndex) fail('CLAIM', '这位成员是记账人');
              if (entry.status !== 'pending' && entry.status !== 'confirmed') fail('CLAIM', '申请已失效，请刷新');
              if (Object.values(claims).some((item) => item.id !== entry.id && item.index === entry.index && item.status === 'confirmed')) fail('CLAIM', '这位成员已关联其他账号，请先解除原关联');
              entry.status = 'confirmed';
            } else entry.status = 'rejected';
            await doc.update({ data: { claims } });
          }
          return { claims: Object.values(claims).filter((item) => item.status !== 'rejected').map((item) => ({ id: item.id, name: state.ledger.members[item.index], status: item.status, code: item.code })) };
        });
        return { ok: true, data: result };
      }
      const writing = event.action === 'save' || event.action === 'delete';
      if (!['save', 'share', 'revoke', 'delete'].includes(event.action)) fail('ACTION', '不支持的操作');
      if (!Number.isSafeInteger(event.revision) || event.revision < 0) fail('INVALID', '账本版本无效');
      let ledger;
      if (writing) {
        if (!/^[a-zA-Z0-9-]{8,100}$/.test(event.requestId || '')) fail('INVALID', '保存请求无效');
        try { ledger = event.action === 'delete' ? null : cleanLedger(event.ledger); } catch (error) { fail('INVALID', error.message); }
      }
      const result = await db.runTransaction(async (tx) => {
        const doc = tx.collection(COLLECTION).doc(ownerId);
        const state = await read(doc) || { revision: 0, ledger: null, shareToken: '' };
        const digest = writing ? hash(JSON.stringify({ ledger, creatorIndex: event.requireIdentity ? event.creatorIndex : null })) : '';
        if (writing && state.requestId === event.requestId && state.digest === digest) return { ledger: state.ledger, revision: state.revision, shareToken: state.shareToken, memberIndex: Number.isInteger(state.creatorIndex) ? state.creatorIndex : null };
        if (state.deleted || (event.action === 'delete' && !state.ledger)) fail('NOT_FOUND', '这本账本已删除或不存在');
        if (state.revision !== event.revision) fail('CONFLICT', '这本账本有新的修改，请重新打开后再试');
        if (writing) {
          // 目录和账本在同一事务内保存，避免成功记账却无法在列表找到。
          const catalogDoc = tx.collection(COLLECTION).doc(catalogId);
          const catalog = ledgerId !== 'legacy' ? await read(catalogDoc) : null;
          const books = catalog && catalog.books || [];
          if (ledgerId !== 'legacy' && ledger && !books.some((item) => item.id === ledgerId) && books.length >= 500) fail('INVALID', '最多保存 500 本账本');
          const next = { ...state, ledger, revision: state.revision + 1, requestId: event.requestId, digest, updatedAt: Date.now() };
          if (ledger && !state.ledger && (event.creatorIndex !== undefined || event.requireIdentity)) {
            if (!Number.isInteger(event.creatorIndex) || event.creatorIndex < 0 || event.creatorIndex >= ledger.members.length) fail('INVALID', '请选择你在名单中的姓名');
            next.creatorIndex = event.creatorIndex;
          }
          delete next._id;
          if (ledger === null) next.shareToken = '';
          // 受邀名单变化后旧快照可能包含新受邀成员的信息，必须停止旧分享。
          if (ledger && state.ledger && JSON.stringify([...(ledger.freeMembers || [])].sort((a, b) => a - b)) !== JSON.stringify([...(state.ledger.freeMembers || [])].sort((a, b) => a - b))) next.shareToken = '';
          if (event.action === 'delete') next.deleted = true;
          await doc.set({ data: next });
          if (ledgerId !== 'legacy') {
            const entries = books.filter((item) => item.id !== ledgerId);
            if (ledger) entries.push(bookSummary(ledgerId, next));
            await catalogDoc.set({ data: { books: entries } });
          }
          return { ledger, revision: next.revision, shareToken: next.shareToken, memberIndex: Number.isInteger(next.creatorIndex) ? next.creatorIndex : null };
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
      const known = ['AUTH', 'INVALID', 'CONFLICT', 'SHARE', 'EMPTY', 'ACTION', 'NOT_FOUND', 'CLAIM'].includes(error.code);
      if (!known) console.error('AA cloud operation failed', error.code || error.errCode || 'UNKNOWN');
      return { ok: false, code: known ? error.code : 'SERVER', message: known ? error.message : '暂时无法打开账本，请稍后重试' };
    }
  };
}

module.exports = { createHandler, cleanLedger };
