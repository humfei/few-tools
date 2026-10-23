const { withTheme } = require('../../../utils/theme');
const { countText, formatTextStats } = require('../../../utils/text-counter');

Page(withTheme(wx, {
  data: {
    text: '',
    stats: countText(''),
    maxLength: 10000,
  },

  onTextInput(event) {
    const text = event.detail.value;
    this.setData({ text, stats: countText(text) });
  },

  onClear() {
    this.setData({ text: '', stats: countText('') });
  },

  onCopy() {
    if (!this.data.text) {
      return;
    }

    wx.setClipboardData({
      data: formatTextStats(this.data.stats),
      fail() {
        wx.showToast({ title: '复制失败，请重试', icon: 'none' });
      },
    });
  },
}));
