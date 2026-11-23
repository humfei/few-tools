const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const { createRequire } = require('node:module');
const { createHandler } = require('../cloudfunctions/aaLedger/service');
const { createLedger } = require('../miniprogram/utils/aa-ledger');
const { request } = require('../miniprogram/utils/aa-cloud');
const context = (user) => ({ APPID: require('../cloudfunctions/aaLedger/deployment').appid, OPENID: user });
function database() {
  let docs = new Map();
  const access = (map) => ({ collection: () => ({
    where(filter) {
      let offset = 0;
      let size = 100;
      return {
        skip(value) { offset = value; return this; },
        limit(value) { size = value; return this; },
        async get() {
          const data = [...map].map(([id, value]) => ({ ...structuredClone(value), _id: id }))
            .filter(value => Object.entries(filter).every(([key, expected]) => key.split('.').reduce((item, part) => item && item[part], value) === expected));
          return { data: data.slice(offset, offset + size) };
        },
      };
    },
    doc: (id) => ({
    async get() { if (!map.has(id)) throw Object.assign(new Error('document not found'), { code: 'DOCUMENT_NOT_FOUND' }); return { data: structuredClone(map.get(id)) }; },
    async set({ data }) { map.set(id, structuredClone(data)); },
    async remove() { map.delete(id); },
    async update({ data }) { map.set(id, { ...map.get(id), ...structuredClone(data) }); },
  }) }) });
  return {
    collection: (...args) => access(docs).collection(...args),
    async runTransaction(fn) { const next = structuredClone(docs); const result = await fn(access(next)); docs = next; return result; },
  };
}
function ledger() {
  const value = createLedger('出游', ['甲', '乙']);
  value.expenses = [{ id: '1', note: '餐费', cents: 10000, payer: 0, participants: [0, 1] }];
  return value;
}

test('进入账本即后台准备邀请，不阻塞内容，打开弹窗复用进行中的请求', async () => {
  let finish;
  let requests = 0;
  const p = page({ updateShareMenu(options) { options.success(); } }, async action => {
    if (action === 'load') return { ledger: ledger(), revision: 1 };
    if (action === 'bindings') return { claims: [] };
    if (action === 'privateShare') { requests++; return new Promise(resolve => { finish = resolve; }); }
  });
  await p.onLoad({ id: 'prewarm-book' });
  assert.equal(requests, 1);
  assert.equal(p.data.ready, true);
  assert.equal(p.data.loading, false);
  assert.equal(p.data.busy, false);
  assert.equal(p.data.invitationPanel, false);
  assert.equal(p.data.sharePreparing, true);
  await p.onMembersOpen();
  assert.equal(requests, 1);
  finish({ shareToken: 'token', activityId: 'activity', expiresAt: Date.now() + 3600000 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.data.shareReady, true);
  await p.onPrepareShare();
  assert.equal(requests, 1);
});

test('后台邀请失败不锁住记账，离开页面后不启动排队的准备任务', async () => {
  const callbacks = [];
  let calls = 0;
  const p = page({ nextTick(callback) { callbacks.push(callback); }, showToast() { assert.fail('后台准备不能弹提示'); } }, async action => {
    if (action === 'load') return { ledger: ledger(), revision: 1 };
    if (action === 'bindings') return { claims: [] };
    calls++;
    throw Object.assign(new Error('请稍后重试'), { code: 'CONFLICT' });
  });
  await p.onLoad({ id: 'prewarm-book' });
  callbacks.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(p.data.conflict, false);
  assert.equal(p.data.error, '');
  assert.equal(p.data.ready, true);
  assert.equal(p.data.sharePreparing, false);
  p.prewarmInvitation();
  p.onUnload();
  callbacks.shift()();
  assert.equal(calls, 1);
});

test('新建账本和支出校验使用自动消失的轻提示，保留草稿且不发起保存', async () => {
  const notices = [];
  let requests = 0;
  const p = page({ showToast: notice => notices.push(notice), showModal() { assert.fail('校验不得使用需关闭的弹窗'); } }, async () => { requests += 1; });
  p.setData({ familyDraft: [{ name: '', family: '猫队' }], titleInput: '周末出游', creatorIndex: -1 });
  await p.onNewBookSubmit();
  assert.equal(notices[0].title, '请先填写成员姓名');
  assert.equal(notices[0].icon, 'none');
  assert.equal(notices[0].duration, 3000);
  assert.equal(notices[0].mask, false);
  assert.equal(p.data.titleInput, '周末出游');
  assert.equal(p.data.familyDraft.length, 1);
  p.ledger = ledger();
  p.setData({ editing: true, note: '午餐', amount: '20', payer: -1 });
  await p.onSave();
  assert.equal(notices[1].title, '请选择垫付人');
  assert.equal(p.data.note, '午餐');
  assert.equal(p.data.amount, '20');
  assert.equal(p.data.editing, true);
  assert.equal(requests, 0);
});

test('旧游客和已验证未绑定账号不能读取账目，绑定后开放，解除后立即收回', async () => {
  const db = database();
  const run = (event, user = '创建人') => createHandler(db)(event, context(user));
  const hash = user => require('node:crypto').createHash('sha256').update(user).digest('hex');
  const ledgerId = 'members-only-book';
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'members-only-save' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  const memberBook = `book_${hash('创建人')}_${ledgerId}`;
  await db.collection('aa_data').doc(memberBook).update({ data: { visitors: { [hash('旧游客')]: { id: 'old-visitor' } } } });
  await db.collection('aa_data').doc(`invite_grant_${hash(token)}_${hash('旧游客')}`).set({ data: { ownerId: memberBook } });
  for (const action of ['viewInvitation', 'viewShare', 'enterInvitation']) {
    const result = await run({ action, token }, '旧游客');
    assert.equal(result.code, 'CLAIM');
    assert.equal(result.data, undefined);
  }
  for (const action of ['bindVisitor', 'removeVisitor']) assert.equal((await run({ action, ledgerId, visitorId: 'old-visitor', index: 1 })).code, 'ACTION');
  assert.equal((await run({ action: 'bindings', ledgerId })).data.visitors, undefined);
  assert.equal((await run({ action: 'joinOptions', token }, '旧游客')).ok, true);
  await db.collection('aa_data').doc(`profile_${hash('旧游客')}`).set({ data: { nickname: '乙', avatarFile: 'cloud://avatar' } });
  assert.equal((await run({ action: 'joinMember', token, index: 1, revision: 1 }, '旧游客')).ok, true);
  assert.equal((await run({ action: 'viewInvitation', token }, '旧游客')).ok, true);
  const claim = (await run({ action: 'bindings', ledgerId })).data.claims[0];
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'revoke' });
  assert.equal((await run({ action: 'viewShare', token }, '旧游客')).code, 'CLAIM');
  assert.equal((await run({ action: 'viewMember', memberBook }, '旧游客')).code, 'CLAIM');
});

test('邀请成员按小组分区且保持原成员索引，个人模式只展示一份名单', () => {
  const p = page({}, async () => {});
  p.ledger = { ...ledger(), members: ['甲', '乙', '丙'], settlementMode: 'family', familyNames: ['猫队', '兔队', '猫队'] };
  p.setData({ bindings: [], memberIndex: 0 });
  p.refreshMemberBindings();
  assert.deepEqual(p.data.invitationGroups.map(group => group.name), ['猫队', '兔队']);
  assert.deepEqual(p.data.invitationGroups[0].members.map(member => member.index), [0, 2]);
  assert.ok(p.data.invitationGroups[0].color);
  p.ledger = ledger();
  p.refreshMemberBindings();
  assert.equal(p.data.invitationGroups.length, 1);
  assert.equal(p.data.invitationGroups[0].grouped, false);
  assert.equal(p.data.invitationGroups[0].members.length, 2);
  assert.equal(p.onBindVisitor, undefined);
  assert.equal(p.onRemoveVisitor, undefined);
});

async function collaborativeFixture(value = ledger()) {
  const db = database();
  const run = (event, user = '创建人') => createHandler(db)(event, context(user));
  const hash = user => require('node:crypto').createHash('sha256').update(user).digest('hex');
  const ledgerId = 'collaborative-book';
  const memberBook = `book_${hash('创建人')}_${ledgerId}`;
  await run({ action: 'save', ledgerId, ledger: value, revision: 0, requestId: 'initial-save' });
  const claims = Object.fromEntries(value.members.map((_, index) => [hash(`成员${index}`), { status: 'confirmed', index }]));
  await db.collection('aa_data').doc(memberBook).update({ data: { claims } });
  return { db, run, hash, ledgerId, memberBook };
}

test('绑定成员可新增并修改自己的支出，作者不受付款人或客户端伪造影响', async () => {
  const { db, run, hash, ledgerId, memberBook } = await collaborativeFixture();
  const expense = { ...ledger().expenses[0], id: 'member-expense', payer: 0, creator: hash('成员0') };
  const save = { action: 'saveMemberExpense', memberBook, expense, revision: 1, requestId: 'member-save-01' };
  assert.equal((await run(save, '游客')).code, 'AUTH');
  assert.equal((await run(save, '成员1')).data.revision, 2);
  assert.equal((await run(save, '成员1')).data.revision, 2);
  assert.equal((await run({ ...save, requestId: 'stale-request' }, '成员1')).code, 'CONFLICT');
  const state = (await db.collection('aa_data').doc(memberBook).get()).data;
  assert.equal(state.expenseCreators[expense.id], hash('成员1'));
  assert.equal(state.ledger.expenses[1].creator, undefined);
  assert.equal((await run({ action: 'list' })).data.books[0].expenses, 2);
  const view = (await run({ action: 'viewMember', memberBook }, '成员1')).data;
  assert.equal(view.canAddExpense, true);
  assert.deepEqual(view.editableExpenseIds, [expense.id]);
  assert.equal((await run({ action: 'memberExpenseEditor', memberBook, expenseId: '1' }, '成员1')).code, 'AUTH');
  const edit = { ...save, expenseId: expense.id, expense: { ...expense, cents: 20000 }, revision: 2, requestId: 'member-edit-01' };
  assert.equal((await run(edit, '成员0')).code, 'AUTH');
  assert.equal((await run(edit, '成员1')).data.revision, 3);
  const current = (await run({ action: 'load', ledgerId })).data;
  assert.equal((await run({ action: 'save', ledgerId, ledger: current.ledger, revision: 3, requestId: 'owner-update' })).ok, true);
  assert.equal((await db.collection('aa_data').doc(memberBook).get()).data.expenseCreators[expense.id], hash('成员1'));
  assert.equal((await run({ ...save, revision: 4, expense: { ...expense, id: 'invalid', cents: -1 }, requestId: 'invalid-request' }, '成员1')).code, 'INVALID');
  await db.collection('aa_data').doc(memberBook).update({ data: { claims: {} } });
  assert.equal((await run({ ...edit, revision: 4 }, '成员1')).code, 'AUTH');
  assert.equal((await run({ action: 'memberExpenseEditor', memberBook }, '成员1')).code, 'AUTH');
});

test('转账双方可更新状态，无关成员和同组非负责人不能修改', async () => {
  for (const grouped of [false, true]) {
    const value = { ...ledger(), members: ['甲', '乙', '丙'], ...(grouped ? { settlementMode: 'family', familyNames: ['猫队', '兔队', '猫队'], familyRepresentatives: [0, 1] } : {}) };
    const { run, ledgerId, memberBook } = await collaborativeFixture(value);
    const initial = (await run({ action: 'load', ledgerId })).data.transferStatus;
    const mark = { action: 'setMemberTransferStatus', memberBook, key: initial.key, version: initial.version, index: 0, paid: true };
    assert.equal((await run(mark, '游客')).code, 'AUTH');
    assert.equal((await run(mark, '成员2')).code, 'AUTH');
    const sender = (await run({ action: 'viewMember', memberBook }, '成员1')).data;
    assert.deepEqual(sender.transferStatus.editable, [true]);
    const paid = await run(mark, '成员1');
    assert.deepEqual(paid.data.paid, [true]);
    assert.equal((await run(mark, '成员0')).code, 'CONFLICT');
    assert.deepEqual((await run({ ...mark, version: paid.data.version, paid: false }, '成员0')).data.paid, [false]);
  }
});

test('受邀成员只读隐私副本，不能记账、编辑旧支出或修改转账状态', async () => {
  const value = { ...ledger(), members: ['长辈', '甲', '乙'], freeMembers: [0], expenses: [{ ...ledger().expenses[0], participants: [0, 1, 2] }] };
  const { db, run, hash, memberBook } = await collaborativeFixture(value);
  await db.collection('aa_data').doc(memberBook).update({ data: { expenseCreators: { '1': hash('成员0') } } });
  const view = (await run({ action: 'viewMember', memberBook }, '成员0')).data;
  assert.equal(JSON.stringify(view).includes('长辈'), false);
  assert.equal(view.canAddExpense, false);
  assert.deepEqual(view.editableExpenseIds, []);
  assert.equal(view.identity.readOnly, true);
  assert.equal(view.transferStatus.editable.some(Boolean), false);
  for (const action of ['memberExpenseEditor', 'saveMemberExpense']) {
    assert.equal((await run({ action, memberBook, expenseId: '1', revision: 1, requestId: 'elder-expense', expense: value.expenses[0] }, '成员0')).code, 'AUTH');
  }
  assert.equal((await run({ action: 'setMemberTransferStatus', memberBook, index: 0, paid: true, key: view.transferStatus.key, version: view.transferStatus.version }, '成员0')).code, 'AUTH');
  for (const action of ['renameSelf', 'renameGroup', 'updateMemberInfo']) assert.equal((await run({ action, memberBook, name: '新名称' }, '成员0')).code, 'AUTH');
  assert.equal((await db.collection('aa_data').doc(memberBook).get()).data.revision, 1);
});

test('成员支出表单读取真实成员索引，保存后局部更新参与账本', async () => {
  const calls = [];
  const p = page({}, async (action, data) => {
    calls.push({ action, data });
    if (action === 'memberExpenseEditor') return { revision: 7, members: ['甲', '乙', '同行3'], expenses: [], freeMembers: [], expenseCount: 0 };
    if (action === 'saveMemberExpense') return { revision: 8 };
  });
  p.memberBook = 'book-target';
  p.ledger = ledger();
  p.setData({ readOnly: true, canAddExpense: true });
  let reloaded;
  p.refreshLedger = async () => { reloaded = true; };
  await p.onAdd({ currentTarget: { dataset: {} } });
  assert.equal(p.data.editorMembers.length, 3);
  p.setData({ note: '门票', amount: '30', payer: 2 });
  await p.onSave();
  assert.equal(calls[1].action, 'saveMemberExpense');
  assert.equal(calls[1].data.expense.payer, 2);
  assert.equal(calls[1].data.revision, 7);
  assert.equal(reloaded, true);
  assert.equal(p.data.editing, false);
});

test('成员转账按钮使用云端映射索引，成功后立即更新状态', async () => {
  let modal;
  let sent;
  const p = page({ showModal(value) { modal = value; } }, async (action, data) => {
    sent = { action, data };
    return { key: 'plan', version: 3, indices: [2], editable: [true], paid: [true] };
  });
  p.memberBook = 'member-book';
  p.setData({ readOnly: true, transfers: [{ from: '甲', to: '乙', amount: '20.00', canEdit: true, paid: false }], transferStatus: { key: 'plan', version: 2, indices: [2] } });
  p.onTransferStatus({ currentTarget: { dataset: { index: 0 } } });
  await modal.success({ confirm: true });
  assert.equal(sent.action, 'setMemberTransferStatus');
  assert.equal(sent.data.index, 2);
  assert.equal(sent.data.memberBook, 'member-book');
  assert.equal(p.data.transfers[0].paid, true);
});

test('转账状态仅创建者可写，成员可读，旧方案和过期状态不能覆盖', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'transfer-status';
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'transfer-save-01' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  const initial = (await run({ action: 'load', ledgerId })).data.transferStatus;
  const mark = { action: 'setTransferStatus', ledgerId, key: initial.key, version: initial.version, index: 0, paid: true };
  assert.equal((await run(mark, '其他成员')).code, 'NOT_FOUND');
  assert.equal((await run({ ...mark, index: 99 })).code, 'INVALID');
  const marked = await run(mark);
  assert.deepEqual(marked.data.paid, [true]);
  assert.equal((await run(mark)).code, 'CONFLICT');
  assert.deepEqual((await run({ action: 'viewShare', token })).data.transferStatus.paid, [true]);
  await run({ action: 'save', ledgerId, ledger: { ...ledger(), title: '新标题' }, revision: 1, requestId: 'transfer-save-02' });
  assert.deepEqual((await run({ action: 'load', ledgerId })).data.transferStatus.paid, [true]);
  const unmarked = await run({ ...mark, version: marked.data.version, paid: false });
  assert.deepEqual(unmarked.data.paid, [false]);
  await run({ ...mark, version: unmarked.data.version });
  await run({ action: 'save', ledgerId, ledger: { ...ledger(), expenses: [{ ...ledger().expenses[0], cents: 12000 }] }, revision: 2, requestId: 'transfer-save-03' });
  const changed = (await run({ action: 'load', ledgerId })).data.transferStatus;
  assert.deepEqual(changed.paid, [false]);
  assert.equal((await run({ ...mark, version: changed.version })).code, 'CONFLICT');
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 3, requestId: 'transfer-save-04' });
  assert.deepEqual((await run({ action: 'load', ledgerId })).data.transferStatus.paid, [false]);
});

test('成员不能打开转账状态编辑，保存失败不显示已转账', async () => {
  let modal;
  let calls = 0;
  const p = page({ showModal(value) { modal = value; } }, async () => { calls++; throw new Error('网络失败'); });
  p.setData({ readOnly: true, transfers: [{ from: '甲', to: '乙', amount: '50.00', paid: false }], transferStatus: { key: 'key', version: 0 } });
  const event = { currentTarget: { dataset: { index: 0 } } };
  p.onTransferStatus(event);
  assert.equal(modal, undefined);
  p.setData({ readOnly: false });
  p.onTransferStatus(event);
  await modal.success({ confirm: false });
  assert.equal(calls, 0);
  await modal.success({ confirm: true });
  assert.equal(p.data.transfers[0].paid, false);
  assert.equal(p.data.transferError, '网络失败');
  assert.equal(p.data.transferSaving, false);
});

test('转账头像对应个人或分组负责人，缺少头像保留字符头像', () => {
  const p = page({}, async () => {});
  p.ledger = ledger();
  p.setData({ memberAvatars: { 0: 'payer-avatar', 1: 'debtor-avatar' } });
  p.render();
  assert.equal(p.data.transfers[0].fromAvatar, 'debtor-avatar');
  assert.equal(p.data.transfers[0].toAvatar, 'payer-avatar');
  p.ledger = { ...ledger(), members: ['甲', '乙', '丙'], settlementMode: 'family', familyNames: ['猫队', '狗队', '猫队'], familyRepresentatives: [2, 1] };
  p.setData({ memberAvatars: { 0: 'payer-avatar', 1: 'debtor-avatar', 2: 'representative-avatar' } });
  p.render();
  assert.equal(p.data.transfers[0].to, '丙');
  assert.equal(p.data.transfers[0].toAvatar, 'representative-avatar');
  p.setData({ memberAvatars: {} });
  p.render();
  assert.equal(p.data.transfers[0].toAvatar, '');
});

test('云端昵称最多十字，超长不能覆盖原资料', async () => {
  const handle = createHandler(database());
  assert.equal((await handle({ action: 'saveProfile', nickname: '字'.repeat(10) }, context('甲'))).ok, true);
  assert.equal((await handle({ action: 'saveProfile', nickname: '字'.repeat(11) }, context('甲'))).code, 'INVALID');
  assert.equal((await handle({ action: 'getProfile' }, context('甲'))).data.nickname.length, 10);
});

test('无头像拒绝绑定，设置头像后直接绑定，保留账本名并进入列表，拒绝占用、过期名单和失效邀请', async () => {
  const db = database();
  const handle = createHandler(db);
  const run = (event, user = '记账人') => handle(event, context(user));
  const ledgerId = 'direct-join';
  const source = { ...ledger(), members: ['甲', '乙', '丙'], freeMembers: [2] };
  await run({ action: 'save', ledgerId, ledger: source, creatorIndex: 0, requireIdentity: true, revision: 0, requestId: 'direct-save-01' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  const choices = (await run({ action: 'joinOptions', token }, '乙账号')).data;
  assert.equal(choices.members[0].bound, true);
  assert.equal(choices.members[1].bound, false);
  const join = { action: 'joinMember', token, index: 1, revision: choices.revision };
  assert.equal((await run({ ...join, index: 0 }, '乙账号')).code, 'CONFLICT');
  assert.equal((await run({ ...join, revision: 0 }, '乙账号')).code, 'CONFLICT');
  assert.equal((await run(join, '乙账号')).code, 'PROFILE');
  await db.collection('aa_data').doc('profile_' + require('node:crypto').createHash('sha256').update('乙账号').digest('hex')).set({ data: { avatarFile: 'cloud://avatar' } });
  const joined = await run(join, '乙账号');
  assert.equal(joined.ok, true);
  assert.equal((await run(join, '乙账号')).ok, true);
  assert.equal((await run(join, '另一账号')).code, 'CONFLICT');
  assert.equal((await run({ ...join, index: 2 }, '乙账号')).code, 'CLAIM');
  assert.equal((await run({ action: 'joinOptions', token }, '乙账号')).data.bound, true);
  assert.equal((await run({ action: 'list' }, '乙账号')).data.books.length, 1);
  const current = (await run({ action: 'load', ledgerId })).data;
  assert.deepEqual(current.ledger, source);
  assert.equal(current.revision, 1);
  assert.equal((await run({ action: 'bindings', ledgerId })).data.claims[0].status, 'confirmed');
  await db.collection('aa_data').doc('profile_' + require('node:crypto').createHash('sha256').update('长辈').digest('hex')).set({ data: { avatarFile: 'cloud://elder-avatar' } });
  const elder = await run({ ...join, index: 2 }, '长辈');
  const view = (await run({ action: 'viewMember', memberBook: elder.data.memberBook }, '长辈')).data;
  assert.equal(view.hideInvited, true);
  assert.equal(view.memberIndex, null);
  assert.ok(!view.ledger.members.includes('丙'));
  assert.equal((await run({ action: 'revoke', ledgerId, revision: 1 })).code, 'ACTION');
  assert.equal((await run({ action: 'joinOptions', token }, '新账号')).ok, true);
  assert.equal((await run({ action: 'viewMember', memberBook: joined.data.memberBook }, '乙账号')).ok, true);
});

test('私密邀请云端阻止绕过与跨账本凭证，更新保留链接，仅删除后旧凭证失效', async () => {
  let sequence = 0;
  const handle = createHandler(database(), undefined, { create: async () => ({ activityId: `activity-${++sequence}` }), verify: async proof => proof.activity });
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'private-book';
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'private-save-01' });
  const first = (await run({ action: 'privateShare', ledgerId, revision: 1 })).data;
  const token = first.shareToken;
  for (const action of ['viewShare', 'claimOptions', 'requestClaim', 'enterInvitation']) {
    assert.equal((await run({ action, token, index: 1 }, '访客')).code, 'PRIVATE');
  }
  assert.equal((await run({ action: 'authorizeInvitation', token }, '访客')).data.authorized, false);
  assert.equal((await run({ action: 'authorizeInvitation', token, proof: { activity: '别的账本' } }, '访客')).code, 'PRIVATE');
  assert.equal((await run({ action: 'authorizeInvitation', token, proof: { activity: first.activityId } }, '访客')).ok, true);
  assert.equal((await run({ action: 'claimOptions', token }, '访客')).ok, true);
  assert.equal((await run({ action: 'claimOptions', token }, '转发接收者')).code, 'PRIVATE');
  await run({ action: 'save', ledgerId, ledger: { ...ledger(), freeMembers: [1] }, revision: 1, requestId: 'private-save-02' });
  const second = (await run({ action: 'privateShare', ledgerId, revision: 2 })).data;
  assert.equal(second.shareToken, token);
  assert.notEqual(second.activityId, first.activityId);
  assert.equal((await run({ action: 'authorizeInvitation', token, proof: { activity: first.activityId } }, '旧卡片接收者')).ok, true);
  assert.equal((await run({ action: 'viewShare', token }, '访客')).code, 'CLAIM');
  assert.equal((await run({ action: 'revoke', ledgerId, revision: 2 })).code, 'ACTION');
  assert.equal((await run({ action: 'viewShare', token }, '访客')).code, 'CLAIM');
  const third = (await run({ action: 'privateShare', ledgerId, revision: 2 })).data;
  assert.equal(third.shareToken, token);
  assert.equal((await run({ action: 'authorizeInvitation', token: third.shareToken, proof: { activity: first.activityId } }, '访客')).ok, true);
  await run({ action: 'delete', ledgerId, revision: 2, requestId: 'private-delete-01' });
  assert.equal((await run({ action: 'authorizeInvitation', token: third.shareToken }, '访客')).code, 'SHARE');
});

test('已确认成员只能改自己的名字，更新版本和目录，原分享保留且旧保存不能覆盖', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'rename-book';
  const save = { action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'rename-save-001' };
  await run(save);
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  const rename = (name, user = '成员') => run({ action: 'renameSelf', token, name, index: 0, OPENID: '创建人' }, user);
  assert.equal((await rename('新名字')).code, 'CLAIM');
  await run({ action: 'requestClaim', token, index: 1 }, '成员');
  assert.equal((await rename('新名字')).code, 'CLAIM');
  const claim = (await run({ action: 'bindings', ledgerId })).data.claims[0];
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'confirm' });
  for (const name of ['', '甲', '字'.repeat(13)]) assert.equal((await rename(name)).code, 'INVALID');
  assert.equal((await rename(' 小林 ')).ok, true);
  assert.equal((await rename('小林')).ok, true);
  const current = (await run({ action: 'load', ledgerId })).data;
  assert.deepEqual(current.ledger.members, ['甲', '小林']);
  assert.deepEqual(current.ledger.expenses, ledger().expenses);
  assert.equal(current.revision, 2);
  assert.equal((await run({ action: 'list' })).data.books[0].revision, 2);
  assert.equal((await run(save)).code, 'CONFLICT');
  assert.deepEqual((await run({ action: 'viewShare', token }, '成员')).data.ledger.members, ['甲', '乙']);
  const newToken = (await run({ action: 'share', ledgerId, revision: 2 })).data.shareToken;
  assert.equal(newToken, token);
  assert.deepEqual((await run({ action: 'viewShare', token: newToken }, '成员')).data.ledger.members, ['甲', '乙']);
  assert.equal((await rename('其他名字')).ok, true);
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'revoke' });
  assert.equal((await run({ action: 'renameSelf', token: newToken, name: '其他名字' }, '成员')).code, 'CLAIM');
});
test('云端按可信身份隔离账本，保存幂等，版本冲突不覆盖', async () => {
  const handle = createHandler(database());
  assert.equal((await handle({ action: 'load', OPENID: '甲' }, {})).code, 'AUTH');
  const save = { action: 'save', ledger: ledger(), revision: 0, requestId: 'request-0001' };
  const result = await handle(save, context('甲'));
  assert.equal(result.data.revision, 1);
  assert.equal((await handle(save, context('甲'))).data.revision, 1);
  assert.equal((await handle({ ...save, requestId: 'request-0002' }, context('甲'))).code, 'CONFLICT');
  assert.equal((await handle({ action: 'load', ownerId: '甲' }, context('乙'))).data.ledger, null);
  assert.equal((await handle({ ...save, ledger: { ...ledger(), expenses: [{ ...ledger().expenses[0], cents: -1 }] }, revision: 1 }, context('甲'))).code, 'INVALID');
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger.expenses[0].cents, 10000);
});

test('分享快照保持固定，普通更新和再次邀请沿用链接，删除后旧链接失效', async () => {
  const handle = createHandler(database());
  await handle({ action: 'save', ledger: ledger(), revision: 0, requestId: 'save-0001' }, context('甲'));
  const token = (await handle({ action: 'share', revision: 1 }, context('甲'))).data.shareToken;
  assert.match(token, /^[a-f0-9]{48}$/);
  assert.equal((await handle({ action: 'share', revision: 1 }, context('甲'))).data.shareToken, token);
  const snapshot = await handle({ action: 'viewShare', token }, context('甲'));
  assert.equal(snapshot.data.ledger.title, '出游');
  assert.equal(snapshot.data.ownerId, undefined);
  await handle({ action: 'save', ledger: { ...ledger(), title: '改名' }, revision: 1, requestId: 'save-0002' }, context('甲'));
  assert.equal((await handle({ action: 'viewShare', token }, context('甲'))).data.ledger.title, '出游');
  // 他人传入分享 token 也只能保存到自己的账本。
  await handle({ action: 'save', token, ledger: ledger(), revision: 0, requestId: 'save-0003' }, context('乙'));
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger.title, '改名');
  const newToken = (await handle({ action: 'share', revision: 2 }, context('甲'))).data.shareToken;
  assert.equal(newToken, token);
  assert.equal((await handle({ action: 'viewShare', token }, context('甲'))).ok, true);
  assert.equal((await handle({ action: 'revoke', revision: 2 }, context('甲'))).code, 'ACTION');
  assert.equal((await handle({ action: 'viewShare', token: newToken }, context('甲'))).ok, true);
  const thirdToken = (await handle({ action: 'share', revision: 2 }, context('甲'))).data.shareToken;
  assert.equal(thirdToken, token);
  await handle({ action: 'save', ledger: null, revision: 2, requestId: 'reset-0001' }, context('甲'));
  assert.equal((await handle({ action: 'viewShare', token: thirdToken }, context('乙'))).code, 'SHARE');
  assert.equal((await handle({ action: 'load' }, context('甲'))).data.revision, 3);
});

function page(api, cloudRequest) {
  const filename = path.resolve(__dirname, '../miniprogram/pages/tools/aa-ledger/index.js');
  let result;
  new Script(fs.readFileSync(filename, 'utf8')).runInNewContext({ Page(value) { result = value; }, wx: api, require: createRequire(filename) });
  result.data = structuredClone(result.data);
  result.setData = (value) => Object.assign(result.data, value);
  result.prepareInvitationCover = async () => '/mock/invitation-cover.png';
  result.cloudRequest = cloudRequest;
  return result;
}

test('个人与组花费按真实分摊计算，未参与为零，未关联或受邀不展示个人金额', () => {
  const p = page({}, async () => {});
  p.ledger = { ...createLedger('旅行', ['甲', '乙', '丙']), settlementMode: 'family', familyNames: ['青松', '青松', '晴川'], familyRepresentatives: [0, 2], expenses: [
    { id: 'expense-1', note: '晚饭', cents: 10001, payer: 0, participants: [0, 1, 2], paidAt: 1 },
    { id: 'expense-2', note: '车费', cents: 3000, payer: 2, participants: [2], paidAt: 2 },
  ] };
  p.setData({ readOnly: true, identity: { status: 'confirmed' }, hideInvited: false, memberIndex: 1 });
  p.render();
  assert.equal(p.data.personalStats.cost, '33.34');
  assert.equal(p.data.personalStats.groupCost, '66.68');
  assert.equal(p.data.averageCost, '43.34');
  assert.equal(p.data.expenses[0].id, 'expense-2');
  assert.equal(p.data.expenses[0].myShare, '0.00');
  assert.equal(p.data.expenses[1].myShare, '33.34');
  p.onTransfersOpen();
  assert.equal(p.data.transferPanel, true);
  p.onTransfersClose();
  assert.equal(p.data.transferPanel, false);
  p.setData({ hideInvited: true });
  p.render();
  assert.equal(p.data.personalStats, null);
  assert.equal(p.data.expenses[0].myShare, null);
  p.setData({ hideInvited: false, memberIndex: null });
  p.render();
  assert.equal(p.data.personalStats, null);
});

test('创建者必须选择本人，关联原子保存且重试保持身份，其他账号不能认领创建者', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const payload = { action: 'save', ledgerId: 'creator-test', ledger: ledger(), revision: 0, requestId: 'creator-save-001', requireIdentity: true };
  assert.equal((await run(payload)).code, 'INVALID');
  assert.equal((await run({ ...payload, creatorIndex: 99 })).code, 'INVALID');
  assert.equal((await run({ ...payload, creatorIndex: 1 })).data.memberIndex, 1);
  assert.equal((await run({ ...payload, creatorIndex: 1 })).data.memberIndex, 1);
  assert.equal((await run({ action: 'load', ledgerId: payload.ledgerId })).data.memberIndex, 1);
  const token = (await run({ action: 'share', ledgerId: payload.ledgerId, revision: 1 })).data.shareToken;
  assert.equal((await run({ action: 'requestClaim', token, index: 1 }, '别人')).code, 'CLAIM');
  const p = page({}, async () => assert.fail('未选自己不能提交'));
  p.setData({ familyDraft: [{ name: '甲' }, { name: '乙' }] });
  await p.onCreate();
  assert.match(p.data.error, /请选择/);
  p.onCreatorSelect({ detail: { value: '1' } });
  p.onRemoveDraftMember({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(p.data.creatorIndex, 0);
  p.onRemoveDraftMember({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(p.data.creatorIndex, -1);
});

test('个人资料按可信账号保存，头像仅接受图片且不会修改其他人的资料', async () => {
  const db = database();
  const uploads = [];
  const cloud = {
    async uploadFile(value) { uploads.push(value); return { fileID: 'cloud://test/' + value.cloudPath }; },
    async getTempFileURL({ fileList }) { return { fileList: fileList.map((id) => ({ fileID: id, tempFileURL: 'https://avatar.test/' + encodeURIComponent(id) })) }; },
  };
  const handle = createHandler(db, cloud);
  const run = (event, user = '甲') => handle(event, context(user));
  const avatarData = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]).toString('base64');
  assert.equal((await run({ action: 'saveProfile', nickname: '  ' })).code, 'INVALID');
  assert.equal((await run({ action: 'saveProfile', nickname: '甲', avatarData: Buffer.from('script').toString('base64') })).code, 'INVALID');
  assert.equal(uploads.length, 0);
  const saved = await run({ action: 'saveProfile', nickname: '小甲', avatarData, OPENID: '乙' });
  assert.equal(saved.data.nickname, '小甲');
  assert.ok(saved.data.avatar.startsWith('https://avatar.test/'));
  assert.equal((await run({ action: 'getProfile' }, '乙')).data.nickname, '');
  await run({ action: 'saveProfile', nickname: '新昵称' });
  assert.equal((await run({ action: 'getProfile' })).data.avatar, saved.data.avatar);
  assert.equal(uploads.length, 1);
  await run({ action: 'save', ledgerId: 'profile-book', ledger: ledger(), revision: 0, requestId: 'profile-save-01', requireIdentity: true, creatorIndex: 0 });
  assert.equal((await run({ action: 'load', ledgerId: 'profile-book' })).data.avatars[0], saved.data.avatar);
  const token = (await run({ action: 'share', ledgerId: 'profile-book', revision: 1 })).data.shareToken;
  assert.equal((await run({ action: 'viewShare', token }, '访客')).code, 'CLAIM');
});

test('未绑定及旧待确认成员直接选择自己，已绑定只编辑自己的信息', async () => {
  const p = page({}, async () => ({ members: [{ index: 1, name: '小林' }], revision: 1 }));
  p.options = { share: 'a'.repeat(48) };
  p.setData({ readOnly: true, identity: { status: 'pending' } });
  await p.onIdentityOpen();
  assert.equal(p.data.claimPanel, true);
  assert.equal(p.data.identityPanel, false);
  p.setData({ claimPanel: false, identity: { status: 'confirmed', name: '小林' } });
  p.onIdentityOpen();
  assert.equal(p.data.identityPanel, true);
  assert.equal(p.data.identityName, '小林');
});


test('改名弹窗仅确认成员可用，取消和无效输入不保存，失败不提示成功', async () => {
  const modals = [];
  const toasts = [];
  const calls = [];
  let failure = false;
  const p = page({ showModal: (value) => modals.push(value), showToast: (value) => toasts.push(value) }, async (action, payload) => {
    calls.push({ action, ...payload });
    if (failure) throw new Error('这个名字已有人使用');
    return { name: payload.name };
  });
  p.options = { share: 'a'.repeat(48) };
  p.setData({ readOnly: true, identity: { status: 'pending' } });
  p.onRenameSelf();
  assert.equal(modals.length, 0);
  p.setData({ identity: { status: 'confirmed' } });
  p.onRenameSelf();
  const dialog = modals[0];
  assert.equal(dialog.editable, true);
  await dialog.success({ confirm: false });
  await dialog.success({ confirm: true, content: '  ' });
  assert.equal(calls.length, 0);
  assert.equal(toasts.length, 1);
  await dialog.success({ confirm: true, content: ' 小林 ' });
  assert.deepEqual(calls, [{ action: 'renameSelf', token: p.options.share, name: '小林' }]);
  assert.equal(modals[1].title, '名称已修改');
  assert.equal(p.data.busy, false);
  failure = true;
  await dialog.success({ confirm: true, content: '小明' });
  assert.equal(p.data.error, '这个名字已有人使用');
  assert.equal(modals.length, 2);
  assert.equal(p.data.busy, false);
});

test('打开账本仅清理旧本地键，不迁移也不影响云端记录', async () => {
  for (const options of [{}, { new: '1' }, { id: 'legacy' }, { share: 'a'.repeat(48) }]) {
    const removed = [];
    const calls = [];
    const p = page({ removeStorageSync: key => removed.push(key), getStorageSync() { assert.fail('不得读取旧数据'); } }, async action => {
      calls.push(action);
      return { books: [], ledger: ledger(), revision: 1, createdAt: Date.now() };
    });
    await p.onLoad(options);
    assert.deepEqual(removed, ['few-tools:aa-ledger:v1']);
    assert.ok(calls.every(action => ['list', 'load', 'joinOptions', 'viewShare', 'bindings', 'privateShare'].includes(action)));
    assert.equal(p.onMigrate, undefined);
    assert.equal(p.onImportBackup, undefined);
    assert.equal(p.data.blocked, false);
  }
});

test('分享页不读取本地也不写云端，无效链接不回退到自己的账本', async () => {
  const token = 'a'.repeat(48);
  const p = page({ getStorageSync() { assert.fail('不得读取本地'); } }, async (action) => {
    if (action === 'joinOptions') return { bound: true };
    assert.equal(action, 'viewShare');
    return { ledger: ledger(), createdAt: Date.now() };
  });
  p.setData({ settlementPage: true });
  await p.onLoad({ share: token });
  assert.equal(p.data.readOnly, true);
  assert.equal(p.data.ready, true);
  assert.equal(p.data.tab, 'settlement');
  assert.equal(await p.commit(ledger()), false);
  p.onConfigure(); p.onAdd({}); p.onReset(); p.onDelete({});
  assert.equal(p.data.editing, false);
  assert.equal(p.data.configuring, false);
  const invalid = page({}, async () => { throw new Error('分享已撤销'); });
  await invalid.onLoad({ share: 'bad' });
  assert.equal(invalid.data.blocked, true);
  assert.equal(invalid.data.ready, false);
});

test('本地清理失败仍可读取云端，下次打开再次清理', async () => {
  let attempts = 0;
  const p = page({ removeStorageSync() { attempts += 1; throw new Error('清理失败'); } }, async () => ({ ledger: ledger(), revision: 1 }));
  await p.onLoad({ id: 'legacy' });
  await p.onLoad({ id: 'legacy' });
  assert.equal(attempts, 2);
  assert.equal(p.data.blocked, false);
  assert.equal(p.data.ready, true);
});

test('保存重试沿用请求号，冲突保留输入并阻止覆盖', async () => {
  const ids = [];
  const p = page({}, async (action, value) => { ids.push(value.requestId); throw Object.assign(new Error('请刷新'), { code: ids.length === 1 ? 'NETWORK' : 'CONFLICT' }); });
  p.revision = 1;
  p.setData({ cloudReady: true, note: '保留输入' });
  assert.equal(await p.commit(ledger()), false);
  assert.equal(await p.commit(ledger()), false);
  assert.equal(ids[0], ids[1]);
  assert.equal(p.data.conflict, true);
  assert.equal(p.data.note, '保留输入');
  assert.equal(await p.commit(ledger()), false);
  assert.equal(ids.length, 2);
});

test('云端调用失败不伪装成功，前后端校验逻辑保持一致', async () => {
  await assert.rejects(request({}, 'load'), /更新微信/);
  await assert.rejects(request({ cloud: { init() {}, async callFunction() { throw new Error('网络'); } } }, 'save'), /连接失败/);
  await assert.rejects(request({ cloud: { init() {}, async callFunction() { return { result: { ok: false, code: 'CONFLICT', message: '冲突' } }; } } }, 'save'), { code: 'CONFLICT' });
  assert.equal(fs.readFileSync(path.join(__dirname, '../cloudfunctions/aaLedger/ledger.js'), 'utf8'), fs.readFileSync(path.join(__dirname, '../miniprogram/utils/aa-ledger.js'), 'utf8'));
});


test('多账本独立保存、列表兼容旧账本和旧分享，同名账本不覆盖', async () => {
  const handle = createHandler(database());
  const run = async (event, user = '甲') => handle(event, context(user));
  await run({ action: 'save', ledger: ledger(), revision: 0, requestId: 'legacy-0001' });
  const oldToken = (await run({ action: 'share', revision: 1 })).data.shareToken;
  for (const ledgerId of ['trip-0001', 'trip-0002']) {
    const saved = await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'create-0001' });
    assert.equal(saved.data.revision, 1);
  }
  const books = (await run({ action: 'list' })).data.books;
  assert.equal(books.length, 3);
  assert.deepEqual(new Set(books.map((item) => item.id)), new Set(['legacy', 'trip-0001', 'trip-0002']));
  assert.equal(books[0].total, 10000);
  assert.equal(books[0].ledger, undefined);
  assert.equal((await run({ action: 'viewShare', token: oldToken })).data.ledger.title, '出游');
  assert.equal((await run({ action: 'list', ownerId: '甲' }, '乙')).data.books.length, 0);
  assert.equal((await run({ action: 'load', ledgerId: 'trip-0001' }, '乙')).code, 'NOT_FOUND');
  const first = (await run({ action: 'share', ledgerId: 'trip-0001', revision: 1 })).data.shareToken;
  const second = (await run({ action: 'share', ledgerId: 'trip-0002', revision: 1 })).data.shareToken;
  assert.equal((await run({ action: 'revoke', ledgerId: 'trip-0001', revision: 1 })).code, 'ACTION');
  assert.equal((await run({ action: 'viewShare', token: first })).ok, true);
  assert.equal((await run({ action: 'viewShare', token: second })).ok, true);
  const update = { action: 'save', ledgerId: 'trip-0002', revision: 1, requestId: 'update-0001', ledger: { ...ledger(), title: '第二次旅行' } };
  assert.equal((await run(update)).data.revision, 2);
  assert.equal((await run(update)).data.revision, 2);
  assert.equal((await run({ ...update, requestId: 'update-0002' })).code, 'CONFLICT');
  assert.equal((await run({ action: 'load', ledgerId: 'trip-0001' })).data.ledger.title, '出游');
  assert.equal((await run({ action: 'list' })).data.books.find((item) => item.id === 'trip-0002').title, '第二次旅行');
  assert.equal((await run({ action: 'load', ledgerId: '../trip-0001' })).code, 'INVALID');
});

test('新建账本失败重试复用编号，保存后刷新仍打开本账本，列表只读摘要', async () => {
  const handle = createHandler(database());
  let offline = false;
  const call = async (action, payload) => {
    if (offline) throw new Error('网络断开');
    const result = await handle({ action, ...payload }, context('甲'));
    if (!result.ok) throw Object.assign(new Error(result.message), { code: result.code });
    return result.data;
  };
  const p = page({}, call);
  await p.onLoad({ new: '1' });
  p.onCreatorSelect({ detail: { value: '0' } });
  const id = p.ledgerId;
  offline = true;
  assert.equal(await p.commit(ledger()), false);
  offline = false;
  assert.equal(await p.commit(ledger()), true);
  assert.equal(p.ledgerId, id);
  await p.onRetry();
  assert.equal(p.data.title, '出游');
  const q = page({}, call);
  await q.onLoad({ new: '1' });
  q.onCreatorSelect({ detail: { value: '0' } });
  assert.notEqual(q.ledgerId, id);
  await q.commit({ ...ledger(), title: '下次旅行' });
  const list = page({ getStorageSync() { assert.fail('列表不读旧备份'); } }, call);
  await list.onLoad();
  assert.equal(list.data.listMode, true);
  assert.equal(list.data.books.length, 2);
  assert.equal(list.data.books.find((item) => item.id === id).amount, '100.00');
  assert.equal((await call('load', { ledgerId: id })).ledger.title, '出游');
  offline = true;
  await list.loadBooks();
  assert.equal(list.data.blocked, true);
  assert.equal(list.data.books.length, 2);
});


test('删除单本账本撤销分享且可重试，不影响其他账本，过期修改不能恢复已删账本', async () => {
  const handle = createHandler(database());
  const run = (event, user = '甲') => handle(event, context(user));
  for (const ledgerId of ['legacy', 'trip-0001']) await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'create-0001' });
  const token = (await run({ action: 'share', ledgerId: 'trip-0001', revision: 1 })).data.shareToken;
  const remove = { action: 'delete', ledgerId: 'trip-0001', revision: 1, requestId: 'delete-0001' };
  assert.equal((await run(remove, '乙')).code, 'NOT_FOUND');
  assert.equal((await run({ ...remove, revision: 0 })).code, 'CONFLICT');
  assert.equal((await run({ action: 'list' })).data.books.length, 2);
  assert.equal((await run(remove)).ok, true);
  assert.equal((await run(remove)).ok, true);
  assert.equal((await run({ action: 'load', ledgerId: 'trip-0001' })).code, 'NOT_FOUND');
  assert.equal((await run({ action: 'viewShare', token }, '乙')).code, 'SHARE');
  assert.equal((await run({ action: 'list' })).data.books.length, 1);
  assert.equal((await run({ action: 'save', ledgerId: 'trip-0001', ledger: ledger(), revision: 2, requestId: 'revive-0001' })).code, 'NOT_FOUND');
  assert.equal((await run({ action: 'delete', ledgerId: 'legacy', revision: 1, requestId: 'delete-0002' })).ok, true);
  assert.equal((await run({ action: 'list' })).data.books.length, 0);
});

test('删除确认取消不发请求，失败保留列表，重试沿用请求号', async () => {
  let modal;
  let fail = true;
  const calls = [];
  const p = page({ showModal(value) { modal = value; } }, async (action, payload) => {
    calls.push({ action, ...payload });
    if (fail) throw new Error('连接失败');
    return {};
  });
  p.setData({ listMode: true, books: [{ id: 'trip-0001', title: '旅行', revision: 1 }, { id: 'trip-0002', title: '聚餐', revision: 1 }] });
  const event = { currentTarget: { dataset: { id: 'trip-0001' } } };
  p.onDeleteBook(event);
  await modal.success({ confirm: false });
  assert.equal(calls.length, 0);
  assert.equal(p.data.busy, false);
  p.onDeleteBook(event);
  await modal.success({ confirm: true });
  assert.equal(p.data.books.length, 2);
  fail = false;
  p.onDeleteBook(event);
  await modal.success({ confirm: true });
  assert.equal(calls[0].requestId, calls[1].requestId);
  assert.equal(p.data.books.length, 1);
  assert.equal(p.data.books[0].id, 'trip-0002');
  assert.equal(p.data.busy, false);
});


test('家庭负责人保存到云端和分享，拒绝重复家庭或越界负责人', async () => {
  const handle = createHandler(database());
  const value = { ...ledger(), settlementMode: 'family', familyNames: ['家庭1', '家庭2'], familyRepresentatives: [0, 1] };
  const event = { action: 'save', ledgerId: 'family-0001', revision: 0, requestId: 'family-0001', ledger: value };
  assert.deepEqual((await handle(event, context('甲'))).data.ledger.familyRepresentatives, [0, 1]);
  const token = (await handle({ action: 'share', ledgerId: 'family-0001', revision: 1 }, context('甲'))).data.shareToken;
  assert.deepEqual((await handle({ action: 'viewShare', token }, context('甲'))).data.ledger.familyRepresentatives, [0, 1]);
  for (const indices of [[0, 0], [0, 2], [1]]) {
    assert.equal((await handle({ ...event, revision: 1, requestId: 'invalid-0001', ledger: { ...value, familyRepresentatives: indices } }, context('甲'))).code, 'INVALID');
  }
});


test('分享在服务端隐藏受邀姓名和参与明细，垫付、负责人及尾差仍正确', async () => {
  const { shareLedger } = require('../cloudfunctions/aaLedger/share-ledger');
  const { summarize } = require('../miniprogram/utils/aa-ledger');
  for (const payer of [0, 2]) {
    const source = { version: 1, title: '旅行', members: ['小明', '小林', '爷爷'], freeMembers: [2], settlementMode: 'family', familyNames: ['青松组', '晴川组', '青松组'], familyRepresentatives: [0, 1], expenses: [{ id: '1', note: '晚餐', cents: 101, payer, participants: [0, 1, 2] }] };
    const view = shareLedger(source);
    assert.ok(!JSON.stringify(view).includes('爷爷'));
    assert.equal(view.expenses[0].participants.length, 2);
    assert.deepEqual(summarize(view).accounts.map((row) => [row.name, row.paid, row.share, row.balance]), summarize(source).accounts.map((row) => [row.name, row.paid, row.share, row.balance]));
    assert.equal(source.members[2], '爷爷');
    const handle = createHandler(database());
    await handle({ action: 'save', ledger: source, revision: 0, requestId: 'privacy-0001' }, context('甲'));
    const token = (await handle({ action: 'share', revision: 1 }, context('甲'))).data.shareToken;
    const snapshot = await handle({ action: 'viewShare', token }, context('乙'));
    assert.ok(!JSON.stringify(snapshot).includes('爷爷'));
    assert.equal((await handle({ action: 'load' }, context('甲'))).data.ledger.members[2], '爷爷');
  }
  const source = { version: 1, title: '聚餐', members: ['小明', '爷爷'], freeMembers: [1], expenses: [{ id: '1', note: '餐费', cents: 100, payer: 0, participants: [0, 1] }] };
  assert.equal(summarize(shareLedger(source)).total, 100);
  const representative = { ...source, settlementMode: 'family', familyNames: ['青松组', '青松组'], familyRepresentatives: [1] };
  assert.ok(!JSON.stringify(shareLedger(representative)).includes('爷爷'));
});


test('认领使用可信账号且须创建人确认，受邀身份隐藏，其他成员完整，撤销恢复隐藏', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const source = { ...ledger(), members: ['小明', '小林', '爷爷'], freeMembers: [2], expenses: [{ ...ledger().expenses[0], participants: [0, 1, 2] }] };
  await run({ action: 'save', ledgerId: 'claim-book', ledger: source, revision: 0, requestId: 'claim-save-001' });
  const token = (await run({ action: 'share', ledgerId: 'claim-book', revision: 1 })).data.shareToken;
  const view = (user) => run({ action: 'viewShare', token }, user);
  assert.equal((await view('创建人')).data.identity.status, 'owner');
  assert.equal((await view('创建人')).data.hideInvited, false);
  assert.equal((await view('访客')).code, 'CLAIM');
  assert.equal((await run({ action: 'claimOptions', token }, '长辈账号')).data.members[2].name, '爷爷');
  const pending = await run({ action: 'requestClaim', token, index: 2, OPENID: '创建人' }, '长辈账号');
  assert.match(pending.data.code, /^\d{4}$/);
  assert.equal((await run({ action: 'requestClaim', token, index: 2 }, '长辈账号')).data.code, pending.data.code);
  assert.equal((await view('长辈账号')).code, 'CLAIM');
  let claims = (await run({ action: 'bindings', ledgerId: 'claim-book' })).data.claims;
  const invitedId = claims[0].id;
  assert.equal((await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: invitedId, decision: 'confirm' }, '访客')).code, 'NOT_FOUND');
  assert.equal((await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: invitedId, decision: 'confirm' })).ok, true);
  assert.equal((await view('长辈账号')).data.identity.status, 'confirmed');
  assert.equal((await view('长辈账号')).data.hideInvited, true);
  assert.ok(!JSON.stringify((await view('长辈账号')).data.ledger).includes('爷爷'));
  await run({ action: 'requestClaim', token, index: 0 }, '普通成员');
  claims = (await run({ action: 'bindings', ledgerId: 'claim-book' })).data.claims;
  const normalId = claims.find((item) => item.name === '小明').id;
  await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: normalId, decision: 'confirm' });
  assert.equal((await view('普通成员')).data.hideInvited, false);
  assert.ok(JSON.stringify((await view('普通成员')).data.ledger).includes('爷爷'));
  await run({ action: 'requestClaim', token, index: 0 }, '冒领账号');
  claims = (await run({ action: 'bindings', ledgerId: 'claim-book' })).data.claims;
  const duplicate = claims.find((item) => item.status === 'pending').id;
  assert.equal((await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: duplicate, decision: 'confirm' })).code, 'CLAIM');
  await run({ action: 'reviewClaim', ledgerId: 'claim-book', claimId: normalId, decision: 'revoke' });
  assert.equal((await view('普通成员')).code, 'CLAIM');
  await run({ action: 'delete', ledgerId: 'claim-book', revision: 1, requestId: 'delete-claim-book' });
  assert.equal((await run({ action: 'requestClaim', token, index: 1 }, '访客')).code, 'SHARE');
});


test('选择自己直接加入，切换成员入口并隐藏受邀成员金额', async () => {
  const { shareLedger } = require('../cloudfunctions/aaLedger/share-ledger');
  const source = { ...ledger(), members: ['甲', '乙', '爷爷'], freeMembers: [2] };
  const calls = [];
  const p = page({ showToast() {} }, async (action, payload) => {
    calls.push({ action, ...payload });
    if (action === 'joinOptions') return { profile: { avatar: 'https://avatar.test/me', nickname: '我' }, members: source.members.map((name, index) => ({ name, index })), revision: 1 };
    if (action === 'joinMember') return { memberBook: 'joined-book' };
    if (action === 'viewMember') return { ledger: shareLedger(source), hideInvited: true, identity: { status: 'confirmed' }, createdAt: Date.now() };
    assert.fail('不应请求头像昵称或审批');
  });
  await p.onLoad({ share: 'token', invite: '1' });
  p.onClaimSelect({ detail: { value: '2' } });
  await p.onClaimSubmit();
  assert.equal(p.data.claimPanel, false);
  assert.equal(p.data.identityPanel, false);
  assert.equal(p.data.identity.status, 'confirmed');
  assert.equal(p.data.readOnly, true);
  assert.equal(p.options.member, 'joined-book');
  assert.ok(!JSON.stringify(p.data.rows).includes('爷爷'));
  assert.deepEqual(calls.map(item => item.action), ['joinOptions', 'joinMember', 'viewMember']);
});


test('已绑定账本进入成员列表，读取实时内容并保护受邀身份，解除或删除后失效', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'joined-book';
  const source = { ...ledger(), members: ['甲', '乙', '爷爷'], freeMembers: [2] };
  await run({ action: 'save', ledgerId, ledger: source, revision: 0, requestId: 'joined-save-01' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  await run({ action: 'requestClaim', token, index: 2 }, '长辈');
  assert.equal((await run({ action: 'list' }, '长辈')).data.books.length, 0);
  const claim = (await run({ action: 'bindings', ledgerId })).data.claims[0];
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'confirm' });
  const books = (await run({ action: 'list' }, '长辈')).data.books;
  assert.equal(books.length, 1);
  assert.equal(books[0].joined, true);
  assert.equal(books[0].members, 2);
  const memberBook = books[0].id;
  assert.equal((await run({ action: 'viewMember', memberBook }, '外人')).code, 'CLAIM');
  assert.equal((await run({ action: 'delete', ledgerId: memberBook, revision: 1, requestId: 'delete-joined-01' }, '长辈')).ok, false);
  assert.equal((await run({ action: 'revoke', ledgerId, revision: 1 })).code, 'ACTION');
  await run({ action: 'save', ledgerId, revision: 1, requestId: 'joined-save-02', ledger: { ...source, title: '最新旅行' } });
  const view = (await run({ action: 'viewMember', memberBook }, '长辈')).data;
  assert.equal(view.ledger.title, '最新旅行');
  assert.equal(view.hideInvited, true);
  assert.equal(view.memberIndex, null);
  assert.ok(!JSON.stringify(view.ledger).includes('爷爷'));
  assert.equal(view.identity.name, '');
  assert.equal((await run({ action: 'renameSelf', memberBook, name: '老李' }, '长辈')).code, 'AUTH');
  assert.equal((await run({ action: 'load', ledgerId })).data.ledger.members[2], '爷爷');
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'revoke' });
  assert.equal((await run({ action: 'list' }, '长辈')).data.books.length, 0);
  assert.equal((await run({ action: 'viewMember', memberBook }, '长辈')).code, 'CLAIM');
  const nextToken = (await run({ action: 'share', ledgerId, revision: 2 })).data.shareToken;
  await run({ action: 'requestClaim', token: nextToken, index: 2 }, '长辈');
  const nextClaim = (await run({ action: 'bindings', ledgerId })).data.claims[0];
  await run({ action: 'reviewClaim', ledgerId, claimId: nextClaim.id, decision: 'confirm' });
  await run({ action: 'delete', ledgerId, revision: 2, requestId: 'joined-delete-01' });
  assert.equal((await run({ action: 'list' }, '长辈')).data.books.length, 0);
  assert.equal((await run({ action: 'viewMember', memberBook }, '长辈')).ok, false);
});

test('参与账本打开只读页，不能从列表删除，刷新使用成员身份访问', async () => {
  let url;
  const calls = [];
  const p = page({ navigateTo(value) { url = value.url; }, showModal() { assert.fail('成员不能删除账本'); } }, async (action, payload) => {
    calls.push({ action, ...payload });
    return { ledger: ledger(), hideInvited: false, identity: { status: 'confirmed' }, createdAt: Date.now() };
  });
  p.setData({ books: [{ id: 'example-book', joined: true }] });
  const event = { currentTarget: { dataset: { id: 'example-book' } } };
  p.onOpenBook(event);
  assert.ok(url.includes('?member=example-book'));
  p.onDeleteBook(event);
  await p.onLoad({ member: 'example-book' });
  assert.equal(p.data.readOnly, true);
  assert.equal(p.data.ready, true);
  assert.equal(calls[0].action, 'viewMember');
  assert.equal(calls[0].memberBook, 'example-book');
  assert.equal(await p.commit(ledger()), false);
});


test('受邀名单改变保留链接并更新隐私快照，绑定仍可查看', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'privacy-change';
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'privacy-save-01' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  await run({ action: 'requestClaim', token, index: 1 }, '长辈');
  const claim = (await run({ action: 'bindings', ledgerId })).data.claims[0];
  await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'confirm' });
  await run({ action: 'save', ledgerId, ledger: { ...ledger(), freeMembers: [1] }, revision: 1, requestId: 'privacy-save-02' });
  assert.equal((await run({ action: 'viewShare', token }, '长辈')).ok, true);
  const book = (await run({ action: 'list' }, '长辈')).data.books[0];
  const view = (await run({ action: 'viewMember', memberBook: book.id }, '长辈')).data;
  assert.equal(view.hideInvited, true);
  assert.ok(!view.ledger.members.includes('乙'));
  const fresh = (await run({ action: 'share', ledgerId, revision: 2 })).data.shareToken;
  assert.equal(fresh, token);
  assert.ok(!(await run({ action: 'viewShare', token: fresh }, '长辈')).data.ledger.members.includes('乙'));
});

test('未编辑刷新直接加载，编辑时确认取消保留内容，重新加载关闭旧明细', async () => {
  let modal;
  let loads = 0;
  const p = page({ showModal: value => { modal = value; } }, async (action) => { if (action === 'bindings') return { claims: [] }; if (action === 'load') loads += 1; return { ledger: ledger(), revision: 1 }; });
  p.options = { id: 'legacy' };
  await p.onReloadCloud();
  assert.equal(loads, 1);
  assert.equal(modal, undefined);
  p.setData({ editing: true, note: '未保存' });
  p.onReloadCloud();
  modal.success({ confirm: false });
  assert.equal(loads, 1);
  assert.equal(p.data.note, '未保存');
  p.setData({ detail: { title: '旧明细' } });
  await p.onRetry();
  assert.equal(p.data.detail, null);
});


test('负责人仅可改本组名称，解除一位成员不影响另一位，负责人变更即时收回权限', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'group-rename';
  const source = { ...ledger(), members: ['甲', '乙', '丙'], settlementMode: 'family', familyNames: ['青松组', '青松组', '晴川组'], familyRepresentatives: [0, 2] };
  await run({ action: 'save', ledgerId, ledger: source, revision: 0, requestId: 'group-save-001' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  for (const [user, index] of [['甲账号', 0], ['乙账号', 1]]) {
    await run({ action: 'requestClaim', token, index }, user);
    const claim = (await run({ action: 'bindings', ledgerId })).data.claims.find(item => item.status === 'pending');
    await run({ action: 'reviewClaim', ledgerId, claimId: claim.id, decision: 'confirm' });
  }
  const memberBook = (await run({ action: 'list' }, '甲账号')).data.books[0].id;
  assert.equal((await run({ action: 'viewMember', memberBook }, '甲账号')).data.identity.canRenameGroup, true);
  assert.equal((await run({ action: 'viewMember', memberBook, memberIndex: 2 }, '甲账号')).data.memberIndex, 0);
  assert.equal((await run({ action: 'viewShare', token }, '陌生人')).code, 'CLAIM');
  assert.equal((await run({ action: 'renameGroup', memberBook, name: '新组' }, '乙账号')).code, 'CLAIM');
  assert.equal((await run({ action: 'renameGroup', memberBook, name: '晴川组' }, '甲账号')).code, 'INVALID');
  assert.equal((await run({ action: 'renameGroup', memberBook, name: '去吹风', index: 2 }, '甲账号')).ok, true);
  const current = (await run({ action: 'load', ledgerId })).data;
  assert.deepEqual(current.ledger.familyNames, ['去吹风', '去吹风', '晴川组']);
  assert.deepEqual(current.ledger.familyRepresentatives, [0, 2]);
  assert.deepEqual(current.ledger.expenses, source.expenses);
  await run({ action: 'save', ledgerId, revision: 2, requestId: 'group-save-002', ledger: { ...current.ledger, familyRepresentatives: [1, 2] } });
  assert.equal((await run({ action: 'renameGroup', memberBook, name: '无效改名' }, '甲账号')).code, 'CLAIM');
  const claims = (await run({ action: 'bindings', ledgerId })).data.claims;
  await run({ action: 'reviewClaim', ledgerId, claimId: claims.find(item => item.name === '甲').id, decision: 'revoke' });
  assert.equal((await run({ action: 'list' }, '甲账号')).data.books.length, 0);
  assert.equal((await run({ action: 'list' }, '乙账号')).data.books.length, 1);
  assert.equal((await run({ action: 'renameGroup', memberBook, name: '小熊队' }, '乙账号')).ok, true);
});

test('绑定状态按成员对应，保留多条申请，分组调整不会串到其他成员', () => {
  const p = page({}, async () => {});
  p.ledger = createLedger('出游', ['甲', '乙', '丙']);
  p.setData({ memberIndex: 0, bindings: [
    { id: 'one', name: '乙', status: 'pending', code: '1234' },
    { id: 'two', name: '乙', status: 'pending', code: '6543' },
    { id: 'three', name: '丙', status: 'confirmed' },
  ] });
  p.onConfigure();
  assert.equal(p.data.memberBindings[0].own, true);
  assert.equal(p.data.memberBindings[1].claims.length, 2);
  assert.equal(p.data.memberBindings[2].claims[0].status, 'confirmed');
  p.setData({ shareReady: true });
  p.onFreeMembers({ detail: { value: ['2'] } });
  assert.equal(p.data.shareReady, false);
  assert.equal(p.data.memberBindings[1].claims[0].id, 'one');
  p.setData({ bindings: [] });
  p.refreshMemberBindings();
  assert.equal(p.data.memberBindings[1].claims.length, 0);
});

test('新账本无支出也能邀请，未保存成员设置不能准备邀请，入口统一到组件', async () => {
  const handle = createHandler(database());
  const run = (event) => handle(event, context('创建人'));
  const ledgerId = 'invite-empty';
  await run({ action: 'save', ledgerId, ledger: createLedger('出游', ['甲', '乙']), revision: 0, requestId: 'invite-save-01', creatorIndex: 0, requireIdentity: true });
  const invited = await run({ action: 'share', ledgerId, revision: 1 });
  assert.equal(invited.ok, true);
  const visitor = await handle({ action: 'claimOptions', token: invited.data.shareToken }, context('乙'));
  assert.deepEqual(visitor.data.members, [{ name: '乙', index: 1 }]);
  const calls = [];
  const p = page({ showToast() {}, updateShareMenu(options) { options.success(); } }, async (action) => {
    calls.push(action);
    return action === 'bindings' ? { claims: [] } : { shareToken: invited.data.shareToken, activityId: 'private-activity' };
  });
  p.ledger = createLedger('出游', ['甲', '乙']);
  p.setData({ ready: true, cloudReady: true });
  await p.onMembersOpen();
  assert.equal(p.data.configuring, false);
  assert.equal(p.data.invitationPanel, true);
  assert.deepEqual(calls, ['bindings', 'privateShare']);
  assert.equal(p.data.shareReady, true);
  assert.equal(p.onShareAppMessage().imageUrl, '/mock/invitation-cover.png');
  p.setData({ invitationPanel: false });
  p.onConfigure();
  p.setData({ draftMode: 'family' });
  await p.onMembersAction({ detail: { action: 'invite' } });
  assert.deepEqual(calls, ['bindings', 'privateShare']);
  p.setData({ draftMode: 'personal' });
  await p.onMembersAction({ detail: { action: 'invite' } });
  assert.equal(p.data.shareReady, true);
  assert.match(p.onShareAppMessage().path, /&invite=1$/);
  p.onMembersAction({ detail: { action: 'settings' } });
  assert.equal(p.data.shareReady, false);
});

test('标签切换不跳转或重新加载，刷新保留结算标签和编辑草稿', async () => {
  let stopped = 0;
  let loads = 0;
  let url;
  let title;
  const p = page({ stopPullDownRefresh() { stopped += 1; }, showToast() {}, setNavigationBarTitle(value) { title = value.title; }, navigateTo(value) { url = value.url; } }, async (action) => { if (action === 'bindings') return { claims: [] }; if (action === 'load') loads += 1; return { ledger: ledger(), revision: 1 }; });
  await p.onLoad({ id: 'trip-0001' });
  assert.equal(title, '账本明细');
  p.onTab({ currentTarget: { dataset: { tab: 'settlement' } } });
  assert.equal(p.data.tab, 'settlement');
  assert.equal(url, undefined);
  assert.equal(loads, 1);
  p.setData({ editing: true, note: '未保存' });
  await p.onPullDownRefresh();
  assert.equal(loads, 1);
  assert.equal(p.data.note, '未保存');
  p.setData({ editing: false });
  await p.onPullDownRefresh();
  assert.equal(loads, 2);
  assert.equal(stopped, 2);
  assert.equal(p.data.tab, 'settlement');
  assert.equal(title, '账本明细');
  p.onTab({ currentTarget: { dataset: { tab: 'expenses' } } });
  assert.equal(p.data.tab, 'expenses');
});


test('首次邀请不请求个人资料，已有绑定直接进入账本', async () => {
  const calls = [];
  const p = page({}, async action => { calls.push(action); return { title: '出游', bound: false, members: [{ name: '乙', index: 1 }], revision: 1 }; });
  await p.onLoad({ share: 'token', invite: '1' });
  assert.equal(p.data.invitationProfile, false);
  assert.equal(p.data.claimPanel, true);
  assert.equal(p.data.ready, false);
  assert.deepEqual(calls, ['joinOptions']);
  const joined = page({}, async action => action === 'joinOptions' ? { bound: true } : { ledger: ledger(), identity: { status: 'confirmed' }, createdAt: Date.now() });
  await joined.onLoad({ share: 'token', invite: '1' });
  assert.equal(joined.data.invitationProfile, false);
  assert.equal(joined.data.claimPanel, false);
  assert.equal(joined.data.ready, true);
});


test('成员编辑选队伍支持取消且只移动指定成员，重新打开抽屉刷新绑定', async () => {
  let reads = 0;
  const p = page({ showToast() {} }, async action => { if (action === 'bindings') reads += 1; return { claims: [], visitors: [], shareToken: 'test-token' }; });
  p.ledger = { ...ledger(), settlementMode: 'family', familyNames: ['山队', '水队'], familyRepresentatives: [0, 1] };
  p.setData({ ready: true, cloudReady: true });
  await p.onMembersOpen();
  p.onMemberEdit({ currentTarget: { dataset: { index: 1 } } });
  p.onMemberTeamOpen();
  p.onMemberTeamChoice({ detail: { value: '山队' } });
  p.onMemberTeamClose();
  assert.equal(p.data.familyDraft[1].family, '水队');
  p.onMemberEdit({ currentTarget: { dataset: { index: 1 } } });
  p.onMemberTeamOpen();
  p.onMemberTeamChoice({ detail: { value: '山队' } });
  p.onMemberTeamSave();
  assert.equal(p.data.familyDraft[1].family, '山队');
  assert.equal(p.data.familyDraft[0].family, '山队');
  p.onCancelConfiguration();
  await p.onMembersOpen();
  assert.equal(reads, 2);
});

test('受邀选择弹窗取消保留原名单，确认可清空且取消不改变邀请状态', () => {
  const p = page({}, async () => assert.fail('选择草稿不写入云端'));
  p.setData({ familyDraft: [{ name: '甲', free: true }, { name: '乙', free: false }], shareReady: true });
  p.onInvitedOpen();
  p.onInvitedChange({ detail: { value: ['1'] } });
  p.onInvitedClose();
  assert.deepEqual(p.data.familyDraft.map(item => item.free), [true, false]);
  assert.equal(p.data.shareReady, true);
  p.onInvitedOpen();
  assert.deepEqual(p.data.invitedChoices.map(item => item.checked), [true, false]);
  p.onInvitedChange({ detail: { value: [] } });
  p.onInvitedSave();
  assert.deepEqual(p.data.familyDraft.map(item => item.free), [false, false]);
  assert.equal(p.data.invitedPanel, false);
  assert.equal(p.data.shareReady, false);
});

test('统计卡片按实际结算主体展示收付，普通组员不展示个人应付，游客和受邀不展示个人指标', () => {
  const p = page({}, async () => {});
  p.ledger = { ...createLedger('出游', ['甲', '乙', '丙']), expenses: [{ id: 'expense-1', note: '晚餐', cents: 9000, payer: 0, participants: [0, 1, 2] }] };
  p.setData({ memberIndex: 0 });
  p.render();
  assert.equal(p.data.overviewSummary.balanceLabel, '应收');
  assert.equal(p.data.overviewSummary.balance, '60.00');
  p.setData({ memberIndex: 1 });
  p.render();
  assert.equal(p.data.overviewSummary.balanceLabel, '应付');
  assert.equal(p.data.overviewSummary.balance, '30.00');
  p.ledger = { ...p.ledger, settlementMode: 'family', familyNames: ['山队', '山队', '水队'], familyRepresentatives: [1, 2] };
  p.render();
  assert.equal(p.data.overviewSummary.cost, '30.00');
  assert.equal(p.data.overviewSummary.paid, '0.00');
  assert.equal(p.data.overviewSummary.groupCost, '60.00');
  assert.equal(p.data.overviewSummary.balanceLabel, '本组应收');
  assert.equal(p.data.overviewSummary.balance, '30.00');
  assert.equal(p.data.transfers[0].to, '乙');
  p.setData({ memberIndex: 0 });
  p.render();
  assert.equal(p.data.overviewSummary.responsible, false);
  assert.equal(p.data.overviewSummary.balance, '30.00');
  assert.equal(p.data.overviewSummary.representative, '乙');
  p.ledger = { ...p.ledger, freeMembers: [0] };
  p.render();
  assert.equal(p.data.overviewSummary, null);
  p.setData({ readOnly: true, identity: { status: 'unclaimed' }, memberIndex: null });
  p.render();
  assert.equal(p.data.overviewSummary, null);
  p.ledger = { ...p.ledger, expenses: [], freeMembers: [] };
  p.setData({ readOnly: false, memberIndex: 1 });
  p.render();
  assert.equal(p.data.overviewSummary.balanceLabel, '无需转账');
  assert.equal(p.data.overviewSummary.balance, '0.00');
});

test('新建组内添加校验姓名，连续添加保留唯一的我，切换模式保留名单分组和受邀状态', () => {
  const p = page({ showToast() {} }, async () => {});
  p.setData({ profile: { nickname: '小林', avatar: 'avatar' } });
  p.onDraftMode({ detail: { value: 'family' } });
  assert.equal(p.data.familyGroups.length, 1);
  const family = p.data.familyGroups[0].name;
  p.onNewMemberOpen({ currentTarget: { dataset: { family } } });
  assert.equal(p.data.newMemberName, '小林');
  p.onNewMemberSave({ currentTarget: { dataset: { more: true } } });
  assert.equal(p.data.creatorIndex, 0);
  assert.equal(p.data.newMemberPanel, true);
  assert.equal(p.data.newMemberMe, false);
  p.onNewMemberName({ detail: { value: '小林' } });
  p.onNewMemberSave();
  assert.equal(p.data.familyDraft.length, 1);
  assert.match(p.data.newMemberError, /使用/);
  p.onNewMemberName({ detail: { value: '小陈' } });
  p.onNewMemberMe({ detail: { value: ['me'] } });
  p.onNewMemberSave();
  assert.equal(p.data.creatorIndex, 1);
  assert.equal(p.data.familyDraft[0].representative, true);
  p.onFreeMembers({ detail: { value: ['0'] } });
  const draft = structuredClone(p.data.familyDraft);
  p.onDraftMode({ detail: { value: 'personal' } });
  p.onDraftMode({ detail: { value: 'family' } });
  assert.deepEqual(p.data.familyDraft.map(({ selected, ...item }) => item), draft);
  assert.equal(p.data.creatorIndex, 1);
  p.onRemoveDraftMember({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(p.data.creatorIndex, 0);
  assert.equal(p.data.familyDraft[0].representative, true);
});

test('删除有成员的组先选接收组，成员身份及受邀设置保留，改名取消不变更', () => {
  let sheet;
  const p = page({ showActionSheet(value) { sheet = value; }, showToast() {} }, async () => {});
  p.setData({ familyDraft: [{ name: '甲', family: '山队', representative: true, free: true }, { name: '乙', family: '水队', representative: true }], draftMode: 'family', creatorIndex: 0 });
  p.refreshGroups();
  p.onNewGroupRemove({ currentTarget: { dataset: { family: '山队' } } });
  assert.equal(p.data.familyGroups.length, 2);
  sheet.success({ tapIndex: 0 });
  assert.equal(p.data.familyGroups.length, 1);
  assert.deepEqual(p.data.familyDraft.map(item => item.family), ['水队', '水队']);
  assert.equal(p.data.familyDraft[0].free, true);
  assert.equal(p.data.familyDraft[1].representative, true);
  assert.equal(p.data.creatorIndex, 0);
  p.onNewGroupRename({ currentTarget: { dataset: { family: '水队' } } });
  p.onNewGroupName({ detail: { value: '新名' } });
  p.onNewGroupClose();
  assert.equal(p.data.familyGroups[0].name, '水队');
});

test('创建前补选自己，空组不进入账本且创建成功不显示额外邀请横条', async () => {
  const p = page({}, async () => {});
  p.setData({ titleInput: '出游', draftMode: 'family', familyDraft: [{ name: '甲', family: '山队', representative: true }, { name: '乙', family: '山队' }] });
  p.refreshGroups();
  p.onAddFamily();
  let saved;
  p.commit = async ledger => { saved = ledger; return true; };
  p.onNewBookSubmit();
  assert.equal(p.data.creatorPanel, true);
  assert.equal(saved, undefined);
  p.onCreatorSelect({ detail: { value: '1' } });
  await p.onCreatorConfirm();
  assert.deepEqual(saved.familyNames, ['山队', '山队']);
  assert.equal(p.data.createdInvite, false);
});


test('新建不预填自己，组内输入不重绘，负责人点选且忽略空白行', () => {
  const p = page({ showToast() {} }, async () => {});
  p.setData({ profile: { nickname: '小林' } });
  p.initializeNewMembers();
  p.initializeNewMembers();
  p.onDraftMode({ detail: { value: 'family' } });
  assert.equal(p.data.familyDraft.length, 0);
  assert.equal(p.data.creatorIndex, -1);
  const family = p.data.familyGroups[0].name;
  p.onInlineMemberAdd({ currentTarget: { dataset: { family } } });
  const originalSetData = p.setData;
  p.setData = () => assert.fail('输入姓名不应重绘列表');
  p.onInlineMemberName({ currentTarget: { dataset: { index: 0 } }, detail: { value: '小林' } });
  p.setData = originalSetData;
  p.onCreatorSelect({ detail: { value: '0' } });
  p.onInlineMemberAdd({ currentTarget: { dataset: { family } } });
  p.onInlineMemberName({ currentTarget: { dataset: { index: 1 } }, detail: { value: ' 小陈 ' } });
  p.onRepresentative({ detail: { value: '1' } });
  p.onInlineMemberNext({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(p.data.familyDraft.length, 3);
  assert.equal(p.cleanNewMembers(), true);
  assert.deepEqual(p.data.familyDraft.map(item => item.name), ['小林', '小陈']);
  assert.equal(p.data.familyDraft[1].representative, true);
  assert.equal(p.data.creatorIndex, 0);
  p.onInlineMemberName({ currentTarget: { dataset: { index: 1 } }, detail: { value: '小林' } });
  assert.equal(p.cleanNewMembers(), false);
  assert.match(p.data.error, /重复/);
});


test('成员管理新增成员后保存保持旧成员索引及支出，编辑使用行内菜单', async () => {
  const p = page({ showToast() {} }, async () => {});
  p.ledger = { ...createLedger('旅行', ['甲', '乙']), settlementMode: 'family', familyNames: ['山队', '山队'], familyRepresentatives: [0], expenses: [{ id: 'a', note: '餐费', cents: 100, payer: 0, participants: [0, 1] }] };
  p.setData({ ready: true, memberIndex: 0 });
  p.onConfigure();
  p.onAddFamily();
  const family = p.data.familyGroups[1].name;
  p.onInlineMemberAdd({ currentTarget: { dataset: { family } } });
  p.onInlineMemberName({ currentTarget: { dataset: { index: 2 } }, detail: { value: '丙' } });
  p.onNewMemberEdit({ currentTarget: { dataset: { index: 2 } } });
  assert.equal(p.data.memberMenu, 2);
  let saved;
  p.commit = async value => { saved = value; return true; };
  await p.onSaveConfiguration();
  assert.deepEqual(saved.members, ['甲', '乙', '丙']);
  assert.deepEqual(saved.expenses, p.ledger.expenses);
  assert.equal(saved.familyNames[2], family);
  assert.ok(saved.familyRepresentatives.includes(2));
});


test('分组操作释放成员焦点，旧输入框失焦不打断下一位输入', () => {
  let hidden = 0;
  let sheet;
  const p = page({ hideKeyboard() { hidden += 1; }, showActionSheet(value) { sheet = value; }, showToast() {} }, async () => {});
  p.initializeNewMembers();
  const first = p.data.familyGroups[0].name;
  p.onInlineMemberAdd({ currentTarget: { dataset: { family: first } } });
  assert.equal(p.data.inlineFocus, 0);
  p.onAddFamily();
  assert.equal(p.data.inlineFocus, -1);
  const second = p.data.familyGroups[1].name;
  p.setData({ inlineFocus: 0 });
  p.onNewGroupRemove({ currentTarget: { dataset: { family: second } } });
  assert.equal(p.data.inlineFocus, -1);
  p.onAddFamily();
  p.setData({ inlineFocus: 0 });
  p.onNewGroupRemove({ currentTarget: { dataset: { family: first } } });
  sheet.success({ tapIndex: 0 });
  assert.equal(p.data.inlineFocus, -1);
  assert.ok(hidden >= 4);
  p.setData({ inlineFocus: 1 });
  p.onInlineMemberBlur({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(p.data.inlineFocus, 1);
  p.onInlineMemberBlur({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(p.data.inlineFocus, -1);
});


test('准备邀请失败不启用分享，编辑姓名后必须保存再邀请', async () => {
  const p = page({ showToast() {} }, async action => {
    if (action === 'bindings') return { claims: [], visitors: [] };
    throw new Error('网络暂不可用');
  });
  p.ledger = createLedger('出游', ['甲', '乙']);
  p.setData({ ready: true, cloudReady: true });
  await p.onMembersOpen();
  assert.equal(p.data.shareReady, false);
  assert.match(p.data.shareError, /网络/);
  p.setData({ shareReady: true });
  p.onInlineMemberName({ currentTarget: { dataset: { index: 0 } }, detail: { value: '小林' } });
  assert.equal(p.data.shareReady, false);
});

test('邀请提交从表单读取微信快捷填写的昵称，头像失败提供反馈', async () => {
  const p = page({}, async () => {});
  await p.onInvitationContinue({ detail: { value: { nickname: '微信快捷昵称' } } });
  assert.equal(p.data.nicknameInput, '微信快捷昵称');
  assert.match(p.data.profileError, /头像/);
  p.onProfileAvatarError({ detail: { errMsg: 'chooseAvatar:fail unavailable' } });
  assert.match(p.data.profileError, /重试/);
});


test('列表成员管理独立编辑，保存后返回且不打开邀请弹窗', async () => {
  let navigated;
  let back = 0;
  const p = page({ navigateTo(value) { navigated = value.url; }, navigateBack() { back += 1; } }, async (action) => ({ ledger: ledger(), revision: 1 }));
  p.setData({ books: [{ id: 'trip-01' }, { id: 'guest', joined: true }] });
  p.onManageBook({ currentTarget: { dataset: { id: 'guest' } } });
  assert.equal(navigated, undefined);
  p.onManageBook({ currentTarget: { dataset: { id: 'trip-01' } } });
  assert.match(navigated, /id=trip-01&manage=1$/);
  await p.onLoad({ id: 'trip-01', manage: '1' });
  assert.equal(p.data.managementPage, true);
  assert.equal(p.data.configuring, true);
  assert.equal(p.data.invitationPanel, false);
  p.commit = async () => true;
  await p.onSaveConfiguration();
  assert.equal(back, 1);
});

test('邀请弹窗关闭保留统计卡片状态', async () => {
  const p = page({}, async (action) => action === 'bindings' ? { claims: [{ id: 'pending', name: '甲', status: 'pending' }, { id: 'confirmed', name: '乙', status: 'confirmed' }] } : { shareToken: 'token' });
  p.ledger = createLedger('出游', ['甲', '乙']);
  p.ledgerId = 'trip';
  p.setData({ ready: true, cloudReady: true });
  await p.onMembersOpen();
  assert.equal(p.data.invitationPanel, true);
  assert.equal(p.data.configuring, false);
  assert.equal(p.data.ready, true);
  p.onMembersAction({ detail: { action: 'close' } });
  assert.equal(p.data.invitationPanel, false);
  assert.equal(p.data.ready, true);
});


test('绑定确认码为四位数字，同账本待处理申请不重码且重试保持原码', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  await run({ action: 'save', ledgerId: 'codes-book', ledger: createLedger('出游', ['甲', '乙']), revision: 0, requestId: 'codes-save-001' });
  const token = (await run({ action: 'share', ledgerId: 'codes-book', revision: 1 })).data.shareToken;
  const codes = new Set();
  for (let i = 0; i < 20; i += 1) {
    const event = { action: 'requestClaim', token, index: 1 };
    const result = await run(event, `访客${i}`);
    assert.equal(result.ok, true);
    assert.match(result.data.code, /^[1-9]\d{3}$/);
    assert.ok(!codes.has(result.data.code));
    codes.add(result.data.code);
    assert.equal((await run(event, `访客${i}`)).data.code, result.data.code);
  }
});



test('失效邀请先校验链接，不要求填写资料，网络失败不误判失效', async () => {
  const calls = [];
  const p = page({}, async (action) => { calls.push(action); throw Object.assign(new Error('已撤销'), { code: 'SHARE' }); });
  await p.onLoad({ share: 'a'.repeat(48), invite: '1' });
  assert.deepEqual(calls, ['joinOptions']);
  assert.equal(p.data.invitationUnavailable, true);
  assert.equal(p.data.invitationProfile, false);
  assert.equal(p.data.ready, false);
  assert.match(p.data.invitationMessage, /邀请已失效/);
  p.cloudRequest = async () => { throw new Error('网络异常'); };
  await p.onRetry();
  assert.equal(p.data.invitationUnavailable, false);
  assert.equal(p.data.blocked, true);
});



test('加入过程中禁止重复提交，失败保留选择并可重试', async () => {
  let release;
  let calls = 0;
  const p = page({}, async () => { calls++; return new Promise((resolve, reject) => { release = reject; }); });
  p.options = { share: 'token' };
  p.setData({ readOnly: true, claimPanel: true, claimIndex: 1, claimRevision: 1, profile: { avatar: 'https://avatar.test/me', nickname: '我' }, nicknameInput: '我' });
  const joining = p.onClaimSubmit();
  await p.onClaimSubmit();
  assert.equal(calls, 1);
  assert.equal(p.data.claimPanel, true);
  release(new Error('网络异常'));
  await joining;
  assert.equal(p.data.claimPanel, true);
  assert.equal(p.data.claimIndex, 1);
  assert.equal(p.data.claimError, '网络异常');
  assert.equal(p.data.busy, false);
});

test('未选择头像不能提交加入请求', async () => {
  let calls = 0;
  const p = page({}, async () => { calls += 1; });
  p.options = { share: 'token' };
  p.setData({ readOnly: true, claimPanel: true, claimIndex: 1, claimRevision: 1, profile: {}, avatarDraft: '' });
  await p.onClaimSubmit();
  assert.equal(calls, 0);
  assert.match(p.data.claimError, /头像/);
  assert.equal(p.data.claimPanel, true);
});

test('加入时仅修改昵称也先保存资料，保存失败不绑定成员', async () => {
  for (const success of [true, false]) {
    const actions = [];
    const api = { showToast() {}, cloud: { init() {}, async callFunction({ data }) {
      actions.push(data.action);
      if (data.action === 'saveProfile') assert.equal(data.nickname, '微信昵称');
      return { result: success ? { ok: true, data: { nickname: '微信昵称', avatar: 'https://avatar.test/me' } } : { ok: false, message: '保存失败' } };
    } } };
    const p = page(api, async action => { actions.push(action); return { memberBook: 'joined-book' }; });
    p.options = { share: 'token' };
    p.onLoad = async () => {};
    p.setData({ readOnly: true, claimIndex: 1, claimName: '账本名称', profile: { nickname: '旧昵称', avatar: 'https://avatar.test/me' }, nicknameInput: '微信昵称' });
    await p.onClaimSubmit();
    assert.deepEqual(actions, success ? ['saveProfile', 'getProfile', 'joinMember'] : ['saveProfile']);
    assert.equal(p.data.joining, false);
  }
});


test('账本内名称与组名原子保存，组名冲突不先改名称', async () => {
  const handle = createHandler(database());
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'identity-edit';
  const source = { ...ledger(), settlementMode: 'family', familyNames: ['甲队', '乙队'], familyRepresentatives: [0, 1] };
  await run({ action: 'save', ledgerId, ledger: source, revision: 0, requestId: 'identity-edit-save' });
  const token = (await run({ action: 'share', ledgerId, revision: 1 })).data.shareToken;
  await run({ action: 'requestClaim', token, index: 1 }, '成员');
  const claimId = (await run({ action: 'bindings', ledgerId })).data.claims[0].id;
  await run({ action: 'reviewClaim', ledgerId, claimId, decision: 'confirm' });
  const conflict = await run({ action: 'updateMemberInfo', token, name: '新名字', groupName: '甲队' }, '成员');
  assert.equal(conflict.code, 'INVALID');
  assert.equal((await run({ action: 'load', ledgerId })).data.ledger.members[1], source.members[1]);
  assert.equal((await run({ action: 'updateMemberInfo', token, name: '新名字', groupName: '新队' }, '成员')).ok, true);
  const saved = (await run({ action: 'load', ledgerId })).data.ledger;
  assert.equal(saved.members[1], '新名字');
  assert.equal(saved.familyNames[1], '新队');
  assert.equal((await run({ action: 'updateMemberInfo', token, name: '冒领' }, '游客')).code, 'CLAIM');
});

test('信息弹窗直接编辑，失败保留输入，普通成员不提交组名', async () => {
  let payload;
  const p = page({}, async (action, data) => { payload = data; throw new Error('保存失败'); });
  p.options = { member: 'book-id' };
  p.setData({ readOnly: true, identity: { status: 'confirmed', name: '小林', canRenameGroup: false } });
  p.onIdentityOpen();
  assert.equal(p.data.identityName, '小林');
  p.onIdentityField({ currentTarget: { dataset: { field: 'identityName' } }, detail: { value: '小明' } });
  await p.onIdentitySave();
  assert.equal(payload.name, '小明');
  assert.equal(payload.groupName, undefined);
  assert.equal(p.data.identityPanel, true);
  assert.equal(p.data.identityName, '小明');
  assert.equal(p.data.identitySaving, false);
  assert.equal(p.data.identityError, '保存失败');
});


test('邀请与成员并行加载，重复打开复用凭证封面，改标题只更新封面，缓存超时重新准备', async () => {
  const calls = [];
  let finishBindings;
  let covers = 0;
  let configured = 0;
  const p = page({ updateShareMenu(o) { configured += 1; o.success(); } }, async action => {
    calls.push(action);
    if (action === 'bindings') return new Promise(resolve => { finishBindings = resolve; });
    return { activityId: 'activity', shareToken: 'token', expiresAt: Date.now() + 3600000 };
  });
  p.ledgerId = 'trip';
  p.ledger = createLedger('出游', ['甲', '乙']);
  p.prepareInvitationCover = async () => { covers += 1; return '/cover-' + covers; };
  p.setData({ ready: true, cloudReady: true });
  const opening = p.onMembersOpen();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.data.bindingsLoading, true);
  assert.equal(p.data.busy, false);
  assert.equal(p.data.shareReady, true);
  finishBindings({ claims: [] });
  await opening;
  p.onMembersAction({ detail: { action: 'close' } });
  const reopening = p.onMembersOpen();
  assert.equal(p.data.shareReady, true);
  assert.equal(p.data.sharePreparing, false);
  finishBindings({ claims: [] });
  await reopening;
  assert.equal(calls.filter(a => a === 'privateShare').length, 1);
  assert.equal(configured, 1);
  assert.equal(covers, 1);
  p.ledger.title = '新标题';
  await p.onPrepareShare();
  assert.equal(covers, 2);
  assert.equal(configured, 1);
  p.invitationCache.expiresAt = 0;
  await p.onPrepareShare();
  assert.equal(configured, 2);
  assert.equal(covers, 2);
  assert.equal(p.onRevokeShare, undefined);
  await p.onPrepareShare();
  assert.equal(configured, 2);
});

test('私密配置失败不缓存，重试可恢复，迟到结果不能覆盖重新加载的账本', async () => {
  let fails = true;
  let calls = 0;
  const p = page({ updateShareMenu(o) { if (fails) o.fail({}); else o.success(); } }, async () => {
    calls += 1;
    return { activityId: 'activity', shareToken: 'token', expiresAt: Date.now() + 3600000 };
  });
  p.ledger = createLedger('出游', ['甲', '乙']);
  p.setData({ ready: true, cloudReady: true });
  await p.onPrepareShare();
  assert.equal(p.data.shareReady, false);
  assert.equal(p.invitationCache, null);
  assert.ok(p.data.shareError);
  fails = false;
  await p.onPrepareShare();
  assert.equal(calls, 2);
  assert.equal(p.data.shareReady, true);
  p.invitationCache = null;
  let finish;
  p.cloudRequest = () => new Promise(resolve => { finish = resolve; });
  const loading = p.onPrepareShare();
  p.invitationEpoch = 2;
  p.setData({ shareReady: false });
  finish({ activityId: 'old', shareToken: 'old' });
  await loading;
  assert.equal(p.data.shareReady, false);
});


test('开发者工具仅白名单可写且仅操作标记测试账本，重置撤销访问且保留正式账本', async () => {
  const before = process.env.DEVELOPER_OPENIDS;
  process.env.DEVELOPER_OPENIDS = '开发者';
  try {
    const db = database();
    const handle = createHandler(db);
    const run = (event, user = '开发者') => handle(event, context(user));
    assert.equal((await run({ action: 'developerAccess' }, '普通用户')).data.allowed, false);
    assert.equal((await run({ action: 'developerSeed', OPENID: '开发者' }, '普通用户')).code, 'AUTH');
    await run({ action: 'save', ledgerId: 'normal-book', ledger: ledger(), revision: 0, requestId: 'normal-save' });
    assert.equal((await run({ action: 'developerSeed' })).data.changed, 2);
    assert.equal((await run({ action: 'developerSeed' })).data.changed, 0);
    let books = (await run({ action: 'developerList' })).data.books;
    assert.equal(books.length, 2);
    assert.equal((await run({ action: 'developerReset', ledgerId: 'normal-book' })).code, 'INVALID');
    const testBook = books[0];
    const token = (await run({ action: 'share', ledgerId: testBook.id, revision: testBook.revision })).data.shareToken;
    await db.collection('aa_data').doc('profile_' + require('node:crypto').createHash('sha256').update('测试者').digest('hex')).set({ data: { avatarFile: 'cloud://avatar' } });
    assert.equal((await run({ action: 'joinMember', token, index: 1, revision: testBook.revision }, '测试者')).ok, true);
    assert.equal((await run({ action: 'list' }, '测试者')).data.books.length, 1);
    await run({ action: 'developerReset', ledgerId: testBook.id });
    assert.equal((await run({ action: 'list' }, '测试者')).data.books.length, 0);
    assert.equal((await run({ action: 'viewInvitation', token }, '测试者')).code, 'SHARE');
    const reset = (await run({ action: 'load', ledgerId: testBook.id })).data;
    assert.equal(reset.ledger.expenses.length, testBook.expenses);
    assert.equal(reset.memberIndex, 0);
    assert.equal((await run({ action: 'save', ledgerId: testBook.id, ledger: reset.ledger, revision: testBook.revision, requestId: 'stale-test' })).code, 'CONFLICT');
    assert.equal((await run({ action: 'developerClear' })).data.changed, 2);
    assert.equal((await run({ action: 'developerList' })).data.books.length, 0);
    assert.equal((await run({ action: 'load', ledgerId: 'normal-book' })).data.ledger.title, ledger().title);
    assert.equal((await run({ action: 'developerSeed' })).data.changed, 2);
    assert.equal((await run({ action: 'viewInvitation', token }, '测试者')).code, 'SHARE');
    // 测试 ID 即使被普通建账占用，也不能被开发者工具覆盖。
    const other = createHandler(database());
    await other({ action: 'save', ledgerId: 'devtest-personal', ledger: ledger(), revision: 0, requestId: 'collision-test' }, context('开发者'));
    assert.equal((await other({ action: 'developerSeed' }, context('开发者'))).code, 'INVALID');
  } finally {
    if (before === undefined) delete process.env.DEVELOPER_OPENIDS;
    else process.env.DEVELOPER_OPENIDS = before;
  }
});


test('重新随机生成两种测试账本，人数金额合法并使旧邀请失效', async () => {
  const previous = process.env.DEVELOPER_OPENIDS;
  process.env.DEVELOPER_OPENIDS = '开发者';
  try {
    const handle = createHandler(database());
    const run = event => handle(event, context('开发者'));
    await run({ action: 'developerSeed' });
    const book = (await run({ action: 'developerList' })).data.books[0];
    const token = (await run({ action: 'share', ledgerId: book.id, revision: book.revision })).data.shareToken;
    const expenseIds = new Set();
    for (let attempt = 0; attempt < 8; attempt++) {
      assert.equal((await run({ action: 'developerRegenerate' })).data.changed, 2);
      for (const [index, id] of ['devtest-personal', 'devtest-family'].entries()) {
        const state = (await run({ action: 'load', ledgerId: id })).data;
        const data = state.ledger;
        assert.equal(data.settlementMode, index ? 'family' : 'personal');
        assert.ok(data.members.length >= 4 && data.members.length <= 8);
        assert.equal(new Set(data.members).size, data.members.length);
        assert.ok(data.expenses.length >= 3 && data.expenses.length <= 8);
        require('../miniprogram/utils/aa-ledger').summarize(data);
        for (const expense of data.expenses) {
          assert.ok(!expenseIds.has(expense.id));
          expenseIds.add(expense.id);
          assert.ok(Number.isInteger(expense.cents) && expense.cents > 0);
        }
      }
    }
    assert.equal((await handle({ action: 'viewInvitation', token }, context('被邀请人'))).code, 'SHARE');
    assert.equal((await handle({ action: 'developerRegenerate' }, context('普通用户'))).code, 'AUTH');
  } finally {
    if (previous === undefined) delete process.env.DEVELOPER_OPENIDS; else process.env.DEVELOPER_OPENIDS = previous;
  }
});

test('开发者只能重置本人资料，其他账本的绑定、访问与历史账目完全保留', async () => {
  const previous = process.env.DEVELOPER_OPENIDS;
  process.env.DEVELOPER_OPENIDS = '目标用户,管理员';
  try {
    const db = database();
    const handle = createHandler(db);
    const run = (event, user = '目标用户') => handle(event, context(user));
    const user = require('node:crypto').createHash('sha256').update('目标用户').digest('hex');
    await run({ action: 'saveProfile', nickname: '小林' }, '目标用户');
    await run({ action: 'save', ledgerId: 'my-book-001', ledger: ledger(), revision: 0, requestId: 'my-save-001' }, '目标用户');
    const ownToken = (await run({ action: 'share', ledgerId: 'my-book-001', revision: 1 }, '目标用户')).data.shareToken;
    await run({ action: 'save', ledgerId: 'other-book', ledger: ledger(), revision: 0, requestId: 'other-save' }, '其他人');
    const otherToken = (await run({ action: 'share', ledgerId: 'other-book', revision: 1 }, '其他人')).data.shareToken;
    await db.collection('aa_data').doc(`profile_${user}`).update({ data: { avatarFile: 'cloud://avatar' } });
    await run({ action: 'joinMember', token: otherToken, index: 1, revision: 1 }, '目标用户');
    const grant = `invite_grant_test_${user}`;
    await db.collection('aa_data').doc(grant).set({ data: { ownerId: 'other-book' } });
    assert.equal((await run({ action: 'developerUserPreview' }, '普通用户')).code, 'AUTH');
    assert.equal((await run({ action: 'developerUsers' })).code, 'INVALID');
    assert.equal((await run({ action: 'developerUserPreview', userId: user }, '管理员')).code, 'INVALID');
    assert.equal((await run({ action: 'developerUserReset', userId: user, confirmation: '清除全部资料' }, '管理员')).code, 'INVALID');
    let preview = (await run({ action: 'developerUserPreview', userId: user })).data;
    assert.equal(preview.ownBooks.length, 1);
    assert.equal(preview.linkedBooks, undefined);
    const otherBefore = await db.collection('aa_data').where({}).get();
    const otherState = otherBefore.data.find(row => row._id.startsWith('book_') && row._id.endsWith('_other-book'));
    const reset = () => run({ action: 'developerUserReset', userId: user, fingerprint: preview.fingerprint, confirmation: '清除全部资料' });
    assert.equal((await run({ action: 'developerUserReset', userId: user })).code, 'INVALID');
    await run({ action: 'saveProfile', nickname: '已修改' }, '目标用户');
    assert.equal((await reset()).code, 'INVALID');
    assert.equal((await run({ action: 'load', ledgerId: 'my-book-001' }, '目标用户')).data.ledger.title, '出游');
    preview = (await run({ action: 'developerUserPreview', userId: user })).data;
    assert.equal((await reset()).ok, true);
    assert.equal((await run({ action: 'getProfile' }, '目标用户')).data.nickname, '');
    assert.ok((await run({ action: 'getProfileReset' }, '目标用户')).data.resetAt > 0);
    assert.equal((await run({ action: 'list' }, '目标用户')).data.books.length, 1);
    assert.equal((await run({ action: 'viewInvitation', token: ownToken }, '其他人')).ok, false);
    const remaining = (await run({ action: 'load', ledgerId: 'other-book' }, '其他人')).data;
    assert.deepEqual(remaining.ledger.expenses, ledger().expenses);
    assert.deepEqual(remaining.ledger.members, ledger().members);
    assert.equal((await db.collection('aa_data').doc(grant).get()).data.ownerId, 'other-book');
    assert.deepEqual((await db.collection('aa_data').doc(otherState._id).get()).data, Object.fromEntries(Object.entries(otherState).filter(([key]) => key !== '_id')));
  } finally {
    if (previous === undefined) delete process.env.DEVELOPER_OPENIDS; else process.env.DEVELOPER_OPENIDS = previous;
  }
});

test('原始 OpenID 从可信上下文补齐，客户端不能伪造且资料响应不泄露身份', async () => {
  const db = database();
  const handle = createHandler(db);
  const user = '真实微信身份';
  const id = require('node:crypto').createHash('sha256').update(user).digest('hex');
  const ref = db.collection('aa_data').doc(`profile_${id}`);
  await ref.set({ data: { nickname: '旧资料', avatarFile: '', resetAt: 123 } });
  const result = await handle({ action: 'getProfile', openid: '伪造身份', OPENID: '伪造身份' }, context(user));
  assert.equal(result.ok, true);
  assert.equal(result.data.nickname, '旧资料');
  assert.equal(result.data.openid, undefined);
  assert.equal((await db.collection('aa_data').doc(`profile_${id}`).get()).data.openid, user);
  await handle({ action: 'saveProfile', nickname: '新资料', openid: '伪造身份' }, context(user));
  const saved = (await db.collection('aa_data').doc(`profile_${id}`).get()).data;
  assert.equal(saved.openid, user);
  assert.equal(saved.resetAt, 123);
  assert.equal(saved.nickname, '新资料');
  await handle({ action: 'list' }, context(user));
  assert.deepEqual((await db.collection('aa_data').doc(`profile_${id}`).get()).data, saved);
  assert.equal((await handle({ action: 'getProfile', OPENID: user }, { APPID: context(user).APPID })).code, 'AUTH');
});

test('本人重置仅云端成功后清空本地缓存，失败保留缓存且不重启页面', async () => {
  const filename = path.resolve(__dirname, '../miniprogram/pages/developer/index.js');
  for (const success of [false, true]) {
    let page;
    let clears = 0;
    let restarts = 0;
    let payload;
    const api = { cloud: { init() {}, async callFunction({ data }) {
      payload = data;
      return { result: success ? { ok: true, data: { changed: 1 } } : { ok: false, message: '请重新查看后确认' } };
    } }, clearStorageSync() { clears += 1; }, reLaunch() { restarts += 1; } };
    new Script(fs.readFileSync(filename, 'utf8')).runInNewContext({ Page(value) { page = value; }, wx: api, require: createRequire(filename) });
    page.setData = values => Object.assign(page.data, values);
    page.data.allowed = true;
    await page.resetUser({ fingerprint: 'preview', userId: '不得发送的用户标识' });
    assert.equal(payload.userId, undefined);
    assert.equal(clears, success ? 1 : 0);
    assert.equal(restarts, success ? 1 : 0);
  }
});

test('私密邀请过期后已验证账号和绑定成员继续访问，新账号拒绝，删除后全部失效', async () => {
  const db = database();
  let verifications = 0;
  const hash = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
  const handle = createHandler(db, undefined, {
    async create() { return { activityId: 'long-lived-activity', expiresAt: Date.now() + 3600000, verifyUntil: Date.now() + 120 * 86400000 }; },
    async verify() { verifications += 1; return 'long-lived-activity'; },
  });
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'long-lived-book';
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'long-lived-save' });
  const { shareToken: token } = (await run({ action: 'privateShare', ledgerId, revision: 1 })).data;
  assert.equal((await run({ action: 'authorizeInvitation', token, proof: {} }, '已验证游客')).ok, true);
  const memberBook = `book_${hash('创建人')}_${ledgerId}`;
  await db.collection('aa_data').doc(memberBook).update({ data: { claims: { [hash('已绑定成员')]: { status: 'confirmed', index: 1 } } } });
  await db.collection('aa_data').doc(`invite_activity_${hash('long-lived-activity')}`).update({ data: { verifyUntil: Date.now() - 1 } });
  for (const user of ['已验证游客', '已绑定成员']) {
    assert.equal((await run({ action: 'authorizeInvitation', token }, user)).data.authorized, true);
    assert.equal((await run({ action: 'joinOptions', token }, user)).ok, true);
    assert.equal((await run({ action: 'viewInvitation', token }, user)).ok, user === '已绑定成员');
  }
  assert.equal(verifications, 1);
  assert.equal((await run({ action: 'authorizeInvitation', token }, '从未验证的收件人')).data.authorized, false);
  assert.equal((await run({ action: 'authorizeInvitation', token, proof: {} }, '从未验证的收件人')).diagnosticReason, 'activity-expired');
  assert.equal((await run({ action: 'viewInvitation', token }, '从未验证的收件人')).code, 'PRIVATE');
  await db.collection('aa_data').doc(memberBook).update({ data: { removedVisitors: { [hash('已验证游客')]: true } } });
  assert.equal((await run({ action: 'authorizeInvitation', token }, '已验证游客')).code, 'CLAIM');
  await run({ action: 'delete', ledgerId, revision: 1, requestId: 'delete-long-lived' });
  for (const user of ['已验证游客', '已绑定成员', '创建人']) {
    assert.equal((await run({ action: 'authorizeInvitation', token }, user)).code, 'SHARE');
  }
});

test('私密活动云端复用、到期轮换保留旧卡片验证、删除后不能复活', async () => {
  const db = database();
  let created = 0;
  const handle = createHandler(db, undefined, {
    async create() { created += 1; return { activityId: 'activity-' + created, expiresAt: Date.now() + 3600000, verifyUntil: Date.now() + 120 * 86400000 }; },
    async verify(proof) { return proof.activity; },
  });
  const run = (event, user = '创建人') => handle(event, context(user));
  const ledgerId = 'activity-cache';
  await run({ action: 'save', ledgerId, ledger: ledger(), revision: 0, requestId: 'activity-save' });
  const first = (await run({ action: 'privateShare', ledgerId, revision: 1 })).data;
  const second = (await run({ action: 'privateShare', ledgerId, revision: 1 })).data;
  assert.equal(created, 1);
  assert.equal(first.activityId, second.activityId);
  const ownerHash = require('node:crypto').createHash('sha256').update('创建人').digest('hex');
  const doc = db.collection('aa_data').doc('book_' + ownerHash + '_' + ledgerId);
  const state = (await doc.get()).data;
  await doc.update({ data: { privateActivity: { ...state.privateActivity, expiresAt: 0 } } });
  const rotated = (await run({ action: 'privateShare', ledgerId, revision: 1 })).data;
  assert.equal(created, 2);
  assert.equal(rotated.shareToken, first.shareToken);
  assert.equal((await run({ action: 'authorizeInvitation', token: first.shareToken, proof: { activity: first.activityId } }, '接收者')).ok, true);
  assert.equal((await run({ action: 'revoke', ledgerId, revision: 1 })).code, 'ACTION');
  const next = (await run({ action: 'privateShare', ledgerId, revision: 1 })).data;
  assert.equal(created, 2);
  assert.equal(next.shareToken, first.shareToken);
  assert.equal((await run({ action: 'authorizeInvitation', token: first.shareToken }, '接收者')).data.authorized, true);
  const mismatch = await run({ action: 'authorizeInvitation', token: next.shareToken, proof: { activity: 'unknown-activity' } }, '新接收者');
  assert.equal(mismatch.diagnosticReason, 'activity-record-mismatch');
  await run({ action: 'delete', ledgerId, revision: 1, requestId: 'delete-activity-book' });
  assert.equal((await run({ action: 'authorizeInvitation', token: first.shareToken }, '接收者')).code, 'SHARE');
});

 test('返回列表时保留卡片，刷新失败不隐藏旧列表', async () => {
  let reject;
  const p = page({ showToast() {} }, () => new Promise((resolve, fail) => { reject = fail; }));
  p.setData({ listMode: true, cloudReady: true, books: [{ id: 'existing' }] });
  const pending = p.onShow();
  assert.equal(p.data.loading, false);
  assert.equal(p.data.books[0].id, 'existing');
  reject(new Error('网络断开'));
  await pending;
  assert.equal(p.data.blocked, false);
  assert.equal(p.data.books[0].id, 'existing');
 });

 test('下拉刷新保留账目，更新后保留标签，网络失败不清空页面', async () => {
  let resolve;
  let reject;
  const p = page({ showToast() {}, stopPullDownRefresh() {} }, () => new Promise((done, fail) => { resolve = done; reject = fail; }));
  p.options = { member: 'book-target' };
  p.memberBook = 'book-target';
  p.ledger = ledger();
  p.setData({ readOnly: true, tab: 'settlement' });
  p.render();
  const total = p.data.total;
  const pending = p.onPullDownRefresh();
  assert.equal(p.data.loading, false);
  assert.equal(p.data.ready, true);
  assert.equal(p.data.total, total);
  resolve({ ledger: { ...ledger(), title: '更新后' }, createdAt: Date.now(), identity: { status: 'confirmed' } });
  await pending;
  assert.equal(p.data.title, '更新后');
  assert.equal(p.data.tab, 'settlement');
  const failed = p.onPullDownRefresh();
  reject(new Error('网络断开'));
  await failed;
  assert.equal(p.data.blocked, false);
  assert.equal(p.data.title, '更新后');
 });
