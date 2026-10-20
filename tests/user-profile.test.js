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
