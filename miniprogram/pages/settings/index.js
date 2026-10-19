const { APP_INFO, NETWORK_DETAILS } = require('../../config/app-info');
const { tools } = require('../../config/tools');
const { RECORDS, inspectStorage, clearRecords } = require('../../utils/storage-manager');
const { formatBytes } = require('../../utils/image-compressor');

Page({
  data: {
    appInfo: APP_INFO, version: APP_INFO.version, section: '', error: '', storageReady: false, busy: false,
    records: [], used: '', limit: '', percent: 0, otherCount: 0,
    networks: tools.map((tool) => ({ id: tool.id, name: tool.name, status: tool.id === 'aa-ledger' ? '云端保存' : NETWORK_DETAILS[tool.id] ? '本机处理' : '待补充说明', detail: NETWORK_DETAILS[tool.id] || '该工具联网情况尚未说明。' })),
  },
  onLoad(options = {}) {
    if (['storage', 'network', 'help', 'privacy'].includes(options.section)) this.setData({ section: options.section });
    try {
      const info = wx.getAccountInfoSync().miniProgram;
      this.setData({ version: info.version || APP_INFO.version });
    } catch (error) { /* 低版本保留代码版本号。 */ }
  },
  onShow() { this.refreshStorage(); },
  onToolOrder() { wx.navigateTo({ url: '/pages/tool-order/index', fail: () => wx.showToast({ title: '打开失败，请重试', icon: 'none' }) }); },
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
      title: id === 'all' ? '清空全部工具记录' : `清空${record.name}`,
      content: id === 'all' ? '将删除 AA账本旧本地备份、锄大地玩家及全部对局记录，并恢复默认工具排序，无法恢复。不会删除云端账本或撤销分享。不会删除手机相册中的图片。需要保留时，请先复制 AA结算结果或截图保存记分明细。' : `将删除${record.detail}，无法恢复。确定继续？`,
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
});
