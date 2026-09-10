App({
  onPageNotFound() {
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
