const { withTheme } = require('../../utils/theme');
const { tools } = require('../../config/tools');
const { STORAGE_KEY, orderTools, moveTool } = require('../../utils/tool-order');

Page(withTheme(wx, {
  data: { items: [], error: '', ready: false },
  onLoad() {
    try { this.setData({ items: orderTools(tools, wx.getStorageSync(STORAGE_KEY)), ready: true }); }
    catch (error) { this.setData({ error: '读取排序失败，请重新进入后重试。' }); }
  },
  onMove(event) {
    if (!this.data.ready) return;
    const { id, offset } = event.currentTarget.dataset;
    const items = moveTool(this.data.items, id, Number(offset));
    try {
      wx.setStorageSync(STORAGE_KEY, items.map((item) => item.id));
      this.setData({ items, error: '' });
    } catch (error) { this.setData({ error: '保存失败，本次调整未生效，请重试。' }); }
  },
  onReset() {
    if (!this.data.ready) return;
    wx.showModal({ title: '恢复默认顺序', content: '仅重置首页工具排列，不影响账本与其他工具记录。', success: (response) => {
      if (!response.confirm) return;
      try { wx.removeStorageSync(STORAGE_KEY); this.setData({ items: tools.slice(), error: '' }); }
      catch (error) { this.setData({ error: '重置失败，原排序已保留。' }); }
    } });
  },
}));
