const { rememberEntry } = require('./utils/invitation-entry');

App({
  onLaunch(options) { rememberEntry(options); },
  onShow(options) { rememberEntry(options); },
  onPageNotFound() {
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
