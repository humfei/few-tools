const { withTheme } = require('../../utils/theme');
const { APP_INFO } = require('../../config/app-info');

Page(withTheme(wx, {
  data: { url: APP_INFO.filingUrl, number: APP_INFO.filingNumber, failed: false },
  onError() { this.setData({ failed: true }); },
  onCopy() { wx.setClipboardData({ data: APP_INFO.filingUrl, fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) }); },
}));
