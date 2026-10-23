const { rememberEntry } = require('./utils/invitation-entry');
const { syncTheme, suspendTheme, resumeTheme } = require('./utils/theme');

App({
  onLaunch(options) { rememberEntry(options); },
  onShow(options) { rememberEntry(options); resumeTheme(wx, getCurrentPages()); },
  onHide() { suspendTheme(getCurrentPages()); },
  onThemeChange({ theme }) { syncTheme(wx, getCurrentPages(), theme); },
  onPageNotFound() {
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
