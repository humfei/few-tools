const { withTheme } = require('../../../utils/theme');
const { dateDifference, shiftDate, today } = require('../../../utils/date-calculator');

Page(withTheme(wx, {
  data: { mode: 'difference', start: '', end: '', count: '30', direction: 'after', inclusive: false, result: '', caption: '', error: '' },
  onLoad() { const date = today(); this.setData({ start: date, end: date }); this.calculate(); },
  onMode(event) { this.setData({ mode: event.currentTarget.dataset.mode }); this.calculate(); },
  onDate(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); this.calculate(); },
  onCount(event) { this.setData({ count: event.detail.value }); this.calculate(); },
  onDirection(event) { this.setData({ direction: event.detail.value }); this.calculate(); },
  onInclusive(event) { this.setData({ inclusive: event.detail.value }); this.calculate(); },
  onToday() { this.setData({ start: today() }); this.calculate(); },
  calculate() {
    try {
      if (this.data.mode === 'difference') {
        const result = dateDifference(this.data.start, this.data.end, this.data.inclusive);
        this.setData({ result: `${result.days} 天`, caption: `${result.direction} · ${this.data.inclusive ? '含起止日期' : '不计起始日'}`, error: '' });
      } else {
        const result = shiftDate(this.data.start, this.data.count, this.data.direction);
        this.setData({ result: result.date, caption: result.weekday, error: '' });
      }
    } catch (error) { this.setData({ error: error.message, result: '', caption: '' }); }
  },
  onCopy() { if (this.data.result) wx.setClipboardData({ data: `${this.data.result}\n${this.data.caption}`, fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) }); },
}));
