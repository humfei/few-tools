const { checkImage } = require('./content-safety');
const { developerAction } = require('./developer');
const { shareLedger } = require('./share-ledger');
const { readProfile, profileView, saveProfile, memberAvatars, ensureProfileIdentity } = require('./profile');
const crypto = require('node:crypto');
const { createPrivateInvitation } = require('./private-invitation');
const { plan, statusView, resetChangedPlan } = require('./transfer-status');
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

function createHandler(db, cloud, privateInvitation = createPrivateInvitation()) {
  return async (event = {}, context = {}) => {
    try {
      if (context.APPID !== APPID || !context.OPENID) fail('AUTH', '请从几样工具小程序打开');
      if (typeof event.action === 'string' && event.action.startsWith('developer')) return { ok: true, data: await developerAction(db, event, context, read, bookSummary, cloud) };
      await ensureProfileIdentity(db, context.OPENID);
      if (event.action === 'getProfileReset') return { ok: true, data: { resetAt: (await readProfile(db, hash(context.OPENID))).resetAt || 0 } };
      if (event.action === 'checkImage') return { ok: true, data: await checkImage(event, context, cloud) };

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
      if (event.action === 'setTransferStatus') {
        if (typeof event.paid !== 'boolean' || !Number.isInteger(event.index)) fail('INVALID', '转账状态无效');
        const result = await db.runTransaction(async tx => {
          const doc = tx.collection(COLLECTION).doc(ownerId);
          const state = await read(doc);
          if (!state || !state.ledger || state.deleted) fail('NOT_FOUND', '账本不存在');
          const current = statusView(state);
          if (event.key !== current.key || event.version !== current.version) fail('CONFLICT', '转账方案或状态已更新，请刷新后重试');
          if (event.index < 0 || event.index >= plan(state.ledger).length) fail('INVALID', '转账项目不存在');
          const paid = current.paid.flatMap((value, index) => (index === event.index ? event.paid : value) ? [index] : []);
          const transferStatus = { key: current.key, version: current.version + 1, paid };
          await doc.update({ data: { transferStatus } });
          return statusView({ ...state, transferStatus });
        });
        return { ok: true, data: result };
      }
      if (event.action === 'load') {
        const state = await read(ref);
        if ((state && state.deleted) || (ledgerId !== 'legacy' && (!state || !state.ledger))) fail('NOT_FOUND', '这本账本不存在，请返回我的账本');
        return { ok: true, data: { ledger: state && state.ledger || null, transferStatus: state && state.ledger ? statusView(state) : {}, revision: state ? state.revision : 0, shareToken: state && state.shareToken || '',
          memberIndex: state && Number.isInteger(state.creatorIndex) ? state.creatorIndex : null,
          avatars: state && state.ledger ? await memberAvatars(db, { ...state, _id: ownerId }, [], cloud) : {} } };
      }
      if (['joinOptions', 'joinMember', 'viewInvitation', 'authorizeInvitation', 'enterInvitation', 'viewMember', 'viewShare', 'claimOptions', 'requestClaim', 'renameSelf', 'renameGroup', 'updateMemberInfo'].includes(event.action)) {
        const memberAccess = event.action === 'viewMember' || (['renameSelf', 'renameGroup', 'updateMemberInfo'].includes(event.action) && event.memberBook !== undefined);
        if (memberAccess && !/^(owner_[a-f0-9]{64}|book_[a-f0-9]{64}_[a-zA-Z0-9-]{8,80})$/.test(event.memberBook || '')) fail('NOT_FOUND', '账本不存在');
        if (!memberAccess && !/^[a-f0-9]{48}$/.test(event.token || '')) fail('SHARE', '结算单链接无效或已撤销');
        const snapshot = memberAccess ? { ownerId: event.memberBook } : await read(db.collection(COLLECTION).doc(`share_${hash(event.token)}`));
        if (!snapshot) fail('SHARE', '结算单链接无效或已撤销');
        const state = await read(db.collection(COLLECTION).doc(snapshot.ownerId));
        if (!state || !state.ledger || state.deleted || (!memberAccess && state.shareToken !== event.token)) fail('SHARE', '该结算单已撤销或已生成新的分享');
        const owns = snapshot.ownerId === legacyId || snapshot.ownerId.startsWith(`book_${owner}_`);
        if (!owns && (state.removedVisitors || {})[owner]) fail('CLAIM', '你已被移出这本账本，无法继续访问');
        const identity = owns && Number.isInteger(state.creatorIndex) ? { status: 'confirmed', index: state.creatorIndex } : (state.claims || {})[owner];
        const grantId = `invite_grant_${hash(event.token || '')}_${owner}`;
        const admitted = owns || (identity && identity.status === 'confirmed') || !!(await read(db.collection(COLLECTION).doc(grantId)));
        if (event.action === 'authorizeInvitation') {

          if (admitted) return { ok: true, data: { authorized: true } };
          if (!event.proof) return { ok: true, data: { authorized: false } };
          const activityId = await privateInvitation.verify(event.proof, context.OPENID);
          await db.runTransaction(async tx => {
            const latest = await read(tx.collection(COLLECTION).doc(snapshot.ownerId));
            const activity = await read(tx.collection(COLLECTION).doc(`invite_activity_${hash(activityId)}`));
            if (!latest || latest.deleted || latest.shareToken !== event.token) fail('SHARE', '邀请已停止');
            if ((latest.removedVisitors || {})[owner]) fail('CLAIM', '你已被移出这本账本，无法继续加入');

            if (!activity || activity.ownerId !== snapshot.ownerId || activity.token !== event.token) throw Object.assign(new Error('邀请记录不匹配，请从记账人新发送的卡片重试'), { code: 'PRIVATE', diagnosticReason: 'activity-record-mismatch' });
            if (activity.verifyUntil && activity.verifyUntil <= Date.now()) throw Object.assign(new Error('微信邀请凭证已过期，请联系记账人重新发送'), { code: 'PRIVATE', diagnosticReason: 'activity-expired' });
            await tx.collection(COLLECTION).doc(grantId).set({ data: { ownerId: snapshot.ownerId } });
          });

          return { ok: true, data: { authorized: true } };
        }
        if (!memberAccess && state.privateInvitation && !admitted) fail('PRIVATE', '请打开记账人直接发送给你或所在群的邀请');
        if (event.action === 'viewInvitation') { snapshot.ledger = state.ledger; snapshot.createdAt = state.updatedAt; }
        if (memberAccess) {
          if (!identity || identity.status !== 'confirmed') fail('CLAIM', '你已不在这本账本的成员中');
          snapshot.ledger = state.ledger;
          snapshot.createdAt = state.updatedAt;
        }
        if (event.action === 'enterInvitation') {
          const profile = await readProfile(db, owner);
          if (!profile.nickname || !profile.avatarFile) fail('PROFILE', '请先设置头像和昵称');
          await db.runTransaction(async (tx) => {
            const doc = tx.collection(COLLECTION).doc(snapshot.ownerId);
            const latest = await read(doc);
            if (!latest || latest.deleted || latest.shareToken !== event.token) fail('SHARE', '邀请已停止');
            if (owns) return;
            if ((latest.removedVisitors || {})[owner]) fail('CLAIM', '你已被移出这本账本，无法继续加入');
            const visitors = latest.visitors || {};
            if (!visitors[owner]) {
              if (Object.keys(visitors).length >= 100) fail('CLAIM', '加入人数较多，请联系记账人');
              visitors[owner] = { id: crypto.randomBytes(12).toString('hex'), joinedAt: Date.now() };
              await doc.update({ data: { visitors } });
            }
          });
          snapshot.ledger = state.ledger;
          snapshot.createdAt = state.updatedAt;
        }
        if (['renameSelf', 'renameGroup', 'updateMemberInfo'].includes(event.action)) {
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
            if (event.action === 'updateMemberInfo') {
              if (members.some((item, index) => index !== claim.index && item === name)) fail('INVALID', '这个名字已有人使用');
              let familyNames = latest.ledger.familyNames;
              if (event.groupName !== undefined) {
                const groupName = typeof event.groupName === 'string' ? event.groupName.trim() : '';
                if (!groupName || groupName.length > 12) fail('INVALID', '组名请填写 1–12 字');
                if (latest.ledger.settlementMode !== 'family') fail('CLAIM', '当前账本没有分组');
                const representatives = latest.ledger.familyRepresentatives || familyNames.map((group, index) => familyNames.indexOf(group) === index ? index : -1);
                if (!representatives.includes(claim.index)) fail('CLAIM', '只有本组负责人可以修改组名');
                const previous = familyNames[claim.index];
                if (familyNames.some(group => group !== previous && group === groupName)) fail('INVALID', '这个组名已被使用');
                familyNames = familyNames.map(group => group === previous ? groupName : group);
              }
              members[claim.index] = name;
              ledger = cleanLedger({ ...latest.ledger, members, ...(familyNames ? { familyNames } : {}) });
            } else if (event.action === 'renameGroup') {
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
            resetChangedPlan(latest, next);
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
        if (['viewInvitation', 'enterInvitation', 'viewShare', 'viewMember'].includes(event.action)) {
          const confirmed = identity && identity.status === 'confirmed';
          const invited = confirmed && ((state.ledger.freeMembers || []).includes(identity.index) || (snapshot.ledger.freeMembers || []).includes(identity.index));
          const hideInvited = !owns && (!confirmed || invited);
          const groups = state.ledger.familyNames || [];
          const representatives = state.ledger.familyRepresentatives || groups.map((group, index) => groups.indexOf(group) === index ? index : -1);
          const canRenameGroup = !!(confirmed && state.ledger.settlementMode === 'family' && representatives.includes(identity.index));
          return { ok: true, data: { ledger: hideInvited ? shareLedger(snapshot.ledger) : snapshot.ledger, transferStatus: statusView(state, hideInvited ? shareLedger(snapshot.ledger) : snapshot.ledger), createdAt: snapshot.createdAt, hideInvited,
            averageCents: Math.round(summarize(snapshot.ledger).total / snapshot.ledger.members.length),
            memberIndex: confirmed && !invited ? identity.index : null,
            avatars: hideInvited ? {} : await memberAvatars(db, { ...state, _id: snapshot.ownerId }, [], cloud),
            identity: { name: confirmed ? state.ledger.members[identity.index] : '', status: owns ? 'owner' : identity ? identity.status : 'unclaimed', code: !owns && identity && identity.status === 'pending' ? identity.code : '', canRenameGroup, groupName: canRenameGroup ? groups[identity.index] : '' } } };
        }
        if (event.action === 'joinOptions') {
          const profile = await profileView(await readProfile(db, owner), cloud);
          const taken = new Set(Object.values(state.claims || {}).filter(claim => claim.status === 'confirmed').map(claim => claim.index));
          if (Number.isInteger(state.creatorIndex)) taken.add(state.creatorIndex);
          return { ok: true, data: { profile, title: state.ledger.title, bound: owns || !!(identity && identity.status === 'confirmed'), revision: state.revision, avatars: await memberAvatars(db, { ...state, _id: snapshot.ownerId }, [], cloud),
            members: state.ledger.members.map((name, index) => ({ name, index, group: (state.ledger.familyNames || [])[index] || '', bound: taken.has(index) })) } };
        }
        if (event.action === 'joinMember') {
          const result = await db.runTransaction(async tx => {
            const doc = tx.collection(COLLECTION).doc(snapshot.ownerId);
            const latest = await read(doc);
            if (!latest || latest.deleted || !latest.ledger || latest.shareToken !== event.token) fail('SHARE', '邀请已停止');
            if (owns) fail('CLAIM', '你是这本账本的记账人');
            if ((latest.removedVisitors || {})[owner]) fail('CLAIM', '你已被移出这本账本，无法加入');
            if (latest.privateInvitation && !(await read(tx.collection(COLLECTION).doc(grantId)))) fail('PRIVATE', '请从记账人发送的邀请进入');
            const claims = latest.claims || {};
            const current = claims[owner];
            if (current && current.status === 'confirmed') {
              if (current.index === event.index) return { memberBook: snapshot.ownerId };
              fail('CLAIM', '你已绑定其他成员，请联系记账人调整');
            }
            if (latest.revision !== event.revision) fail('CONFLICT', '成员名单有变化，请重新选择');
            if (!Number.isInteger(event.index) || event.index < 0 || event.index >= latest.ledger.members.length) fail('INVALID', '请选择自己');
            if (latest.creatorIndex === event.index || Object.values(claims).some(claim => claim.status === 'confirmed' && claim.index === event.index)) fail('CONFLICT', '这位成员已加入，请重新选择');
            if (!current && Object.keys(claims).length >= 100) fail('CLAIM', '加入人数较多，请联系记账人');
            if (!(await readProfile(tx, owner)).avatarFile) fail('PROFILE', '请先设置头像，再加入账本');
            claims[owner] = { id: crypto.randomBytes(12).toString('hex'), index: event.index, status: 'confirmed', code: '' };
            const visitors = { ...(latest.visitors || {}) };
            delete visitors[owner];
            await doc.update({ data: { claims, visitors } });
            return { memberBook: snapshot.ownerId };
          });
          return { ok: true, data: result };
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
          if ((latest.removedVisitors || {})[owner]) fail('CLAIM', '你已被移出这本账本，无法申请绑定');
          const claims = latest.claims || {};
          if (latest.creatorIndex === event.index) fail('CLAIM', '这位成员是记账人，请选择自己');
          if (claims[owner] && claims[owner].status === 'confirmed') fail('CLAIM', '已确认身份，如需更改请联系记账人');
          if (claims[owner] && claims[owner].status === 'pending' && claims[owner].index === event.index) return { code: claims[owner].code };
          if (!claims[owner] && Object.keys(claims).length >= 100) fail('CLAIM', '申请较多，请联系记账人');
          let code;
          do { code = String(crypto.randomInt(1000, 10000)); } while (Object.values(claims).some((item) => item.status === 'pending' && item.code === code));
          claims[owner] = { id: crypto.randomBytes(12).toString('hex'), index: event.index, status: 'pending', code };
          await doc.update({ data: { claims } });
          return { code };
        });
        return { ok: true, data: result };
      }
      if (['bindings', 'reviewClaim', 'bindVisitor', 'removeVisitor'].includes(event.action)) {
        const result = await db.runTransaction(async (tx) => {
          const doc = tx.collection(COLLECTION).doc(ownerId);
          const state = await read(doc);
          if (!state || !state.ledger || state.deleted) fail('NOT_FOUND', '账本不存在');
          const claims = state.claims || {};
          let confirmedUser;
          if (event.action === 'removeVisitor') {
            const visitor = Object.entries(state.visitors || {}).find(([, item]) => item.id === event.visitorId);
            if (visitor) {
              if (claims[visitor[0]] && claims[visitor[0]].status === 'confirmed') fail('CLAIM', '这位用户已绑定成员，不能作为游客移除');
              state.removedVisitors = { ...(state.removedVisitors || {}) };
              if (event.preventRejoin === true) state.removedVisitors[visitor[0]] = true;
              else delete state.removedVisitors[visitor[0]];
              delete state.visitors[visitor[0]];
              delete claims[visitor[0]];
            }
          }
          if (event.action === 'bindVisitor') {
            const visitor = Object.entries(state.visitors || {}).find(([, item]) => item.id === event.visitorId);
            if (!visitor) fail('CLAIM', '游客已离开或不存在');
            if (!Number.isInteger(event.index) || event.index < 0 || event.index >= state.ledger.members.length || event.index === state.creatorIndex) fail('CLAIM', '请选择可绑定的成员');
            if (claims[visitor[0]] && claims[visitor[0]].status === 'confirmed') fail('CLAIM', '这位游客已绑定其他成员');
            if (Object.values(claims).some((item) => item.index === event.index && item.status === 'confirmed')) fail('CLAIM', '成员已绑定，请先解除原关联');
            confirmedUser = visitor[0];
            claims[confirmedUser] = { id: crypto.randomBytes(12).toString('hex'), index: event.index, status: 'confirmed', code: '' };
          }
          if (event.action === 'reviewClaim') {
            const pair = Object.entries(claims).find(([, item]) => item.id === event.claimId);
            const entry = pair && pair[1];
            if (!entry || !['confirm', 'reject', 'revoke'].includes(event.decision)) fail('CLAIM', '申请已失效，请重新打开');
            if (event.decision === 'confirm') {
              if (entry.index === state.creatorIndex) fail('CLAIM', '这位成员是记账人');
              if (entry.status !== 'pending' && entry.status !== 'confirmed') fail('CLAIM', '申请已失效，请重新打开');
              if (Object.values(claims).some((item) => item.id !== entry.id && item.index === entry.index && item.status === 'confirmed')) fail('CLAIM', '这位成员已关联其他账号，请先解除原关联');
              if (entry.status === 'pending') confirmedUser = pair[0];
              entry.status = 'confirmed';
            } else entry.status = 'rejected';
          }
          let next = state;
          if (confirmedUser) {
            const profile = await readProfile(tx, confirmedUser);
            if (event.action === 'bindVisitor' && (!profile.nickname || !profile.avatarFile)) fail('PROFILE', '请让游客先设置头像和昵称');
            if (profile.nickname) {
              const index = claims[confirmedUser].index;
              const members = state.ledger.members.slice();
              // 同名用户保留昵称主体，追加简短序号满足账本成员唯一性。
              let name = profile.nickname;
              for (let n = 2; members.some((item, i) => i !== index && item === name); n += 1) name = profile.nickname.slice(0, 12 - String(n).length) + n;
              members[index] = name;
              next = { ...state, ledger: cleanLedger({ ...state.ledger, members }), revision: state.revision + 1, updatedAt: Date.now(), requestId: '', digest: '' };
            }
          }
          if (event.action !== 'bindings') {
            const catalogDoc = ledgerId !== 'legacy' ? tx.collection(COLLECTION).doc(catalogId) : null;
            const catalog = catalogDoc ? await read(catalogDoc) : null;
            next = { ...next, claims };
            resetChangedPlan(state, next);
            delete next._id;
            await doc.set({ data: next });
            if (catalogDoc) await catalogDoc.set({ data: { books: [...(catalog && catalog.books || []).filter((item) => item.id !== ledgerId), bookSummary(ledgerId, next)] } });
          }
          return { claims: Object.entries(claims).filter(([, item]) => item.status !== 'rejected').map(([user, item]) => ({ id: item.id, index: item.index, name: next.ledger.members[item.index], status: item.status, code: item.code, user })),
            visitors: Object.entries(state.visitors || {}).filter(([user]) => !claims[user] || claims[user].status !== 'confirmed').map(([user, item]) => ({ ...item, user })) };
        });
        // 仅记账人可访问游客资料；对前端只暴露随机标识，不暴露账号标识。
        await Promise.all([...result.claims, ...result.visitors].map(async (item) => {
          const profile = await profileView(await readProfile(db, item.user), cloud);
          delete item.user;
          Object.assign(item, profile);
        }));
        return { ok: true, data: result };
      }
      const writing = event.action === 'save' || event.action === 'delete';
      if (!['save', 'share', 'privateShare', 'revoke', 'delete'].includes(event.action)) fail('ACTION', '不支持的操作');
      if (!Number.isSafeInteger(event.revision) || event.revision < 0) fail('INVALID', '账本版本无效');
      let ledger;
      if (writing) {
        if (!/^[a-zA-Z0-9-]{8,100}$/.test(event.requestId || '')) fail('INVALID', '保存请求无效');
        try { ledger = event.action === 'delete' ? null : cleanLedger(event.ledger); } catch (error) { fail('INVALID', error.message); }
      }
      let privateActivity;
      let preparedToken;
      if (event.action === 'privateShare') {
        const current = await read(ref);
        if (!current || current.deleted || !current.ledger) fail('NOT_FOUND', '账本不存在');
        if (current.revision !== event.revision) fail('CONFLICT', '这本账本有新的修改，请重新打开后再试');
        preparedToken = current.shareToken || '';

        const cached = current.privateActivity;
        privateActivity = cached && preparedToken && cached.token === preparedToken && cached.expiresAt > Date.now() + 120000
          ? cached : await privateInvitation.create(context.OPENID);
      }
      const result = await db.runTransaction(async (tx) => {
        const doc = tx.collection(COLLECTION).doc(ownerId);
        const state = await read(doc) || { revision: 0, ledger: null, shareToken: '' };
        const digest = writing ? hash(JSON.stringify({ ledger, creatorIndex: event.requireIdentity ? event.creatorIndex : null })) : '';
        if (writing && state.requestId === event.requestId && state.digest === digest) return { ledger: state.ledger, transferStatus: statusView(state), revision: state.revision, shareToken: state.shareToken, memberIndex: Number.isInteger(state.creatorIndex) ? state.creatorIndex : null };
        if (state.deleted || (event.action === 'delete' && !state.ledger)) fail('NOT_FOUND', '这本账本已删除或不存在');
        if (state.revision !== event.revision) fail('CONFLICT', '这本账本有新的修改，请重新打开后再试');
        if (privateActivity && (state.shareToken || '') !== preparedToken) fail('CONFLICT', '邀请状态已变化，请重新打开邀请窗口');
        if (writing) {
          // 目录和账本在同一事务内保存，避免成功记账却无法在列表找到。
          const catalogDoc = tx.collection(COLLECTION).doc(catalogId);
          const catalog = ledgerId !== 'legacy' ? await read(catalogDoc) : null;
          const books = catalog && catalog.books || [];
          if (ledgerId !== 'legacy' && ledger && !books.some((item) => item.id === ledgerId) && books.length >= 500) fail('INVALID', '最多保存 500 本账本');
          const next = { ...state, ledger, revision: state.revision + 1, requestId: event.requestId, digest, updatedAt: Date.now() };
          resetChangedPlan(state, next);
          if (ledger && !state.ledger && (event.creatorIndex !== undefined || event.requireIdentity)) {
            if (!Number.isInteger(event.creatorIndex) || event.creatorIndex < 0 || event.creatorIndex >= ledger.members.length) fail('INVALID', '请选择你在名单中的姓名');
            next.creatorIndex = event.creatorIndex;
          }
          delete next._id;
          if (ledger === null) next.shareToken = '';
          // 名单变化时更新隐私快照，保留原邀请链接。
          if (ledger && state.shareToken && state.ledger && JSON.stringify([state.ledger.members, state.ledger.freeMembers]) !== JSON.stringify([ledger.members, ledger.freeMembers])) {
            await tx.collection(COLLECTION).doc(`share_${hash(state.shareToken)}`).set({ data: { ownerId, ledger, createdAt: Date.now() } });
          }
          if (event.action === 'delete') next.deleted = true;
          await doc.set({ data: next });
          if (ledgerId !== 'legacy') {
            const entries = books.filter((item) => item.id !== ledgerId);
            if (ledger) entries.push(bookSummary(ledgerId, next));
            await catalogDoc.set({ data: { books: entries } });
          }
          return { ledger, transferStatus: statusView(next), revision: next.revision, shareToken: next.shareToken, memberIndex: Number.isInteger(next.creatorIndex) ? next.creatorIndex : null };
        }
        if (event.action === 'revoke') {
          if (state.revision) await doc.update({ data: { shareToken: '' } });
          return { shareToken: '' };
        }
        if (!state.ledger) fail('EMPTY', '请先创建账本再邀请成员');
        // 邀请持续有效，不因成员绑定、改名或记账导致的版本变化更换链接。
        const token = state.shareToken || crypto.randomBytes(24).toString('hex');
        if (!state.shareToken) await tx.collection(COLLECTION).doc(`share_${hash(token)}`).set({ data: { ownerId, ledger: state.ledger, createdAt: Date.now() } });
        if (privateActivity) {
          // 轮换时保留旧活动映射，已发出的卡片仍可在微信允许的窗口内验证。
          await tx.collection(COLLECTION).doc(`invite_activity_${hash(privateActivity.activityId)}`).set({ data: { ownerId, token, ...(privateActivity.verifyUntil ? { verifyUntil: privateActivity.verifyUntil } : {}) } });
        }
        await doc.update({ data: { shareToken: token, shareRevision: state.revision, ...(privateActivity ? { privateInvitation: true, privateActivity: { ...privateActivity, token } } : {}) } });
        return { shareToken: token, ...(privateActivity ? { activityId: privateActivity.activityId, expiresAt: privateActivity.expiresAt || 0 } : {}) };
      });
      return { ok: true, data: result };
    } catch (error) {
      const known = ['PRIVATE', 'PRIVATE_CONFIG', 'AUTH', 'INVALID', 'CONFLICT', 'SHARE', 'EMPTY', 'ACTION', 'NOT_FOUND', 'CLAIM', 'PROFILE', 'CONTENT_REJECTED', 'SAFETY_UNAVAILABLE'].includes(error.code);
      if (!known) console.error('AA cloud operation failed', error.code || error.errCode || 'UNKNOWN');
      const reasons = ['proof-invalid', 'session-identity', 'session-key-missing', 'decrypt-failed', 'payload-json', 'watermark-missing', 'watermark-appid', 'activity-conflicting', 'activity-missing', 'activity-record-mismatch', 'activity-expired'];
      const diagnosticReason = reasons.includes(error.diagnosticReason) ? error.diagnosticReason : undefined;
      return { ok: false, code: known ? error.code : 'SERVER', message: known ? error.message : '暂时无法打开账本，请稍后重试', ...(diagnosticReason ? { diagnosticReason } : {}) };
    }
  };
}

module.exports = { createHandler, cleanLedger };
