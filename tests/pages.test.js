const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { Script } = require('node:vm');

// 仅模拟平台接口以验证页面逻辑；不替代微信开发者工具和真机测试。
test('家庭批量点选分配保留受邀身份，取消不保存，只读不能调整', async () => {
  let stored;
  const page = loadPage('pages/tools/aa-ledger/index.js', {
    setStorageSync(key, value) { stored = structuredClone(value); },
  });
  const member = (index) => ({ currentTarget: { dataset: { index } } });
  const family = (name) => ({ currentTarget: { dataset: { family: name } } });
  page.setData({ titleInput: '出游' });
  page.onField({ currentTarget: { dataset: { field: 'namesInput' } }, detail: { value: '甲，乙，长辈' } });
  page.onDraftMode({ detail: { value: 'family' } });
  page.onFreeMembers({ detail: { value: ['2'] } });
  page.onSelectFamilyMember(member(1));
  page.onSelectFamilyMember(member(2));
  assert.equal(page.data.selectedCount, 2);
  page.onAddFamily();
  page.onAssignFamily(family('不存在'));
  assert.equal(page.data.selectedCount, 2);
  page.onAssignFamily(family('熊猫队'));
  assert.equal(page.data.selectedCount, 0);
  page.onCreatorSelect({ detail: { value: '0' } }); await page.onCreate();
  assert.deepEqual(stored.familyNames, ['小鹿队', '熊猫队', '熊猫队']);
  assert.deepEqual(stored.freeMembers, [2]);
  page.onConfigure();
  page.onSelectFamilyMember(member(0));
  page.onAssignFamily(family('熊猫队'));
  page.onCancelConfiguration();
  page.onConfigure();
  assert.equal(page.data.familyDraft[0].family, '小鹿队');
  page.onSelectFamilyMember(member(0));
  page.onSelectFamilyMember(member(0));
  assert.equal(page.data.selectedCount, 0);
  page.onSelectFamilyMember(member(0));
  page.onClearFamilySelection();
  assert.equal(page.data.selectedCount, 0);
  page.setData({ readOnly: true });
  page.onSelectFamilyMember(member(0));
  page.onAssignFamily(family('熊猫队'));
  assert.equal(page.data.familyDraft[0].family, '小鹿队');
  assert.equal(page.data.selectedCount, 0);
});

test('结算隐藏双零项但保留已平项，明细含受邀成员且家庭汇总可追溯', async () => {
  const stored = { version: 1, title: '出游', members: ['甲', '乙', '丙', '丁'], settlementMode: 'family', familyNames: ['甲家', '乙家', '丙家', '甲家'], freeMembers: [2], expenses: [
    { id: '1', note: '餐费', cents: 100, payer: 0, participants: [0, 1, 2, 3] },
    { id: '2', note: '门票', cents: 33, payer: 1, participants: [0] },
  ] };
  let copied = '';
  const page = loadPage('pages/tools/aa-ledger/index.js', { getStorageSync: () => stored, setStorageSync() { assert.fail('查看明细不应写入'); }, setClipboardData(options) { copied = options.data; } });
  await page.onLoad();
  assert.equal(page.data.visibleRows.length, 2);
  assert.equal(page.data.visibleRows[0].balance, '0.00');
  page.onExpenseDetail({ currentTarget: { dataset: { id: '1' } } });
  assert.equal(page.data.detail.expenses[0].shares[2].invited, true);
  assert.equal(page.data.detail.expenses[0].shares[2].amount, '0.00');
  assert.deepEqual(page.data.detail.groups.map((group) => group.members.map((item) => item.index)), [[0, 3], [1], [2]]);
  assert.equal(page.data.detail.canEdit, true);
  assert.equal(page.data.detail.canDelete, true);
  page.setData({ readOnly: true, canAddExpense: false, editableExpenseIds: [] });
  page.onExpenseDetail({ currentTarget: { dataset: { id: '1' } } });
  assert.equal(page.data.detail.canEdit, false);
  assert.equal(page.data.detail.canDelete, false);
  page.setData({ canAddExpense: true, editableExpenseIds: ['1'] });
  page.onExpenseDetail({ currentTarget: { dataset: { id: '1' } } });
  assert.equal(page.data.detail.canEdit, true);
  assert.equal(page.data.detail.canDelete, false);
  page.setData({ readOnly: false });
  page.onCloseDetail();
  assert.equal(page.data.detail, null);
  page.onAccountDetail({ currentTarget: { dataset: { index: 0 } } });
  const details = page.data.detail.expenses;
  assert.equal(details.reduce((sum, item) => sum + Math.round(Number(item.share) * 100), 0), 100);
  assert.equal(details.reduce((sum, item) => sum + Math.round(Number(item.paid) * 100), 0), 100);
  page.onCloseDetail();
  page.onCopy();
  assert.ok(!copied.includes('丙家'));
  const personal = loadPage('pages/tools/aa-ledger/index.js', { getStorageSync: () => ({ ...stored, settlementMode: 'personal' }) });
  await personal.onLoad();
  assert.equal(personal.data.visibleRows.length, 3);
  assert.equal(personal.data.visibleRows.some((row) => row.name === '丙'), false);
  personal.onAccountDetail({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(personal.data.detail.expenses[0].shares.length, 0);
  assert.equal(personal.data.detail.expenses[0].paid, '0.33');
});

test('受邀成员设置可取消，失败不覆盖，保存后名单与分摊人数分开展示', async () => {
  let stored = { version: 1, title: '聚餐', members: ['甲', '乙', '长辈'], expenses: [{ id: '1', note: '午餐', cents: 12000, payer: 0, participants: [0, 1, 2] }] };
  let fail = false;
  let copied = '';
  const api = { getStorageSync: () => structuredClone(stored), setStorageSync(key, value) { if (fail) throw new Error('已满'); stored = structuredClone(value); }, setClipboardData(options) { copied = options.data; } };
  const page = loadPage('pages/tools/aa-ledger/index.js', api);
  await page.onLoad();
  page.onConfigure();
  page.onFreeMembers({ detail: { value: ['2'] } });
  page.onCancelConfiguration();
  assert.equal(page.data.rows[2].share, '40.00');
  page.onConfigure();
  page.onFreeMembers({ detail: { value: ['2'] } });
  fail = true;
  await page.onSaveConfiguration();
  assert.equal(page.data.configuring, true);
  assert.equal(stored.freeMembers, undefined);
  fail = false;
  await page.onSaveConfiguration();
  assert.equal(page.data.rows[0].share, '60.00');
  assert.equal(page.data.rows[2].share, '0.00');
  assert.equal(page.data.expenses[0].participants.length, 3);
  assert.equal(page.data.expenses[0].payingCount, 2);
  assert.ok(page.data.expenses[0].people.includes('长辈（受邀）'));
  page.onCopy();
  assert.ok(!copied.includes('受邀'));
  assert.ok(!copied.includes('长辈'));
  const reopened = loadPage('pages/tools/aa-ledger/index.js', api);
  await reopened.onLoad();
  assert.equal(reopened.data.rows[2].share, '0.00');
  page.onAdd({ currentTarget: { dataset: {} } });
  page.setData({ note: '门票', amount: '30', payer: 2 });
  page.onParticipants({ detail: { value: ['2'] } });
  await page.onSave();
  assert.match(page.data.error, /只有受邀成员/);
  assert.equal(stored.expenses.length, 1);
  assert.equal(page.data.editing, true);
  page.onParticipants({ detail: { value: ['1', '2'] } });
  await page.onSave();
  assert.equal(stored.expenses.length, 2);
  assert.equal(page.data.rows[1].share, '90.00');
  assert.equal(page.data.rows[2].paid, '30.00');
  page.onConfigure();
  page.onFreeMembers({ detail: { value: ['1', '2'] } });
  await page.onSaveConfiguration();
  assert.match(page.data.error, /门票.*只有受邀成员/);
  assert.deepEqual(stored.freeMembers, [2]);
});

test('建账时受邀设置跟随姓名，名单重排后仍属于同一成员', async () => {
  const page = loadPage('pages/tools/aa-ledger/index.js', { setStorageSync() {} });
  page.setData({ titleInput: '聚餐' });
  const names = (value) => page.onField({ currentTarget: { dataset: { field: 'namesInput' } }, detail: { value } });
  names('甲，长辈');
  page.onFreeMembers({ detail: { value: ['1'] } });
  names('长辈，甲');
  assert.equal(page.data.familyDraft[0].free, true);
  page.onCreatorSelect({ detail: { value: '0' } }); await page.onCreate();
  assert.equal(page.data.ready, true);
  assert.equal(page.ledger.freeMembers[0], 0);
});

test('已有AA账本切换家庭结算可取消，保存失败保留原模式，复制与重载使用家庭名称', async () => {
  let stored = { version: 1, title: '家庭出游', members: ['甲', '乙', '丙'], expenses: [{ id: '1', note: '晚餐', cents: 9000, payer: 0, participants: [0, 1, 2] }] };
  let fail = false;
  let copied = '';
  const api = { getStorageSync: () => structuredClone(stored), setStorageSync(key, value) { if (fail) throw new Error('已满'); stored = structuredClone(value); }, setClipboardData(options) { copied = options.data; } };
  const page = loadPage('pages/tools/aa-ledger/index.js', api);
  await page.onLoad();
  page.onConfigure();
  page.onDraftMode({ detail: { value: 'family' } });
  page.onCancelConfiguration();
  assert.equal(page.data.settlementMode, 'personal');
  page.onConfigure();
  page.onDraftMode({ detail: { value: 'family' } });
  assert.equal(page.data.familyDraft[0].family, '小鹿队');
  ['甲家', '甲家', '丙家'].forEach((value, index) => page.onFamilyInput({ currentTarget: { dataset: { index } }, detail: { value } }));
  fail = true;
  await page.onSaveConfiguration();
  assert.equal(page.data.settlementMode, 'personal');
  assert.equal(page.data.configuring, true);
  fail = false;
  await page.onSaveConfiguration();
  assert.equal(page.data.settlementMode, 'family');
  assert.equal(page.data.rows[0].share, '60.00');
  assert.equal(page.data.transfers[0].from, '丙');
  assert.equal(page.data.transfers[0].to, '甲');
  assert.equal(page.data.transfers[0].amount, '30.00');
  assert.equal(page.ledger.expenses[0].id, '1');
  page.onCopy();
  assert.ok(copied.includes('丙 → 甲：¥30.00'));
  const reopened = loadPage('pages/tools/aa-ledger/index.js', api);
  await reopened.onLoad();
  assert.equal(reopened.data.settlementMode, 'family');
  assert.equal(reopened.data.rows[0].people, '甲、乙');
});

test('建账时可选择家庭AA，修改成员名单保留同名成员的家庭归属', async () => {
  const page = loadPage('pages/tools/aa-ledger/index.js', { setStorageSync() {} });
  page.setData({ titleInput: '家庭账本' });
  page.onField({ currentTarget: { dataset: { field: 'namesInput' } }, detail: { value: '甲，乙' } });
  page.onDraftMode({ detail: { value: 'family' } });
  page.onFamilyInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '甲家' } });
  page.onField({ currentTarget: { dataset: { field: 'namesInput' } }, detail: { value: '乙，甲' } });
  assert.equal(page.data.familyDraft[1].family, '甲家');
  page.onFamilyInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '乙家' } });
  page.onCreatorSelect({ detail: { value: '0' } }); await page.onCreate();
  assert.equal(page.data.ready, true);
  assert.equal(page.data.settlementMode, 'family');
  assert.equal(page.data.rows[0].name, '乙家');
});

test('工具排序保存后首页立即采用，搜索清空保持顺序，写入失败保留原位置', () => {
  let saved;
  let fail = false;
  const page = loadPage('pages/tool-order/index.js', {
    getStorageSync: () => saved,
    setStorageSync(key, value) { if (fail) throw new Error('空间不足'); saved = value; },
  });
  page.onLoad();
  const first = page.data.items[0].id;
  const move = { currentTarget: { dataset: { id: first, offset: 1 } } };
  page.onMove(move);
  assert.equal(saved[1], first);
  const before = JSON.stringify(page.data.items);
  fail = true;
  page.onMove(move);
  assert.equal(JSON.stringify(page.data.items), before);
  assert.ok(page.data.error);
  const home = loadPage('pages/index/index.js', { getStorageSync: () => saved });
  home.onShow();
  assert.equal(home.data.visibleTools[1].id, first);
  home.onSearchInput({ detail: { value: '日期' } });
  assert.equal(home.data.visibleTools[0].id, 'date-calculator');
  home.onClearSearch();
  assert.equal(home.data.visibleTools[1].id, first);
});

test('恢复默认顺序需要确认且仅移除排序配置，读取失败禁止修改', () => {
  let confirm = false;
  const removed = [];
  const page = loadPage('pages/tool-order/index.js', {
    getStorageSync: () => ['text-counter'],
    removeStorageSync: (key) => removed.push(key),
    showModal: (options) => options.success({ confirm }),
  });
  page.onLoad();
  page.onReset();
  assert.equal(removed.length, 0);
  confirm = true;
  page.onReset();
  assert.deepEqual(removed, ['few-tools:tool-order:v1']);
  assert.equal(page.data.items[0].id, 'aa-ledger');
  const failed = loadPage('pages/tool-order/index.js', {
    getStorageSync() { throw new Error('读取失败'); },
    setStorageSync() { assert.fail('不应覆盖未读取的配置'); },
  });
  failed.onLoad();
  failed.onMove({ currentTarget: { dataset: { id: 'text-counter', offset: 1 } } });
  assert.equal(failed.data.ready, false);
});

test('设置页说明离线记账和联网选图，清空工具记录不会删除本地账本', () => {
  const removed = [];
  const page = loadPage('pages/settings/index.js', {
    getStorageInfoSync: () => ({ keys: ['few-tools:aa-local:v1:local-trip'], currentSize: 1, limitSize: 10240 }),
    removeStorageSync: key => removed.push(key),
    showModal(options) { options.success({ confirm: true }); options.complete(); },
    showToast() {},
  });
  const ledger = page.data.networks.find(item => item.id === 'aa-ledger');
  const image = page.data.networks.find(item => item.id === 'image-compressor');
  assert.match(ledger.status, /离线/);
  assert.match(ledger.detail, /云端模式.*本地模式/);
  assert.match(image.status, /联网/);
  page.refreshStorage();
  page.onClear({ currentTarget: { dataset: { id: 'all' } } });
  assert.deepEqual(removed, ['few-tools:big-two:v1', 'few-tools:tool-order:v1']);
  assert.equal(page.data.otherCount, 1);
});

test('设置页清理需确认，取消不删除，确认只删目标记录', () => {
  let confirm = false;
  const removed = [];
  const key = 'few-tools:big-two:v1';
  const page = loadPage('pages/settings/index.js', {
    getStorageInfoSync: () => ({ keys: removed.length ? [] : [key], currentSize: removed.length ? 0 : 1, limitSize: 10240 }),
    getStorageSync: () => ({ data: 1 }),
    getAccountInfoSync: () => ({ miniProgram: { version: '1.2.3', envVersion: 'release' } }),
    removeStorageSync: (value) => removed.push(value),
    showModal(options) { options.success({ confirm }); options.complete(); },
    showToast() {},
  });
  page.onLoad();
  page.onShow();
  assert.equal(page.data.version, '1.2.3');
  assert.equal(page.data.storageReady, true);
  const event = { currentTarget: { dataset: { id: 'big-two' } } };
  page.onClear(event);
  assert.equal(removed.length, 0);
  assert.equal(page.data.busy, false);
  confirm = true;
  page.onClear(event);
  assert.deepEqual(removed, [key]);
  assert.equal(page.data.records[0].present, false);
  assert.equal(page.data.busy, false);
});

test('备案查询页面只使用固定官方地址，网页失败可复制网址', () => {
  let copied;
  const page = loadPage('pages/filing/index.js', { setClipboardData: (options) => { copied = options.data; } });
  assert.equal(page.data.url, 'https://beian.miit.gov.cn/');
  page.onError();
  assert.equal(page.data.failed, true);
  page.onCopy();
  assert.equal(copied, 'https://beian.miit.gov.cn/');
});
test('水印独立使用原尺寸PNG，切换模式清除旧结果且压缩不带水印', async () => {
  const exports = [];
  let watermarks = 0;
  let backgrounds = 0;
  const context = { save() {}, restore() {}, measureText: () => ({ width: 100 }), strokeText() {}, fillText() { watermarks += 1; }, fillRect() { backgrounds += 1; }, drawImage() {} };
  const page = loadPage('pages/tools/image-compressor/index.js', {
    canvasToTempFilePath(options) { exports.push(options); options.success({ tempFilePath: 'result.png' }); },
    getFileSystemManager: () => ({ getFileInfo: (options) => options.success({ size: 500 }) }),
  });
  page.reviewImage = async () => {};
  page.onLoad();
  page.canvasNode = async () => ({ createImage: () => ({ width: 3000, height: 2000, set src(value) { this.onload(); } }), getContext: () => context });
  page.reviewImage = async () => {};
  page.originalBytes = 1000;
  page.setData({ source: 'sample.png', watermarkPosition: 0 });
  page.onMode({ currentTarget: { dataset: { mode: 'watermark' } } });
  await page.onCompress();
  assert.equal(exports.length, 0);
  assert.ok(page.data.error);
  page.onWatermark({ currentTarget: { dataset: { field: 'watermarkText' } }, detail: { value: '测试' } });
  await page.onCompress();
  assert.equal(exports[0].fileType, 'png');
  assert.equal(exports[0].destWidth, 3000);
  assert.equal(exports[0].destHeight, 2000);
  assert.equal(backgrounds, 0);
  assert.equal(watermarks, 1);
  page.onMode({ currentTarget: { dataset: { mode: 'compress' } } });
  assert.equal(page.data.result, '');
  await page.onCompress();
  assert.equal(exports[1].fileType, 'jpg');
  assert.equal(exports[1].destWidth, 3000);
  assert.equal(watermarks, 1);
  assert.equal(backgrounds, 7);
});
test('随机和日期修改输入后清除旧结果，计算错误不展示旧值', () => {
  const random = loadPage('pages/tools/random-choice/index.js');
  random.onExample();
  random.onDecide();
  assert.equal(random.data.results[0].items.length, 1);
  random.onInput({ currentTarget: { dataset: { field: 'count' } }, detail: { value: '99' } });
  assert.equal(random.data.results.length, 0);
  random.onDecide();
  assert.ok(random.data.error);
  const dates = loadPage('pages/tools/date-calculator/index.js');
  dates.onLoad();
  dates.setData({ start: '2024-02-28', end: '2024-03-01' });
  dates.calculate();
  assert.equal(dates.data.result, '2 天');
  dates.onMode({ currentTarget: { dataset: { mode: 'shift' } } });
  dates.onCount({ detail: { value: '' } });
  assert.equal(dates.data.result, '');
  assert.ok(dates.data.error);
});

test('图片处理使用白底和指定尺寸，失败释放忙碌状态且保存失败保留结果', async () => {
  let exported;
  let filled = false;
  let failExport = false;
  const canvas = {
    createImage() { return { width: 4000, height: 3000, set src(value) { this.onload(); } }; },
    getContext: () => ({ fillRect() { filled = true; }, drawImage() {} }),
  };
  const page = loadPage('pages/tools/image-compressor/index.js', {
    canvasToTempFilePath(options) { exported = options; if (failExport) options.fail({ errMsg: 'export failed' }); else options.success({ tempFilePath: 'compressed.jpg' }); },
    getFileSystemManager: () => ({ getFileInfo: (options) => options.success({ size: 500 }) }),
    saveImageToPhotosAlbum: (options) => options.fail({ errMsg: 'auth deny' }),
  });
  page.canvasNode = async () => canvas;
  page.reviewImage = async () => {};
  page.originalBytes = 1000;
  page.setData({ source: 'original.jpg' });
  await page.onCompress();
  assert.equal(filled, true);
  assert.equal(exported.fileType, 'jpg');
  assert.ok(exported.quality > 0.9);
  assert.equal(exported.destWidth, 4000);
  assert.equal(exported.destHeight, 3000);
  assert.equal(page.data.comparison, '比原图减小 50.0%');
  await page.onSave();
  assert.equal(page.data.needPermission, true);
  assert.equal(page.data.result, 'compressed.jpg');
  assert.equal(page.data.busy, false);
  failExport = true;
  await page.onCompress();
  assert.equal(page.data.result, '');
  assert.equal(page.data.busy, false);
  assert.ok(page.data.error);
});

test('重新选图清空旧图，取消及超限不展示图片', async () => {
  let cancel = true;
  const page = loadPage('pages/tools/image-compressor/index.js', {
    chooseMedia(options) { if (cancel) options.fail({ errMsg: 'chooseMedia:fail cancel' }); else options.success({ tempFiles: [{ size: 21 * 1024 * 1024 }] }); },
  });
  page.setData({ source: 'previous.jpg' });
  await page.onChoose();
  assert.equal(page.data.source, '');
  assert.equal(page.data.error, '');
  cancel = false;
  await page.onChoose();
  assert.ok(page.data.error.includes('20 MB'));
  assert.equal(page.data.busy, false);
});

test('压缩模式互斥保留各自参数，切换及清空不沿用旧结果', () => {
  const page = loadPage('pages/tools/image-compressor/index.js');
  page.onLoad();
  page.originalBytes = 1024 * 1000;
  page.setData({ result: 'old' });
  page.onCompression({ currentTarget: { dataset: { field: 'ratio', value: 25 } } });
  assert.equal(page.data.targetKB, '');
  page.onCompressionMode({ currentTarget: { dataset: { mode: 'size' } } });
  assert.equal(page.data.result, '');
  page.onCompression({ currentTarget: { dataset: { field: 'targetKB' } }, detail: { value: '500' } });
  assert.equal(page.data.ratio, 25);
  page.onCompression({ currentTarget: { dataset: { field: 'targetKB' } }, detail: { value: '' } });
  assert.equal(page.data.targetKB, '');
  page.onMode({ currentTarget: { dataset: { mode: 'crop' } } });
  assert.equal(page.data.mode, 'compress');
});

test('水印处理中修改参数使旧结果失效，离开页面取消自动预览', async () => {
  let release;
  const page = loadPage('pages/tools/image-compressor/index.js', {
    canvasToTempFilePath(options) { release = () => options.success({ tempFilePath: 'old.png' }); },
    getFileSystemManager: () => ({ getFileInfo: (options) => options.success({ size: 100 }) }),
  });
  page.onLoad();
  page.setData({ mode: 'watermark', source: 'image', watermarkPosition: 0, watermarkText: '旧文字' });
  page.canvasNode = async () => ({ createImage: () => ({ width: 100, height: 100, set src(value) { this.onload(); } }), getContext: () => ({ save() {}, restore() {}, measureText: () => ({ width: 10 }), drawImage() {}, strokeText() {}, fillText() {} }) });
  page.reviewImage = async () => { assert.fail('处理结果无需重复审核'); };
  const processing = page.onCompress();
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  page.onWatermark({ currentTarget: { dataset: { field: 'watermarkText' } }, detail: { value: '新文字' } });
  assert.equal(page.data.watermarkText, '新文字');
  release();
  await processing;
  assert.equal(page.data.result, '');
  page.onUnload();
});

test('AA账本写入失败保留表单，恢复和修改删除重算正确', async () => {
  let stored = '';
  let fail = false;
  let confirm = false;
  const api = {
    getStorageSync: () => structuredClone(stored),
    setStorageSync(key, value) { if (fail) throw new Error('空间不足'); stored = structuredClone(value); },
    showModal: (options) => options.success({ confirm }),
  };
  const page = loadPage('pages/tools/aa-ledger/index.js', api);
  await page.onLoad();
  page.setData({ titleInput: '周末', namesInput: '甲，乙，丙' });
  page.onCreatorSelect({ detail: { value: '0' } }); await page.onCreate();
  page.onAdd({ currentTarget: { dataset: {} } });
  page.setData({ note: '午餐', amount: '90' });
  page.onPayer({ detail: { value: '0' } });
  fail = true;
  await page.onSave();
  assert.equal(page.data.editing, true);
  assert.equal(page.data.expenses.length, 0);
  fail = false;
  await page.onSave();
  assert.equal(page.data.total, '90.00');
  const other = loadPage('pages/tools/aa-ledger/index.js', api);
  await other.onLoad();
  assert.equal(other.data.total, '90.00');
  const event = { currentTarget: { dataset: { id: other.data.expenses[0].id } } };
  other.onAdd(event);
  other.setData({ amount: '60' });
  await other.onSave();
  assert.equal(other.data.total, '60.00');
  await other.onDelete(event);
  assert.equal(other.data.expenses.length, 1);
  confirm = true;
  await other.onDelete(event);
  assert.equal(other.data.total, '0.00');
});
function loadDefinition(relativePath, registration, wx = {}) {
  const filename = path.resolve(__dirname, '../miniprogram', relativePath);
  let definition;
  new Script(fs.readFileSync(filename, 'utf8'), { filename }).runInNewContext({
    [registration](value) {
      definition = value;
    },
    require: createRequire(filename),
    setTimeout, clearTimeout,
    wx,
  });
  return definition;
}

function loadPage(relativePath, wx) {
  const page = loadDefinition(relativePath, 'Page', wx);
  page.data = structuredClone(page.data);
  page.setData = (value) => Object.assign(page.data, value);
  if (relativePath === 'pages/tools/aa-ledger/index.js') {
    // 既有页面行为测试使用仓库替身；这些存储 mock 仅充当测试云端。
    const originalLoad = page.onLoad;
    page.onLoad = (options = { id: 'legacy' }) => originalLoad.call(page, options);
    const api = wx || {};
    let revision = 0;
    page.revision = 0;
    page.data.cloudReady = true;
    page.cloudRequest = async (action, payload) => {
      if (action === 'load') return { ledger: api.getStorageSync ? api.getStorageSync() || null : null, revision, shareToken: '' };
      if (action === 'save') {
        if (api.setStorageSync) api.setStorageSync('test-cloud', payload.ledger);
        revision += 1;
        return { ledger: payload.ledger, revision, shareToken: '' };
      }
      throw new Error('未模拟云操作');
    };
  }
  return page;
}

test('卡片选择事件能打开注册工具，失败时给出提示', () => {
  const navigations = [];
  const messages = [];
  const page = loadPage('pages/index/index.js', {
    navigateTo: (options) => navigations.push(options),
    showToast: (options) => messages.push(options),
  });
  const card = loadDefinition('components/tool-card/index.js', 'Component');
  card.methods.onTap.call({
    properties: { tool: page.data.visibleTools.find((tool) => tool.id === 'text-counter') },
    triggerEvent(name, detail) {
      assert.equal(name, 'select');
      page.onToolSelect({ detail });
    },
  });
  assert.equal(navigations.length, 1);
  assert.equal(navigations[0].url, '/pages/tools/text-counter/index');
  navigations[0].fail();
  assert.equal(messages[0].title, '打开失败，请重试');
  page.onToolSelect({ detail: { id: 'not-registered' } });
  assert.equal(navigations.length, 1);
});

test('AA新增支出默认不选垫付人，时间默认现在，编辑保留时间且排序不影响结算', async () => {
  const page = loadPage('pages/tools/aa-ledger/index.js', { getStorageSync: () => '', setStorageSync() {} });
  page.setData({ titleInput: '测试', namesInput: '甲，乙' });
  page.onCreatorSelect({ detail: { value: '0' } }); await page.onCreate();
  page.onAdd({ currentTarget: { dataset: {} } });
  assert.equal(page.data.payer, -1);
  assert.match(page.data.paymentDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(page.data.paymentTime, /^\d{2}:\d{2}$/);
  page.setData({ note: '晚餐', amount: '20' });
  await page.onSave();
  assert.equal(page.ledger.expenses.length, 0);
  assert.equal(page.data.error, '请选择垫付人');
  page.onPayer({ detail: { value: '1' } });
  page.setData({ paymentDate: '2024-02-29', paymentTime: '18:30' });
  await page.onSave();
  const id = page.ledger.expenses[0].id;
  const paidAt = page.ledger.expenses[0].paidAt;
  page.onAdd({ currentTarget: { dataset: { id } } });
  assert.equal(page.data.paymentTime, '18:30');
  assert.equal(page.data.payer, 1);
  page.setData({ note: '晚饭' });
  await page.onSave();
  assert.equal(page.ledger.expenses[0].paidAt, paidAt);
  const totals = JSON.stringify(page.data.rows);
  page.render();
  assert.equal(JSON.stringify(page.data.rows), totals);
  page.onAdd({ currentTarget: { dataset: {} } });
  assert.equal(page.data.payer, -1);
});

test('搜索无结果后可清空并恢复工具列表', () => {
  const page = loadPage('pages/index/index.js');
  page.onSearchInput({ detail: { value: '不存在的工具' } });
  assert.equal(page.data.visibleTools.length, 0);
  page.onClearSearch();
  assert.equal(page.data.keyword, '');
  assert.equal(page.data.visibleTools.length, 6);
});

test('输入、复制和清空保持文本与统计一致', () => {
  const copies = [];
  const messages = [];
  const page = loadPage('pages/tools/text-counter/index.js', {
    setClipboardData: (options) => copies.push(options),
    showToast: (options) => messages.push(options),
  });
  page.onTextInput({ detail: { value: 'Hi 中文' } });
  assert.equal(page.data.text, 'Hi 中文');
  assert.equal(page.data.stats.characters, 5);
  page.onCopy();
  assert.equal(copies[0].data, '字符数：5\n去空白字符数：4\n英文单词：1\n行数：1');
  copies[0].fail();
  assert.equal(messages[0].title, '复制失败，请重试');
  page.onClear();
  assert.equal(page.data.text, '');
  assert.equal(page.data.stats.characters, 0);
  assert.equal(page.data.stats.lines, 0);
  page.onCopy();
  assert.equal(copies.length, 1);
});

test('失效页面回到首页', () => {
  let destination;
  const app = loadDefinition('app.js', 'App', {
    reLaunch(options) {
      destination = options.url;
    },
  });
  app.onPageNotFound();
  assert.equal(destination, '/pages/index/index');
});

test('记分保存失败保留输入，结算后可重新加载历史，历史昵称不随当前修改', () => {
  let stored = '';
  let fail = false;
  const api = {
    getStorageSync: () => structuredClone(stored),
    setStorageSync(key, value) {
      if (fail) throw new Error('存储已满');
      stored = structuredClone(value);
    },
    showToast() {},
    showModal: (options) => options.success({ confirm: true, content: '新' }),
  };
  const page = loadPage('pages/tools/big-two/index.js', api);
  page.onLoad();
  page.onOpenRound();
  ['0', '2', '4', '6'].forEach((value, index) => page.onInput({ currentTarget: { dataset: { index } }, detail: { value } }));
  fail = true;
  page.onSaveRound();
  assert.equal(page.data.rounds.length, 0);
  assert.equal(page.data.editing, true);
  fail = false;
  page.onSaveRound();
  assert.equal(page.data.rounds.length, 1);
  assert.deepEqual(Array.from(page.data.rows, (row) => row.score), [12, 4, -4, -12]);
  page.onPreview();
  fail = true;
  page.onArchive();
  assert.equal(page.data.preview, true);
  assert.equal(page.data.rounds.length, 1);
  fail = false;
  page.onArchive();
  assert.equal(page.data.history.length, 1);
  assert.equal(page.data.rounds.length, 0);
  page.onArchive();
  assert.equal(page.data.history.length, 1);
  const restored = loadPage('pages/tools/big-two/index.js', api);
  restored.onLoad();
  assert.equal(restored.data.history.length, 1);
  restored.onEditPlayers();
  restored.onPlayerInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '新' } });
  restored.onSavePlayers();
  assert.equal(restored.data.players[0], '新');
  assert.equal(restored.data.history[0].rows[0].name, '1');
});

test('损坏的本地记分记录不会被默认数据覆盖', () => {
  let writes = 0;
  const page = loadPage('pages/tools/big-two/index.js', {
    getStorageSync: () => ({ version: 1, players: [] }),
    setStorageSync: () => { writes += 1; },
  });
  page.onLoad();
  assert.equal(page.data.blocked, true);
  assert.equal(writes, 0);
});

test('历史详情按所选对局显示，关闭及无效入口不写入或删除记录', () => {
  const { createState, archiveSession } = require('../miniprogram/utils/big-two');
  let state = archiveSession({ ...createState(), rounds: [[0, 1, 2, 3]] }, 1000);
  state = archiveSession({ ...state, players: ['甲', '乙', '丙', '丁'], rounds: [[4, 0, 5, 6], [7, 8, 0, 9]] }, 2000);
  const page = loadPage('pages/tools/big-two/index.js', {
    getStorageSync: () => structuredClone(state),
    setStorageSync() { assert.fail('查看详情不应写入记录'); },
    showModal() { assert.fail('查看详情不应触发删除确认'); },
  });
  page.onLoad();
  page.onDetails({ currentTarget: { dataset: { id: state.history[1].id } } });
  assert.equal(page.data.detailSession.count, 1);
  assert.equal(page.data.detailSession.rows[0].avatar, '1');
  assert.deepEqual(Array.from(page.data.detailSession.rounds[0].counts), [0, 1, 2, 3]);
  page.onCancel();
  assert.equal(page.data.detailSession, null);
  page.onDetails({ currentTarget: { dataset: { id: 'missing' } } });
  assert.equal(page.data.detailSession, null);
  page.onDetails({ currentTarget: { dataset: { id: state.history[0].id } } });
  assert.equal(page.data.detailSession.count, 2);
  assert.equal(page.data.detailSession.rows[0].avatar, '甲');
  assert.equal(page.data.history.length, 2);
});

test('玩家编辑取消和保存失败不改变分数，三人输入保存后关闭弹窗', () => {
  let fail = false;
  let hidden = 0;
  const page = loadPage('pages/tools/big-two/index.js', {
    getStorageSync: () => '',
    setStorageSync() { if (fail) throw new Error('空间不足'); },
    hideKeyboard() { hidden += 1; },
  });
  page.onLoad();
  page.onOpenRound();
  page.setData({ form: ['2', '', '4', '6'] });
  page.onSaveRound();
  assert.equal(page.data.editing, false);
  assert.deepEqual(Array.from(page.state.rounds[0]), [2, 0, 4, 6]);
  assert.equal(hidden, 1);
  page.onEditPlayers();
  page.onMovePlayer({ currentTarget: { dataset: { index: 0, offset: 1 } } });
  page.onCancel();
  assert.equal(page.state.players[0], '1');
  page.onEditPlayers();
  page.onMovePlayer({ currentTarget: { dataset: { index: 0, offset: 1 } } });
  fail = true;
  page.onSavePlayers();
  assert.equal(page.data.managing, true);
  assert.equal(page.state.players[0], '1');
  assert.deepEqual(Array.from(page.state.rounds[0]), [2, 0, 4, 6]);
  fail = false;
  page.onSavePlayers();
  assert.equal(page.data.managing, false);
  assert.equal(page.state.players[0], '2');
  assert.deepEqual(Array.from(page.state.rounds[0]), [0, 2, 4, 6]);
});

test('撤销与删除遵守取消确认，删除历史不影响当前轮次', () => {
  let confirm = false;
  const page = loadPage('pages/tools/big-two/index.js', {
    getStorageSync: () => '',
    setStorageSync() {},
    showToast() {},
    showModal: (options) => options.success({ confirm }),
  });
  page.onLoad();
  page.setData({ form: ['0', '1', '2', '3'] });
  page.onSaveRound();
  page.onUndo();
  assert.equal(page.data.rounds.length, 1);
  confirm = true;
  page.onUndo();
  assert.equal(page.data.rounds.length, 0);
  page.setData({ form: ['0', '1', '2', '3'] });
  page.onSaveRound();
  page.onArchive();
  page.setData({ form: ['1', '0', '2', '3'] });
  page.onSaveRound();
  const event = { currentTarget: { dataset: { id: page.data.history[0].id } } };
  confirm = false;
  page.onDelete(event);
  assert.equal(page.data.history.length, 1);
  confirm = true;
  page.onDelete(event);
  assert.equal(page.data.history.length, 0);
  assert.equal(page.data.rounds.length, 1);
  page.onArchive();
  page.onDelete({ currentTarget: { dataset: {} } });
  assert.equal(page.data.history.length, 0);
});


test('逐项建账先选家庭再填成员，负责人跟随单选保存，转账使用负责人姓名', async () => {
  let stored;
  const p = loadPage('pages/tools/aa-ledger/index.js', { setStorageSync(key, value) { stored = structuredClone(value); } });
  p.setData({ titleInput: '旅行' });
  p.onDraftMode({ detail: { value: 'family' } });
  const add = (family) => p.onAddDraftMember({ currentTarget: { dataset: { family } } });
  const name = (index, value) => p.onDraftName({ currentTarget: { dataset: { index } }, detail: { value } });
  add('家庭1'); name(0, '甲');
  add('家庭1'); name(1, '乙');
  p.onAddFamily(); add('家庭2'); name(2, '丙');
  p.onRepresentative({ detail: { value: '1' } });
  p.onCreatorSelect({ detail: { value: '0' } }); await p.onCreate();
  assert.deepEqual(stored.familyRepresentatives, [1, 2]);
  p.ledger.expenses = [{ id: 'test', note: '晚餐', cents: 9000, payer: 0, participants: [0, 1, 2] }];
  p.render();
  assert.equal(p.data.transfers[0].from, '丙');
  assert.equal(p.data.transfers[0].to, '乙');
  assert.equal(p.data.transfers[0].amount, '30.00');
});


test('图片审核服务失败清空原图和旧结果，不能预览或保存', async () => {
  let saved = 0;
  const ctx = { fillRect() {}, drawImage() {} };
  const canvas = { getContext() { return ctx; }, createImage() { return { width: 100, height: 100, set src(value) { this.onload(); } }; } };
  const page = loadPage('pages/tools/image-compressor/index.js', {
    canvasToTempFilePath(options) { options.success({ tempFilePath: 'audit.jpg' }); },
    getFileSystemManager() { return { readFile(options) { options.success({ data: '/9j/AA==' }); } }; },
    cloud: { init() {}, async callFunction() { throw new Error('offline'); } },
    previewImage() { assert.fail('审核失败不能预览'); },
    saveImageToPhotosAlbum() { saved += 1; },
  });
  page.canvasNode = async () => canvas;
  page.setData({ source: 'original', result: 'old-result', cropView: {} });
  await assert.rejects(page.reviewImage('original'));
  assert.equal(page.data.source, '');
  assert.equal(page.data.result, '');
  assert.equal(page.data.cropView, null);
  page.onPreview();
  await page.onSave();
  assert.equal(saved, 0);
});


test('目标大小等于或超过原图及百分百比例均不允许生成', async () => {
  const page = loadPage('pages/tools/image-compressor/index.js');
  page.onLoad();
  page.originalBytes = 100 * 1024;
  page.setData({ source: 'original.jpg' });
  let canvasCalls = 0;
  page.canvasNode = async () => { canvasCalls += 1; throw new Error('不应开始处理'); };
  page.onCompressionMode({ currentTarget: { dataset: { mode: 'size' } } });
  for (const value of ['100', '101', '0', '']) {
    page.onCompression({ currentTarget: { dataset: { field: 'targetKB' } }, detail: { value } });
    await page.onCompress();
    assert.match(page.data.error, /目标大小/);
    assert.equal(page.data.result, '');
  }
  page.onCompressionMode({ currentTarget: { dataset: { mode: 'ratio' } } });
  page.onCompression({ currentTarget: { dataset: { field: 'ratio' } }, detail: { value: '100' } });
  await page.onCompress();
  assert.match(page.data.error, /比例/);
  assert.equal(canvasCalls, 0);
  assert.deepEqual(Array.from(page.data.targetPresets), [100, 200, 500, 1024]);
  page.originalBytes = 1000;
  page.onCompression({ currentTarget: { dataset: { field: 'ratio' } }, detail: { value: '50' } });
  assert.ok(page.data.targetKB * 1024 < 1000);
  page.onUnload();
});


test('比例滑块连续变化自动合并处理，切换大小模式不覆盖比例', async () => {
  const page = loadPage('pages/tools/image-compressor/index.js');
  page.onLoad();
  page.originalBytes = 1024 * 1000;
  page.setData({ source: 'original.jpg' });
  let calls = 0;
  page.onCompress = async () => { calls += 1; };
  for (const value of [30, 40, 60]) page.onCompression({ currentTarget: { dataset: { field: 'ratio' } }, detail: { value } });
  assert.equal(page.data.targetKB, '');
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(calls, 1);
  page.setData({ busy: true });
  page.onCompressionMode({ currentTarget: { dataset: { mode: 'size' } } });
  page.onCompression({ currentTarget: { dataset: { field: 'targetKB', value: 200 } } });
  assert.equal(page.data.ratio, 60);
  assert.equal(page.data.targetKB, 200);
  page.onUnload();
});


test('每次选图仅检查一次，压缩、水印和保存均不重复检查', async () => {
  let reviews = 0;
  const page = loadPage('pages/tools/image-compressor/index.js', {
    chooseMedia(options) { options.success({ tempFiles: [{ tempFilePath: 'original.jpg', size: 102400 }] }); },
    getImageInfo(options) { options.success({ type: 'jpeg', width: 100, height: 100 }); },
    canvasToTempFilePath(options) { options.success({ tempFilePath: 'output.jpg' }); },
    getFileSystemManager: () => ({ getFileInfo: (options) => options.success({ size: 100 }) }),
    saveImageToPhotosAlbum(options) { options.success({}); },
    showToast() {},
  });
  page.onLoad();
  page.ensureProfilePrivacy = async () => true;
  page.reviewImage = async () => { reviews += 1; };
  page.canvasNode = async () => ({ createImage: () => ({ width: 100, height: 100, set src(value) { this.onload(); } }), getContext: () => ({ save() {}, restore() {}, measureText: () => ({ width: 10 }), fillRect() {}, drawImage() {}, strokeText() {}, fillText() {} }) });
  await page.onChoose();
  assert.equal(reviews, 1);
  await page.onCompress();
  page.onMode({ currentTarget: { dataset: { mode: 'watermark' } } });
  page.setData({ watermarkPosition: 0, watermarkText: '测试' });
  await page.onCompress();
  await page.onSave();
  assert.equal(reviews, 1);
  await page.onChoose();
  assert.equal(reviews, 2);
  page.onUnload();
});
