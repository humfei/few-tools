const { withTheme } = require('../../utils/theme');
const { tools } = require('../../config/tools');
const { filterTools } = require('../../utils/tool-catalog');
const { APP_INFO } = require('../../config/app-info');
const { STORAGE_KEY, orderTools } = require('../../utils/tool-order');

Page(withTheme(wx, {
  data: {
    filingNumber: APP_INFO.filingNumber,
    version: APP_INFO.version,
    keyword: '',
    visibleTools: filterTools(tools),
  },

  onShow() {
    try { this.orderedTools = orderTools(tools, wx.getStorageSync(STORAGE_KEY)); }
    catch (error) { this.orderedTools = tools.slice(); }
    this.setData({ visibleTools: filterTools(this.orderedTools, this.data.keyword) });
  },
  onSearchInput(event) {
    const keyword = event.detail.value;
    this.setData({ keyword, visibleTools: filterTools(this.orderedTools || tools, keyword) });
  },
  onSettings() {
    wx.navigateTo({ url: '/pages/settings/index', fail: () => wx.showToast({ title: '打开失败，请重试', icon: 'none' }) });
  },
  onOpenFiling() {
    wx.navigateTo({ url: '/pages/filing/index', fail: () => wx.showToast({ title: '打开失败，请重试', icon: 'none' }) });
  },

  onClearSearch() {
    this.setData({ keyword: '', visibleTools: filterTools(this.orderedTools || tools) });
  },

  onToolSelect(event) {
    const tool = tools.find((item) => item.id === event.detail.id);

    if (!tool) {
      return;
    }

    wx.navigateTo({
      url: tool.path,
      fail() {
        wx.showToast({ title: '打开失败，请重试', icon: 'none' });
      },
    });
  },

  onShareAppMessage() {
    return {
      title: '几样工具，刚好够用',
      path: '/pages/index/index',
    };
  },
}));
