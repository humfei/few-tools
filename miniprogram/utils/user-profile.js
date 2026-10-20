const { request } = require('./aa-cloud');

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
      this.setData({ profileLoading: true, profileError: '' });
      try {
        const profile = await request(api, 'getProfile');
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
        const profile = await request(api, 'saveProfile', { nickname, ...(avatarData ? { avatarData } : {}) });
        this.setData({ profile, nicknameInput: profile.nickname, avatarDraft: '', profileDirty: false, profileEditing: false });
        api.showToast({ title: '资料已保存', icon: 'success' });
      } catch (error) { this.setData({ profileError: error.message || '没有保存成功，请重试' }); }
      finally { this.setData({ profileSaving: false }); }
    },
  };
}

module.exports = { profileMethods };
