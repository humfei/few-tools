const { request } = require('./aa-cloud');
const PROFILE_CACHE_KEY = 'user-profile-cache-v1';
// 头像是临时链接，定期更新以免长期缓存后失效。
const PROFILE_CACHE_TTL = 30 * 60 * 1000;
function readCachedProfile(api) {
  try {
    const cache = api.getStorageSync(PROFILE_CACHE_KEY);
    if (cache && cache.savedAt <= Date.now() && Date.now() - cache.savedAt < PROFILE_CACHE_TTL && cache.profile && typeof cache.profile.nickname === 'string' && typeof cache.profile.avatar === 'string') return cache.profile;
  } catch (error) { /* 缓存不可用时正常读取资料。 */ }
  return null;
}
function cacheProfile(api, profile) {
  try { api.setStorageSync(PROFILE_CACHE_KEY, { savedAt: Date.now(), profile }); } catch (error) { /* 缓存失败不影响资料展示。 */ }
}
function clearProfileCache(api) {
  try { api.removeStorageSync(PROFILE_CACHE_KEY); } catch (error) { /* 缓存不可用时不影响保存。 */ }
}


function profileMethods(api) {
  return {
    onProfileOpen() {
      if (this.data.profileLoading || this.data.profileSaving) return;
      this.setData({ profileEditing: true, nicknameInput: this.data.profile.nickname || '', avatarDraft: '', profileDirty: false, nicknameValid: true, profileError: '' });
    },
    onProfileClose() {
      if (this.data.profileSaving) return;
      this.setData({ profileEditing: false, nicknameInput: this.data.profile.nickname || '', avatarDraft: '', profileDirty: false, profileError: '' });
    },
    onProfilePreventMove() {},
    async loadProfile() {
      if (this.data.profileLoading || this.data.profileSaving || this.data.profileEditing) return;
      const cached = readCachedProfile(api);
      if (cached) {
        this.setData({ profile: cached, nicknameInput: cached.nickname, profileError: '', profileLoading: false });
        return;
      }
      this.setData({ profileLoading: true, profileError: '' });
      try {
        const profile = await request(api, 'getProfile');
        cacheProfile(api, profile);
        this.setData({ profile, nicknameInput: profile.nickname, avatarDraft: '', profileDirty: false, nicknameValid: true });
      } catch (error) { this.setData({ profileError: '资料暂时打不开，点击重试' }); }
      finally { this.setData({ profileLoading: false }); }
    },
    onProfileNickname(event) { this.setData({ nicknameInput: event.detail.value, profileDirty: true, nicknameValid: true }); },
    onNicknameReview(event) {
      if (event.detail.pass === false) this.setData({ nicknameValid: false, profileError: '请换一个昵称' });
    },
    onProfileAvatar(event) {
      if (this.data.profileSaving || !event.detail.avatarUrl) return;
      this.setData({ avatarDraft: event.detail.avatarUrl, profileDirty: true, profileError: '' });
    },
    async onProfileSave() {
      if (this.data.profileSaving || this.data.profileLoading) return;
      const nickname = (this.data.nicknameInput || '').trim();
      if (!nickname || nickname.length > 12 || this.data.nicknameValid === false) { this.setData({ profileError: '昵称请填写 1–12 字' }); return; }
      this.setData({ profileSaving: true, profileError: '' });
      try {
        let avatarData;
        if (this.data.avatarDraft) {
          const result = await api.compressImage({ src: this.data.avatarDraft, quality: 75, compressedWidth: 256, compressedHeight: 256 });
          const file = await new Promise((resolve, reject) => api.getFileSystemManager().readFile({ filePath: result.tempFilePath, encoding: 'base64', success: resolve, fail: reject }));
          avatarData = file.data;
        }
        let profile = await request(api, 'saveProfile', { nickname, ...(avatarData ? { avatarData } : {}) });
        clearProfileCache(api);
        try {
          profile = await request(api, 'getProfile');
          cacheProfile(api, profile);
        } catch (error) { /* 保存已成功，回读失败时显示保存结果，下次打开重试读取。 */ }
        this.setData({ profile, nicknameInput: profile.nickname, avatarDraft: '', profileDirty: false, profileEditing: false });
        api.showToast({ title: '资料已保存', icon: 'success' });
      } catch (error) { this.setData({ profileError: error.message || '没有保存成功，请重试' }); }
      finally { this.setData({ profileSaving: false }); }
    },
  };
}

module.exports = { profileMethods };
