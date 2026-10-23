const { withTheme } = require('../../../utils/theme');
const { formFeedback } = require('../../../utils/form-feedback');
const { parseOptions, decide } = require('../../../utils/random-choice');

Page(withTheme(wx, {
  data: { text: '', optionsPlaceholder: '每行一个选项，例如：\n面条\n米饭\n饺子', mode: 'pick', count: '1', results: [], error: '' },
  onInput(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value, results: [], error: '' }); },
  onMode(event) { this.setData({ mode: event.currentTarget.dataset.mode, count: event.currentTarget.dataset.mode === 'group' ? '2' : '1', results: [], error: '' }); },
  onExample() { this.setData({ text: '面条\n米饭\n饺子\n火锅', results: [], error: '' }); },
  onDecide() {
    try { this.setData({ results: decide(parseOptions(this.data.text), this.data.count, this.data.mode), error: '' }); }
    catch (error) { formFeedback(wx, this, { error: error.message, results: [] }); }
  },
  onCopy() {
    if (!this.data.results.length) return;
    wx.setClipboardData({ data: this.data.results.map((group) => `${group.title}\n${group.items.join('、')}`).join('\n\n'), fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) });
  },
}));
