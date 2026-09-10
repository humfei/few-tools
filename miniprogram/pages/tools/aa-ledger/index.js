const { STORAGE_KEY, amountToCents, money, createLedger, restoreLedger, summarize, validateExpense, paymentFields, parsePaymentTime, sortExpenses } = require('../../../utils/aa-ledger');

Page({
  data: {
    ready: false, blocked: false, error: '', titleInput: '', namesInput: '',
    title: '', members: [], expenses: [], rows: [], transfers: [], total: '0.00',
    tab: 'expenses', editing: false, editId: '', note: '', amount: '', payer: -1, participants: [], choices: [], paymentDate: '', paymentTime: '', sortMode: 'record',
  },
  onLoad() {
    try {
      const stored = wx.getStorageSync(STORAGE_KEY);
      if (stored !== '' && stored !== undefined) {
        this.ledger = restoreLedger(stored);
        this.render();
      }
    } catch (error) {
      this.setData({ blocked: true, error: '无法读取本地账本，原记录未被覆盖。请检查存储后重新进入。' });
    }
  },
  onField(event) {
    const field = event.currentTarget.dataset.field;
    if (['titleInput', 'namesInput', 'note', 'amount', 'paymentDate', 'paymentTime'].includes(field)) this.setData({ [field]: event.detail.value });
  },
  commit(ledger) {
    try {
      wx.setStorageSync(STORAGE_KEY, ledger);
      this.ledger = ledger;
      this.render();
      this.setData({ error: '' });
      return true;
    } catch (error) {
      this.setData({ error: '保存失败，请检查存储空间后重试。原账本和当前输入已保留。' });
      return false;
    }
  },
  onCreate() {
    try {
      const names = this.data.namesInput.split(/[,，、\n]/);
      this.commit(createLedger(this.data.titleInput, names));
    } catch (error) { this.setData({ error: error.message }); }
  },
  render() {
    const ledger = this.ledger;
    const result = summarize(ledger);
    this.setData({
      ready: true, title: ledger.title, members: ledger.members, total: money(result.total),
      expenses: sortExpenses(ledger.expenses, this.data.sortMode).map((expense) => {
        const fields = expense.paidAt === undefined ? null : paymentFields(expense.paidAt);
        return { ...expense, paymentLabel: fields ? `${fields.paymentDate} ${fields.paymentTime}` : '未记录付款时间', amount: money(expense.cents), payerName: ledger.members[expense.payer], people: expense.participants.map((index) => ledger.members[index]).join('、') };
      }),
      rows: result.members.map((member) => ({ name: member.name, paid: money(member.paid), share: money(member.share), balance: money(Math.abs(member.balance)), label: member.balance > 0 ? '应收' : member.balance < 0 ? '应付' : '已平', positive: member.balance > 0 })),
      transfers: result.transfers.map((transfer) => ({ from: ledger.members[transfer.from], to: ledger.members[transfer.to], amount: money(transfer.cents) })),
    });
  },
  onTab(event) { this.setData({ tab: event.currentTarget.dataset.tab }); },
  onSort(event) {
    if (!['record', 'timeline'].includes(event.detail.value)) return;
    this.setData({ sortMode: event.detail.value });
    this.render();
  },
  onAdd(event) {
    const id = event.currentTarget.dataset.id;
    const expense = this.ledger.expenses.find((item) => item.id === id);
    const participants = expense ? expense.participants.slice() : this.ledger.members.map((name, index) => index);
    const fields = expense && expense.paidAt === undefined ? { paymentDate: '', paymentTime: '' } : paymentFields(expense ? expense.paidAt : Date.now());
    this.setData({ ...fields, editing: true, editId: expense ? expense.id : '', note: expense ? expense.note : '', amount: expense ? money(expense.cents) : '', payer: expense ? expense.payer : -1, participants, error: '', choices: this.ledger.members.map((name, index) => ({ name, index, checked: participants.includes(index) })) });
  },
  onPayer(event) { this.setData({ payer: Number(event.detail.value) }); },
  onParticipants(event) {
    const participants = event.detail.value.map(Number);
    this.setData({ participants, choices: this.ledger.members.map((name, index) => ({ name, index, checked: participants.includes(index) })) });
  },
  onCancel() { this.setData({ editing: false, error: '' }); },
  onSave() {
    try {
      if (!this.data.editId && this.ledger.expenses.length >= 1000) throw new Error('单个账本最多记录 1000 笔');
      if (this.data.payer < 0) throw new Error('请选择垫付人');
      const previous = this.ledger.expenses.find((item) => item.id === this.data.editId);
      const keepUnknown = previous && previous.paidAt === undefined && !this.data.paymentDate && !this.data.paymentTime;
      const payment = keepUnknown ? {} : { paidAt: parsePaymentTime(this.data.paymentDate, this.data.paymentTime) };
      const expense = validateExpense({ ...payment, id: this.data.editId || `${Date.now()}-${Math.random().toString(36).slice(2)}`, note: this.data.note.trim(), cents: amountToCents(this.data.amount), payer: this.data.payer, participants: this.data.participants.slice() }, this.ledger.members.length);
      const expenses = this.data.editId ? this.ledger.expenses.map((item) => item.id === expense.id ? expense : item) : [...this.ledger.expenses, expense];
      if (this.commit({ ...this.ledger, expenses })) this.setData({ editing: false });
    } catch (error) { this.setData({ error: error.message }); }
  },
  onDelete(event) {
    const id = event.currentTarget.dataset.id;
    wx.showModal({ title: '删除这笔支出', content: '删除后会重新计算分摊和转账方案。', success: (result) => {
      if (result.confirm) this.commit({ ...this.ledger, expenses: this.ledger.expenses.filter((item) => item.id !== id) });
    } });
  },
  onReset() {
    wx.showModal({ title: '重新建账', content: '将清空本机当前账本，无法恢复。建议先复制结算结果。', success: (result) => {
      if (!result.confirm) return;
      try {
        wx.setStorageSync(STORAGE_KEY, '');
        this.ledger = null;
        this.setData({ ready: false, titleInput: '', namesInput: '', editing: false, error: '', tab: 'expenses' });
      } catch (error) { this.setData({ error: '清空失败，原账本已保留' }); }
    } });
  },
  onCopy() {
    const lines = [this.data.title, `总支出：¥${this.data.total}`, ...this.data.rows.map((row) => `${row.name}：垫付 ${row.paid}，分摊 ${row.share}，${row.label} ${row.balance}`), '转账方案（未记录付款状态）：', ...this.data.transfers.map((item) => `${item.from} → ${item.to}：¥${item.amount}`)];
    if (!this.data.transfers.length) lines.push('无需转账');
    wx.setClipboardData({ data: lines.join('\n'), fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) });
  },
});
