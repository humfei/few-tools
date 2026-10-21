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
  assert.deepEqual(calls, ['getProfile']);
  assert.equal(p.data.profile.nickname, '小林');
  p.onProfileOpen();
  p.onProfileNickname({ detail: { value: '小李' } });
  await p.loadProfile();
  assert.equal(p.data.nicknameInput, '小李');
  await p.onProfileSave();
  assert.equal(removed, 1);
  assert.deepEqual(calls, ['getProfile', 'saveProfile', 'getProfile']);
  const next = page();
  await next.loadProfile();
  assert.equal(next.data.profile.nickname, '小李');
  assert.equal(calls.length, 3);
  for (const cache of storage.values()) cache.savedAt = 0;
  await page().loadProfile();
  assert.equal(calls.length, 4);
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
