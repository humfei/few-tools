const { withTheme } = require('../../utils/theme');
const { request } = require('../../utils/aa-cloud');

Page(withTheme(wx, {
  data: { allowed: false, checked: false, busy: false, error: '', openid: '', books: [], userPreview: null, resetNotice: '', cacheClearFailed: false },
  onLoad(options = {}) {
    if (options.reset === 'done') this.setData({ resetNotice: '我的数据和本地缓存已清空。' });
    if (options.reset === 'avatar-pending') this.setData({ resetNotice: '数据和本地缓存已清空，头像文件清理失败，请联系维护人员处理。' });
  },
  onRetryClearCache() {
    try {
      wx.clearStorageSync();
      this.setData({ cacheClearFailed: false, resetNotice: '本地缓存已清空。' });
      wx.reLaunch({ url: '/pages/developer/index' });
    } catch (_) { this.setData({ error: '本地缓存清理失败，请稍后重试' }); }
  },
  async onPreviewUser() {
    if (this.data.busy || !this.data.allowed) return;
    this.setData({ busy: true, error: '', userPreview: null, resetNotice: '' });
    try { this.setData({ userPreview: await request(wx, 'developerUserPreview', {}) }); }
    catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onResetUser() {
    if (this.data.busy || !this.data.userPreview) return;
    const preview = this.data.userPreview;
    wx.showModal({ title: '重置我的数据？',
      content: `用户：${preview.nickname || '未填写昵称'}（${preview.userId.slice(0, 10)}）\n清空我的头像昵称、删除我创建的 ${preview.ownBooks.length} 本云端账本，并清空全部本地账本、本机缓存和其他工具记录。在别人账本中的绑定、记录和访问权限保持不变。此操作无法恢复。`,
      confirmText: '确认清除', confirmColor: '#b74e29',
      success: result => { if (result.confirm) this.resetUser(preview); } });
  },
  async resetUser(preview) {
    if (this.data.busy || !this.data.allowed) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await request(wx, 'developerUserReset', { fingerprint: preview.fingerprint, confirmation: '清除全部资料' });
      let cacheCleared = true;
      try { wx.clearStorageSync(); } catch (_) { cacheCleared = false; }
      this.setData({ userPreview: null, cacheClearFailed: !cacheCleared, books: [], resetNotice: !cacheCleared ? '云端数据已重置，本地缓存清理失败，请重试清理缓存。' : result.avatarCleanupPending ? '数据和本地缓存已清空，头像文件清理失败，请联系维护人员处理。' : '我的数据和本地缓存已清空，请重新打开小程序。' });
      if (cacheCleared) wx.reLaunch({ url: `/pages/developer/index?reset=${result.avatarCleanupPending ? 'avatar-pending' : 'done'}` });
    } catch (error) { this.setData({ error: error.message, userPreview: null }); }
    finally { this.setData({ busy: false }); }
  },
  onShow() { return this.refresh(); },
  async refresh() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const access = await request(wx, 'developerAccess');
      this.setData({ ...access, checked: true });
      if (access.allowed) this.setData(await request(wx, 'developerList'));
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onCopyIdentity() { if (this.data.openid) wx.setClipboardData({ data: this.data.openid }); },
  onOpenBook(event) {
    if (!this.data.busy) wx.navigateTo({ url: `/pages/tools/aa-ledger/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` });
  },
  onSeed() {
    if (this.data.books.length) return this.confirm('重新随机生成？', '将替换两本测试账本，清除其绑定、游客和转账状态，旧邀请失效。正式账本不受影响。', 'developerRegenerate');
    return this.run('developerSeed');
  },
  onReset(event) {
    this.confirm('重置测试流程？', '保留账目和成员名单，解除所有测试成员绑定、清除游客和禁止加入记录，撤销旧邀请并清除已转账标记。重置后请从账本内重新发送邀请。', 'developerReset', event.currentTarget.dataset.id);
  },
  onClear() {
    this.confirm('清理测试账本？', '仅清理本页面创建的两本测试账本，并使其邀请和成员访问失效。正式账本与个人资料不受影响。', 'developerClear');
  },
  confirm(title, content, action, ledgerId) {
    if (this.data.busy || !this.data.allowed) return;
    wx.showModal({ title, content, confirmText: '确认操作', success: result => { if (result.confirm) this.run(action, ledgerId); } });
  },
  async run(action, ledgerId) {
    if (this.data.busy || !this.data.allowed) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await request(wx, action, ledgerId ? { ledgerId } : {});
      this.setData(await request(wx, 'developerList'));
      wx.showToast({ title: result.changed ? '操作完成' : '无需更改', icon: 'success' });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
}));
