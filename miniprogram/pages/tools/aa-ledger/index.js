const { STORAGE_KEY, amountToCents, money, createLedger, restoreLedger, summarize, validateExpense, paymentFields, parsePaymentTime, sortExpenses, configureSettlement, configureFreeMembers, expenseShares } = require('../../../utils/aa-ledger');
const { request } = require('../../../utils/aa-cloud');
const { buildGroups, nextGroupName, assignGroup, hitGroup } = require('../../../utils/family-groups');

Page({
  data: {
    ready: false, blocked: false, error: '', titleInput: '', namesInput: '',
    title: '', members: [], expenses: [], rows: [], transfers: [], total: '0.00',
    tab: 'expenses', editing: false, editId: '', note: '', amount: '', payer: -1, participants: [], choices: [], paymentDate: '', paymentTime: '', sortMode: 'record',
    settlementMode: 'personal', draftMode: 'personal', familyDraft: [], configuring: false, freeNames: [], freeNamesText: '',
    visibleRows: [], screenshotMode: false, detail: null,
    familyGroups: [], dragIndex: -1, dragName: '', dragTarget: '', dragX: 0, dragY: 0, groupScrollTop: 0,
    loading: false, busy: false, readOnly: false, migration: false, conflict: false, shareToken: '', shareReady: false, cloudReady: false,
  },
  cloudRequest(action, data) { return request(wx, action, data); },
  async onLoad(options = {}) {
    this.options = options;
    const shared = Object.prototype.hasOwnProperty.call(options, 'share');
    this.setData({ loading: true, blocked: false, error: '', cloudReady: false, readOnly: shared });
    if (wx.hideShareMenu) wx.hideShareMenu();
    try {
      if (shared) {
        const snapshot = await this.cloudRequest('viewShare', { token: options.share });
        this.ledger = restoreLedger(snapshot.ledger);
        this.render();
        const fields = paymentFields(snapshot.createdAt);
        this.setData({ tab: 'settlement', shareToken: options.share, snapshotTime: `${fields.paymentDate} ${fields.paymentTime}` });
        return;
      }
      const state = await this.cloudRequest('load');
      this.revision = state.revision;
      this.pendingWrite = null;
      this.ledger = state.ledger ? restoreLedger(state.ledger) : null;
      if (this.ledger) this.render();
      else this.setData({ ready: false });
      this.setData({ cloudReady: true, shareToken: state.shareToken || '', shareReady: false, conflict: false, editing: false, configuring: false, migration: false });
      // 云端已有账本或已清空过时，绝不以旧本地数据覆盖。
      if (!this.ledger && state.revision === 0) {
        const local = wx.getStorageSync(STORAGE_KEY);
        if (local !== '' && local !== undefined) {
          this.legacyLedger = restoreLedger(local);
          this.setData({ migration: true, legacyTitle: this.legacyLedger.title });
        }
      }
    } catch (error) {
      this.setData({ blocked: true, error: error.message || '账本读取失败，原记录未被覆盖' });
    } finally { this.setData({ loading: false }); }
  },
  onRetry() { return this.onLoad(this.options); },
  async onMigrate() {
    if (!this.legacyLedger || !this.data.migration) return;
    if (await this.commit(this.legacyLedger)) this.setData({ migration: false });
  },
  onSkipMigration() { this.setData({ migration: false }); },
  onImportBackup() {
    if (this.data.readOnly || this.data.busy || !this.data.cloudReady || this.data.ready) return;
    try {
      const local = wx.getStorageSync(STORAGE_KEY);
      if (local === '' || local === undefined) { this.setData({ error: '当前设备没有旧版账本备份' }); return; }
      this.legacyLedger = restoreLedger(local);
      this.setData({ migration: true, legacyTitle: this.legacyLedger.title, error: '' });
    } catch (error) { this.setData({ error: '本地备份读取失败，原记录未被覆盖' }); }
  },
  onReloadCloud() {
    wx.showModal({ title: '重新加载云端账本', content: '将丢弃当前未保存的输入，读取云端最新记录。', success: (result) => { if (result.confirm) this.onRetry(); } });
  },
  onOwnLedger() { wx.reLaunch({ url: '/pages/tools/aa-ledger/index' }); },
  async onPrepareShare() {
    if (this.data.busy || this.data.readOnly || !this.data.cloudReady) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.cloudRequest('share', { revision: this.revision });
      this.setData({ shareToken: result.shareToken, shareReady: true });
    } catch (error) { this.setData({ error: error.message, conflict: error.code === 'CONFLICT' }); }
    finally { this.setData({ busy: false }); }
  },
  async onRevokeShare() {
    if (this.data.busy || this.data.readOnly) return;
    this.setData({ busy: true, error: '' });
    try {
      await this.cloudRequest('revoke', { revision: this.revision });
      this.setData({ shareToken: '', shareReady: false });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onShareAppMessage() {
    if (!this.data.shareToken || !this.data.shareReady) return { title: '几样工具，刚好够用', path: '/pages/index/index' };
    return { title: `${this.data.title} · 结算单`, path: `/pages/tools/aa-ledger/index?share=${encodeURIComponent(this.data.shareToken)}` };
  },
  onField(event) {
    const field = event.currentTarget.dataset.field;
    if (['titleInput', 'namesInput', 'note', 'amount', 'paymentDate', 'paymentTime'].includes(field)) this.setData({ [field]: event.detail.value });
    if (field === 'namesInput') {
      const previous = this.data.familyDraft;
      this.setData({ familyDraft: event.detail.value.split(/[,，、\n]/).map((name) => name.trim()).filter(Boolean).map((name) => ({ name, family: (previous.find((item) => item.name === name) || {}).family || '', free: !!(previous.find((item) => item.name === name) || {}).free })) });
      if (this.data.draftMode === 'family') this.refreshGroups();
    }
  },
  async commit(ledger) {
    if (this.data.readOnly || this.data.busy || !this.data.cloudReady || this.data.conflict) return false;
    try { if (ledger) summarize(ledger); } catch (error) { this.setData({ error: error.message }); return false; }
    const serialized = JSON.stringify(ledger);
    if (!this.pendingWrite || this.pendingWrite.serialized !== serialized) this.pendingWrite = { serialized, requestId: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
    this.setData({ busy: true, error: '' });
    try {
      const state = await this.cloudRequest('save', { ledger, revision: this.revision, requestId: this.pendingWrite.requestId });
      this.revision = state.revision;
      this.pendingWrite = null;
      this.ledger = state.ledger;
      if (this.ledger) this.render();
      this.setData({ error: '', shareToken: state.shareToken || '', shareReady: false });
      return true;
    } catch (error) {
      this.setData({ error: error.message || '云端保存失败，当前输入已保留', conflict: error.code === 'CONFLICT' });
      return false;
    } finally { this.setData({ busy: false }); }
  },
  async onCreate() {
    try {
      const names = this.data.namesInput.split(/[,，、\n]/);
      let ledger = createLedger(this.data.titleInput, names);
      if (this.data.draftMode === 'family') ledger = configureSettlement(ledger, 'family', ledger.members.map((name) => (this.data.familyDraft.find((item) => item.name === name) || {}).family || ''));
      ledger = configureFreeMembers(ledger, ledger.members.map((name, index) => this.data.familyDraft.some((item) => item.name === name && item.free) ? index : -1).filter((index) => index >= 0));
      await this.commit(ledger);
    } catch (error) { this.setData({ error: error.message }); }
  },
  render() {
    const ledger = this.ledger;
    const result = summarize(ledger);
    const colors = buildGroups(ledger.members.map((name, index) => ({ name, family: ledger.familyNames ? ledger.familyNames[index] : '' })));
    const colorOf = (name) => ledger.settlementMode === 'family' ? (colors.find((group) => group.name === name) || {}).color || '' : '';
    const rows = result.accounts.map((member, index) => ({ index, name: member.name, color: colorOf(member.name), people: member.people ? member.people.join('、') : '', paid: money(member.paid), share: money(member.share), balance: money(Math.abs(member.balance)), label: member.balance > 0 ? '应收' : member.balance < 0 ? '应付' : '已平', positive: member.balance > 0, visible: member.paid !== 0 || member.share !== 0 }));
    this.setData({
      ready: true, title: ledger.title, members: ledger.members, total: money(result.total), settlementMode: ledger.settlementMode || 'personal',
      freeNames: (ledger.freeMembers || []).map((index) => ledger.members[index]),
      freeNamesText: (ledger.freeMembers || []).map((index) => ledger.members[index]).join('、'),
      expenses: sortExpenses(ledger.expenses, this.data.sortMode).map((expense) => {
        const fields = expense.paidAt === undefined ? null : paymentFields(expense.paidAt);
        const free = ledger.freeMembers || [];
        return { ...expense, payingCount: expense.participants.filter((index) => !free.includes(index)).length, paymentLabel: fields ? `${fields.paymentDate} ${fields.paymentTime}` : '未记录付款时间', amount: money(expense.cents), payerName: ledger.members[expense.payer], people: expense.participants.map((index) => ledger.members[index] + (free.includes(index) ? '（受邀）' : '')).join('、') };
      }),
      rows, visibleRows: rows.filter((row) => row.visible), detail: null,
      transfers: result.transfers.map((transfer) => ({ from: result.accounts[transfer.from].name, to: result.accounts[transfer.to].name, fromColor: colorOf(result.accounts[transfer.from].name), toColor: colorOf(result.accounts[transfer.to].name), amount: money(transfer.cents) })),
    });
  },
  onScreenshot() { this.setData({ screenshotMode: !this.data.screenshotMode, detail: null }); },
  onCloseDetail() { this.setData({ detail: null }); },
  onPreventMove() {},
  onExpenseDetail(event) {
    const expense = this.ledger.expenses.find((item) => item.id === event.currentTarget.dataset.id);
    if (!expense) return;
    const shares = expenseShares(this.ledger, expense).map((item) => ({ ...item, amount: money(item.cents), family: this.ledger.settlementMode === 'family' ? this.ledger.familyNames[item.index] : '' }));
    this.setData({ detail: { title: expense.note, subtitle: `${this.ledger.members[expense.payer]} 垫付 · 总额 ¥${money(expense.cents)}`, expenses: [{ id: expense.id, shares }] } });
  },
  onAccountDetail(event) {
    const row = this.data.rows[Number(event.currentTarget.dataset.index)];
    if (!row) return;
    const ledger = this.ledger;
    const indices = ledger.members.map((name, index) => (ledger.settlementMode === 'family' ? ledger.familyNames[index] === row.name : name === row.name) ? index : -1).filter((index) => index >= 0);
    const expenses = sortExpenses(ledger.expenses, this.data.sortMode).filter((expense) => indices.includes(expense.payer) || expense.participants.some((index) => indices.includes(index))).map((expense) => {
      const shares = expenseShares(ledger, expense).filter((item) => indices.includes(item.index));
      return { id: expense.id, note: expense.note, paid: money(indices.includes(expense.payer) ? expense.cents : 0), share: money(shares.reduce((sum, item) => sum + item.cents, 0)), shares: shares.map((item) => ({ ...item, amount: money(item.cents) })) };
    });
    this.setData({ detail: { title: `${row.name} · 分摊明细`, subtitle: `垫付 ¥${row.paid} / 分摊 ¥${row.share}`, expenses } });
  },
  onConfigure() {
    if (this.data.readOnly || this.data.busy) return;
    this.actualGroupScroll = 0;
    this.setData({ configuring: true, familyGroups: [], groupScrollTop: 0, draftMode: this.ledger.settlementMode || 'personal', familyDraft: this.ledger.members.map((name, index) => ({ name, family: this.ledger.familyNames ? this.ledger.familyNames[index] : '', free: (this.ledger.freeMembers || []).includes(index) })), error: '' });
    this.refreshGroups();
  },
  onDraftMode(event) {
    this.onDragCancel();
    if (['personal', 'family'].includes(event.detail.value)) this.setData({ draftMode: event.detail.value, error: '' });
    if (this.data.draftMode === 'family') this.refreshGroups();
  },
  onFreeMembers(event) {
    const selected = event.detail.value.map(Number);
    this.setData({ familyDraft: this.data.familyDraft.map((item, index) => ({ ...item, free: selected.includes(index) })), error: '' });
    if (this.data.draftMode === 'family') this.refreshGroups();
  },
  onFamilyInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const draft = this.data.familyDraft.map((item) => ({ ...item }));
    if (!draft[index]) return;
    draft[index].family = event.detail.value;
    this.setData({ familyDraft: draft });
    this.refreshGroups();
  },
  refreshGroups() {
    const existing = this.data.familyGroups.map((group) => group.name);
    const fallback = existing[0] || this.data.familyDraft.find((item) => item.family)?.family || '家庭1';
    const draft = this.data.familyDraft.map((item) => ({ ...item, family: item.family || fallback }));
    this.setData({ familyDraft: draft, familyGroups: buildGroups(draft, existing.length ? existing : [fallback]) });
  },
  onAddFamily() {
    if (this.data.familyGroups.length >= 20) { this.setData({ error: '最多设置 20 个家庭' }); return; }
    const names = this.data.familyGroups.map((group) => group.name);
    this.setData({ familyGroups: buildGroups(this.data.familyDraft, [...names, nextGroupName(names)]), error: '' });
  },
  onRemoveFamily(event) {
    const name = event.currentTarget.dataset.family;
    if (this.data.familyGroups.length <= 1 || this.data.familyDraft.some((item) => item.family === name)) return;
    this.setData({ familyGroups: buildGroups(this.data.familyDraft, this.data.familyGroups.filter((group) => group.name !== name).map((group) => group.name)) });
  },
  moveToFamily(index, family) {
    if (this.data.readOnly || this.data.busy) return;
    this.setData({ familyDraft: assignGroup(this.data.familyDraft, index, family, this.data.familyGroups) });
    this.refreshGroups();
  },
  onChooseFamily(event) {
    if (Date.now() < (this.suppressFamilyTap || 0)) return;
    const index = Number(event.currentTarget.dataset.index);
    const groups = this.data.familyGroups;
    const choose = (offset) => {
      const remaining = groups.length - offset;
      const choices = groups.slice(offset, offset + (remaining > 6 ? 5 : 6));
      const labels = choices.map((group) => group.name);
      if (remaining > 6) labels.push('更多家庭 ›');
      wx.showActionSheet({ itemList: labels, success: (result) => {
        if (choices[result.tapIndex]) this.moveToFamily(index, choices[result.tapIndex].name);
        else if (remaining > 6 && result.tapIndex === 5) choose(offset + 5);
      } });
    };
    choose(0);
  },
  measureGroups() {
    const gesture = this.dragGesture;
    if (!gesture) return;
    const query = wx.createSelectorQuery();
    query.select('.family-board').boundingClientRect();
    query.selectAll('.family-drop').fields({ rect: true, dataset: true });
    query.exec((results) => {
      if (this.dragGesture !== gesture) return;
      this.groupBoard = results[0]; this.groupRects = results[1] || [];
      this.updateDragTarget();
    });
  },
  onDragStart(event) {
    if (this.data.readOnly || this.data.busy) return;
    const index = Number(event.currentTarget.dataset.index);
    const touch = event.touches[0];
    if (!touch || !this.data.familyDraft[index]) return;
    this.dragGesture = { index, startX: touch.clientX, startY: touch.clientY, x: touch.clientX, y: touch.clientY, moved: false };
    this.groupRects = []; this.groupBoard = null;
    this.measureGroups();
  },
  updateDragTarget() {
    const drag = this.dragGesture;
    if (!drag || !drag.moved) return;
    this.setData({ dragTarget: hitGroup(this.groupRects || [], this.groupBoard, drag.x, drag.y) });
  },
  onDragMove(event) {
    const drag = this.dragGesture; const touch = event.touches[0];
    if (!drag || !touch) return;
    drag.x = touch.clientX; drag.y = touch.clientY;
    if (!drag.moved && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 8) return;
    drag.moved = true;
    this.setData({ dragIndex: drag.index, dragName: this.data.familyDraft[drag.index].name, dragX: drag.x, dragY: drag.y });
    this.updateDragTarget();
    this.autoScrollGroups();
  },
  autoScrollGroups() {
    if (this.dragScrollTimer) return;
    const drag = this.dragGesture; const board = this.groupBoard;
    if (!drag || !drag.moved || !board) return;
    const step = drag.y < board.top + 36 ? -18 : drag.y > board.bottom - 36 ? 18 : 0;
    if (!step) return;
    this.setData({ groupScrollTop: Math.max(0, (this.actualGroupScroll || 0) + step) });
    this.dragScrollTimer = setTimeout(() => { this.dragScrollTimer = null; this.autoScrollGroups(); }, 60);
  },
  onGroupScroll(event) { this.actualGroupScroll = event.detail.scrollTop; this.measureGroups(); },
  onDragEnd() {
    const drag = this.dragGesture;
    if (drag && drag.moved) {
      this.suppressFamilyTap = Date.now() + 400;
      const family = hitGroup(this.groupRects || [], this.groupBoard, drag.x, drag.y);
      if (family) this.moveToFamily(drag.index, family);
    }
    this.onDragCancel();
  },
  onDragCancel() {
    if (this.dragScrollTimer) clearTimeout(this.dragScrollTimer);
    this.dragScrollTimer = null; this.dragGesture = null;
    this.setData({ dragIndex: -1, dragName: '', dragTarget: '' });
  },
  onHide() { this.onDragCancel(); },
  onUnload() { this.onDragCancel(); },
  async onSaveConfiguration() {
    try {
      const names = this.data.draftMode === 'family' ? this.data.familyDraft.map((item) => item.family) : this.ledger.familyNames;
      const configured = configureSettlement(this.ledger, this.data.draftMode, names);
      const next = configureFreeMembers(configured, this.data.familyDraft.map((item, index) => item.free ? index : -1).filter((index) => index >= 0));
      if (await this.commit(next)) this.setData({ configuring: false });
    } catch (error) { this.setData({ error: error.message }); }
  },
  onCancelConfiguration() { this.onDragCancel(); this.setData({ configuring: false, error: '' }); },
  onTab(event) { this.setData({ tab: event.currentTarget.dataset.tab }); },
  onSort(event) {
    if (!['record', 'timeline'].includes(event.detail.value)) return;
    this.setData({ sortMode: event.detail.value });
    this.render();
  },
  onAdd(event) {
    if (this.data.readOnly || this.data.busy) return;
    this.newExpenseId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const id = event.currentTarget.dataset.id;
    const expense = this.ledger.expenses.find((item) => item.id === id);
    const participants = expense ? expense.participants.slice() : this.ledger.members.map((name, index) => index);
    const fields = expense && expense.paidAt === undefined ? { paymentDate: '', paymentTime: '' } : paymentFields(expense ? expense.paidAt : Date.now());
    this.setData({ ...fields, editing: true, editId: expense ? expense.id : '', note: expense ? expense.note : '', amount: expense ? money(expense.cents) : '', payer: expense ? expense.payer : -1, participants, error: '', choices: this.ledger.members.map((name, index) => ({ name, index, checked: participants.includes(index), free: (this.ledger.freeMembers || []).includes(index) })) });
  },
  onPayer(event) { this.setData({ payer: Number(event.detail.value) }); },
  onParticipants(event) {
    const participants = event.detail.value.map(Number);
    this.setData({ participants, choices: this.ledger.members.map((name, index) => ({ name, index, checked: participants.includes(index), free: (this.ledger.freeMembers || []).includes(index) })) });
  },
  onCancel() { this.setData({ editing: false, error: '' }); },
  async onSave() {
    try {
      if (!this.data.editId && this.ledger.expenses.length >= 1000) throw new Error('单个账本最多记录 1000 笔');
      if (this.data.payer < 0) throw new Error('请选择垫付人');
      const previous = this.ledger.expenses.find((item) => item.id === this.data.editId);
      const keepUnknown = previous && previous.paidAt === undefined && !this.data.paymentDate && !this.data.paymentTime;
      const payment = keepUnknown ? {} : { paidAt: parsePaymentTime(this.data.paymentDate, this.data.paymentTime) };
      const expense = validateExpense({ ...payment, id: this.data.editId || this.newExpenseId, note: this.data.note.trim(), cents: amountToCents(this.data.amount), payer: this.data.payer, participants: this.data.participants.slice() }, this.ledger.members.length);
      const expenses = this.data.editId ? this.ledger.expenses.map((item) => item.id === expense.id ? expense : item) : [...this.ledger.expenses, expense];
      if (await this.commit({ ...this.ledger, expenses })) this.setData({ editing: false });
    } catch (error) { this.setData({ error: error.message }); }
  },
  onDelete(event) {
    if (this.data.readOnly || this.data.busy) return;
    const id = event.currentTarget.dataset.id;
    return wx.showModal({ title: '删除这笔支出', content: '删除后会重新计算分摊和转账方案。', success: async (result) => {
      if (result.confirm) await this.commit({ ...this.ledger, expenses: this.ledger.expenses.filter((item) => item.id !== id) });
    } });
  },
  onReset() {
    if (this.data.readOnly || this.data.busy) return;
    wx.showModal({ title: '重新建账', content: '将清空当前账号的云端账本并撤销分享，无法恢复。旧本地迁移备份不受影响。建议先复制结算结果。', success: async (result) => {
      if (!result.confirm) return;
      if (await this.commit(null)) {
        this.setData({ ready: false, titleInput: '', namesInput: '', editing: false, error: '', tab: 'expenses', configuring: false, settlementMode: 'personal', draftMode: 'personal', familyDraft: [], familyGroups: [], freeNames: [] });
      }
    } });
  },
  onCopy() {
    const lines = [this.data.title, this.data.settlementMode === 'family' ? '家庭 AA：按承担费用的参与人数分摊，汇总到家庭结算' : '个人 AA', `总支出：¥${this.data.total}`, ...this.data.visibleRows.map((row) => `${row.name}${row.people ? `（${row.people}）` : ''}：垫付 ${row.paid}，分摊 ${row.share}，${row.label} ${row.balance}`), '转账方案（未记录付款状态）：', ...this.data.transfers.map((item) => `${item.from} → ${item.to}：¥${item.amount}`)];
    if (this.data.freeNames.length) lines.splice(2, 0, '受邀成员：' + this.data.freeNames.join('、') + '（参与项目，费用由该项目其他非受邀成员分摊）');
    if (!this.data.transfers.length) lines.push('无需转账');
    wx.setClipboardData({ data: lines.join('\n'), fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) });
  },
});
