const test = require('node:test');
const assert = require('node:assert/strict');
const { profileMethods } = require('../miniprogram/utils/user-profile');

test('资料卡点击才编辑，取消丢弃草稿且保存中不能关闭', () => {
  const p = { ...profileMethods({}), data: { profile: { nickname: '小林', avatar: 'old' } }, setData(value) { Object.assign(this.data, value); } };
  p.onProfileOpen();
  assert.equal(p.data.profileEditing, true);
  assert.equal(p.data.nicknameInput, '小林');
  p.onProfileNickname({ detail: { value: '草稿' } });
  p.onProfileAvatar({ detail: { avatarUrl: 'draft' } });
  p.setData({ profileSaving: true });
  p.onProfileClose();
  assert.equal(p.data.profileEditing, true);
  p.setData({ profileSaving: false });
  p.onProfileClose();
  assert.equal(p.data.profileEditing, false);
  assert.equal(p.data.nicknameInput, '小林');
  assert.equal(p.data.avatarDraft, '');
  assert.equal(p.data.profile.avatar, 'old');
});

test('资料保存失败保留头像和昵称，成功才替换展示，拒绝不合规昵称', async () => {
  const calls = [];
  let fail = true;
  const api = {
    cloud: { init() {}, async callFunction({ data }) {
      calls.push(data);
      return { result: fail ? { ok: false, message: '稍后重试' } : { ok: true, data: { nickname: data.nickname, avatar: 'https://avatar.test/new' } } };
    } },
    async compressImage() { return { tempFilePath: 'compressed' }; },
    getFileSystemManager() { return { readFile({ success }) { success({ data: 'aW1hZ2U=' }); } }; },
    showToast() {},
  };
  const p = { ...profileMethods(api), data: { profile: {}, nicknameInput: '', nicknameValid: true }, setData(value) { Object.assign(this.data, value); } };
  p.onProfileAvatar({ detail: { avatarUrl: 'chosen' } });
  p.onProfileNickname({ detail: { value: '小林' } });
  p.onNicknameReview({ detail: { pass: false } });
  await p.onProfileSave();
  assert.equal(calls.length, 0);
  p.onProfileNickname({ detail: { value: '小李' } });
  await p.onProfileSave();
  assert.equal(p.data.avatarDraft, 'chosen');
  assert.equal(p.data.profileDirty, true);
  assert.equal(p.data.profileSaving, false);
  fail = false;
  await p.onProfileSave();
  assert.equal(p.data.profile.avatar, 'https://avatar.test/new');
  assert.equal(p.data.avatarDraft, '');
  assert.equal(p.data.profileDirty, false);
});


test('资料缓存跨页面复用，保存后清除并回读，过期重新加载', async () => {
  const storage = new Map();
  const calls = [];
  let remote = { nickname: '小林', avatar: 'https://avatar.test/old' };
  let removed = 0;
  const api = {
    getStorageSync(key) { return storage.get(key); },
    setStorageSync(key, value) { storage.set(key, value); },
    removeStorageSync(key) { removed += 1; storage.delete(key); },
    showToast() {},
    cloud: { init() {}, async callFunction({ data }) {
      calls.push(data.action);
      if (data.action === 'saveProfile') remote = { ...remote, nickname: data.nickname };
      return { result: { ok: true, data: { ...remote } } };
    } },
  };
  const page = () => ({ ...profileMethods(api), data: { profile: {} }, setData(value) { Object.assign(this.data, value); } });
  await page().loadProfile();
  const p = page();
  await p.loadProfile();
  assert.deepEqual(calls, ['getProfile', 'getProfileReset']);
  assert.equal(p.data.profile.nickname, '小林');
  p.onProfileOpen();
  p.onProfileNickname({ detail: { value: '小李' } });
  await p.loadProfile();
  assert.equal(p.data.nicknameInput, '小李');
  await p.onProfileSave();
  assert.equal(removed, 1);
  assert.deepEqual(calls, ['getProfile', 'getProfileReset', 'saveProfile', 'getProfile']);
  const next = page();
  await next.loadProfile();
  assert.equal(next.data.profile.nickname, '小李');
  assert.equal(calls.length, 5);
  for (const cache of storage.values()) cache.savedAt = 0;
  await page().loadProfile();
  assert.equal(calls.length, 6);
});

test('云端重置资料后缓存失效并读取空资料', async () => {
  let cache = { savedAt: Date.now(), profile: { nickname: '旧昵称', avatar: 'old' } };
  const api = {
    getStorageSync() { return cache; }, setStorageSync(key, value) { cache = value; }, removeStorageSync() { cache = null; },
    cloud: { init() {}, async callFunction({ data }) { return { result: { ok: true, data: data.action === 'getProfileReset' ? { resetAt: 123 } : { nickname: '', avatar: '', resetAt: 123 } } }; } },
  };
  const page = { ...profileMethods(api), data: { profile: {} }, setData(value) { Object.assign(this.data, value); } };
  await page.loadProfile();
  assert.equal(page.data.profile.nickname, '');
  assert.equal(cache.profile.resetAt, 123);
});

test('保存失败保留缓存，保存成功但回读失败使用保存结果且不缓存旧资料', async () => {
  let cache = { savedAt: Date.now(), profile: { nickname: '旧名', avatar: '' } };
  let failSave = true;
  const api = {
    getStorageSync() { return cache; }, setStorageSync(key, value) { cache = value; }, removeStorageSync() { cache = null; }, showToast() {},
    cloud: { init() {}, async callFunction({ data }) {
      if (data.action === 'saveProfile' && !failSave) return { result: { ok: true, data: { nickname: '新名', avatar: '' } } };
      throw new Error('offline');
    } },
  };
  const p = { ...profileMethods(api), data: { profile: cache.profile, nicknameInput: '新名' }, setData(value) { Object.assign(this.data, value); } };
  await p.onProfileSave();
  assert.equal(cache.profile.nickname, '旧名');
  failSave = false;
  await p.onProfileSave();
  assert.equal(cache, null);
  assert.equal(p.data.profile.nickname, '新名');
  assert.equal(p.data.profileError, '');
});


test('头像相册入口复用头像草稿，取消选择不覆盖已填资料', async () => {
  let options;
  const p = { ...profileMethods({ chooseMedia(value) { options = value; } }), data: { profile: {}, nicknameInput: '小林' }, setData(value) { Object.assign(this.data, value); } };
  await p.onProfileAlbum();
  assert.deepEqual(options.sourceType, ['album']);
  options.success({ tempFiles: [{ tempFilePath: 'local-avatar' }] });
  assert.equal(p.data.avatarDraft, 'local-avatar');
  options.fail({ errMsg: 'chooseMedia:fail cancel' });
  assert.equal(p.data.avatarDraft, 'local-avatar');
  assert.equal(p.data.nicknameInput, '小林');
});


test('失效头像清除缓存并回读新地址，重复失败不循环请求且不覆盖昵称草稿', async () => {
  let calls = 0;
  let cache;
  const api = { removeStorageSync() { cache = null; }, setStorageSync(key, value) { cache = value; }, cloud: { init() {}, async callFunction() { calls += 1; return { result: { ok: true, data: { nickname: '小林', avatar: 'https://avatar.test/fresh' } } }; } } };
  const p = { ...profileMethods(api), data: { profile: { nickname: '小林', avatar: 'https://avatar.test/expired' }, nicknameInput: '正在编辑的昵称' }, setData(value) { Object.assign(this.data, value); } };
  await p.onProfileImageError();
  assert.equal(p.data.profile.avatar, 'https://avatar.test/fresh');
  assert.equal(p.data.nicknameInput, '正在编辑的昵称');
  assert.equal(cache.profile.avatar, 'https://avatar.test/fresh');
  await p.onProfileImageError();
  assert.equal(calls, 1);
  assert.equal(cache, null);
  assert.equal(p.data.profile.avatar, '');
  assert.equal(p.data.profile.nickname, '小林');
});

test('头像回读期间选了新头像，迟到结果不能覆盖新草稿', async () => {
  let complete;
  const api = { removeStorageSync() {}, cloud: { init() {}, callFunction() { return new Promise(resolve => { complete = resolve; }); } } };
  const p = { ...profileMethods(api), data: { profile: { nickname: '小林', avatar: 'expired' } }, setData(value) { Object.assign(this.data, value); } };
  const loading = p.onProfileImageError();
  p.onProfileAvatar({ detail: { avatarUrl: 'new-local-avatar' } });
  complete({ result: { ok: true, data: { nickname: '旧昵称', avatar: 'old-remote' } } });
  await loading;
  assert.equal(p.data.avatarDraft, 'new-local-avatar');
  assert.equal(p.data.profile.nickname, '小林');
});


test('首次使用先请求隐私授权，通过后才打开相册，已授权不重复弹窗', async () => {
  const calls = [];
  let authorized = false;
  const api = {
    getPrivacySetting(options) { calls.push('check'); options.success({ needAuthorization: !authorized }); },
    requirePrivacyAuthorize(options) { calls.push('authorize'); authorized = true; options.success({}); },
    chooseMedia() { calls.push('album'); },
  };
  const p = { ...profileMethods(api), data: {}, setData(value) { Object.assign(this.data, value); } };
  await p.onProfileAlbum();
  assert.deepEqual(calls, ['check', 'authorize', 'album']);
  assert.equal(p.data.privacyReady, true);
  await p.onProfileAlbum();
  assert.deepEqual(calls, ['check', 'authorize', 'album', 'check', 'album']);
});

test('拒绝隐私授权不会打开相册，缺少后台声明保留可复制诊断', async () => {
  const api = { getPrivacySetting(options) { options.success({ needAuthorization: true }); }, requirePrivacyAuthorize(options) { options.fail({ errMsg: 'requirePrivacyAuthorize:fail auth deny' }); }, chooseMedia() { assert.fail('拒绝后不应调用相册'); } };
  const p = { ...profileMethods(api), data: {}, setData(value) { Object.assign(this.data, value); } };
  await p.onProfileAlbum();
  assert.equal(p.data.privacyReady, false);
  assert.match(p.data.profileError, /许可/);
  p.onProfileAvatarError({ detail: { errno: 112, errMsg: 'chooseMedia:fail privacy interface not declared' } });
  assert.match(p.data.profileError, /记账人/);
  assert.match(p.data.profileDiagnostic, /112.*not declared/);
});
