const { request } = require('../../utils/aa-cloud');

Page({
  data: { allowed: false, checked: false, busy: false, error: '', openid: '', books: [] },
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
  onSeed() { return this.run('developerSeed'); },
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
});
