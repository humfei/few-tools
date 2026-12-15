const { withTheme } = require('../../utils/theme');
const { APP_INFO, NETWORK_DETAILS } = require('../../config/app-info');
const { tools } = require('../../config/tools');
const { RECORDS, inspectStorage, clearRecords } = require('../../utils/storage-manager');
const { formatBytes } = require('../../utils/image-compressor');
const { profileMethods } = require('../../utils/user-profile');
const { request } = require('../../utils/aa-cloud');

const networkStatus = { 'aa-ledger': '可离线记账', 'image-compressor': '选图需联网' };

Page(withTheme(wx, {
  ...profileMethods(wx),
  data: {
    showDeveloper: false,
    profile: {}, profileEditing: false, nicknameInput: '', avatarDraft: '', profileDirty: false, profileLoading: false, profileSaving: false, profileError: '', nicknameValid: true,
    appInfo: APP_INFO, version: APP_INFO.version, section: '', error: '', storageReady: false, busy: false,
    records: [], used: '', limit: '', percent: 0, otherCount: 0,
    networks: tools.map(({ id, name }) => ({
      id, name,
      status: networkStatus[id] || (NETWORK_DETAILS[id] ? '无需联网' : '待补充说明'),
      detail: NETWORK_DETAILS[id] || '该工具联网情况尚未说明。',
    })),
  },
  onLoad(options = {}) {
    if (['storage', 'network', 'help', 'privacy'].includes(options.section)) this.setData({ section: options.section });
    try {
      const info = wx.getAccountInfoSync().miniProgram;
      this.setData({ version: info.version || APP_INFO.version });
    } catch (error) { /* 低版本保留代码版本号。 */ }
  },
  onShow() {
    this.refreshStorage();
    return Promise.all([
      this.refreshDeveloperAccess(),
      !this.data.profileEditing && !this.data.profileSaving ? this.loadProfile() : Promise.resolve(),
    ]);
  },
  async refreshDeveloperAccess() {
    const check = this.developerCheck = (this.developerCheck || 0) + 1;
    this.setData({ showDeveloper: false });
    try {
      const access = await request(wx, 'developerAccess');
      if (check === this.developerCheck) this.setData({ showDeveloper: access.allowed === true });
    } catch (error) { /* 未部署、未授权或网络异常时保持入口隐藏。 */ }
  },
  onToolOrder() { wx.navigateTo({ url: '/pages/tool-order/index', fail: () => wx.showToast({ title: '打开失败，请重试', icon: 'none' }) }); },
  onDeveloper() { if (this.data.showDeveloper) wx.navigateTo({ url: '/pages/developer/index' }); },
  refreshStorage() {
    try {
      const report = inspectStorage(wx);
      this.setData({ storageReady: true, used: formatBytes(report.usedKB * 1024), limit: formatBytes(report.limitKB * 1024), percent: report.percent, otherCount: report.otherCount, records: report.records.map((record) => ({ ...record, size: record.bytes === null ? '无法估算' : formatBytes(record.bytes), warning: record.bytes !== null && record.bytes >= 900 * 1024 })) });
    } catch (error) { this.setData({ storageReady: false, error: '存储用量读取失败，请点击刷新重试。' }); }
  },
  onRefresh() { this.setData({ error: '' }); this.refreshStorage(); },
  onSection(event) { const section = event.currentTarget.dataset.section; this.setData({ section: this.data.section === section ? '' : section }); },
  onClear(event) {
    if (this.data.busy || !this.data.storageReady) return;
    const id = event.currentTarget.dataset.id;
    const record = RECORDS.find((item) => item.id === id);
    if (id !== 'all' && !record) return;
    this.setData({ busy: true });
    wx.showModal({
      title: id === 'all' ? '清空记分和排序记录' : `清空${record.name}`,
      content: id === 'all' ? '将清空这台手机上的锄大地记录，并恢复默认工具排序，无法恢复。本地和云端的 AA 账本都不受影响。请先保存重要记录。' : `将删除${record.detail}，无法恢复。确定继续？`,
      confirmText: '确认清空', confirmColor: '#a13924',
      success: (response) => {
        if (!response.confirm) return;
        const result = clearRecords(wx, id);
        this.setData({ error: result.failed.length ? `未能清空：${result.failed.join('、')}。其他成功项已清理，请刷新后重试。` : '' });
        this.refreshStorage();
        if (!result.failed.length) wx.showToast({ title: '记录已清空', icon: 'success' });
      },
      fail: () => this.setData({ error: '未能打开确认窗口，请重试。' }),
      complete: () => this.setData({ busy: false }),
    });
  },
}));
