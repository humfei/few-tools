const { STORAGE_KEY, amountToCents, money, createLedger, restoreLedger, summarize, validateExpense, paymentFields, parsePaymentTime, sortExpenses, configureSettlement, configureFreeMembers, expenseShares, configureRepresentatives } = require('../../../utils/aa-ledger');
const { request } = require('../../../utils/aa-cloud');
const { saveReceipt } = require('../../../utils/aa-receipt');
const { buildGroups, nextGroupName, assignGroup } = require('../../../utils/family-groups');

Page({
  data: {
    listMode: false, books: [], identity: {}, hideInvited: true, claimPanel: false, claimChoices: [], claimIndex: -1, bindingsPanel: false, bindings: [],
    ready: false, blocked: false, error: '', titleInput: '', namesInput: '',
    title: '', members: [], expenses: [], rows: [], transfers: [], total: '0.00',
    tab: 'expenses', editing: false, editId: '', note: '', amount: '', payer: -1, participants: [], choices: [], paymentDate: '', paymentTime: '', sortMode: 'record',
    settlementMode: 'personal', draftMode: 'personal', familyDraft: [], configuring: false, freeNames: [], freeNamesText: '',
    visibleRows: [], detail: null, sharePanel: false,
    familyGroups: [], selectedCount: 0,
    loading: false, busy: false, readOnly: false, migration: false, conflict: false, shareToken: '', shareReady: false, cloudReady: false,
  },
  cloudRequest(action, data) { return request(wx, action, data); },
  async onLoad(options = {}) {
    if (!this.options) this.skipFirstShow = true;
    this.options = options;
    const shared = Object.prototype.hasOwnProperty.call(options, 'share');
    this.setData({ loading: true, blocked: false, error: '', cloudReady: false, readOnly: shared });
    if (wx.hideShareMenu) wx.hideShareMenu();
    try {
      if (!shared && !options.id && !options.new) {
        this.setData({ listMode: true });
        await this.loadBooks();
        return;
      }
      this.setData({ listMode: false });
      if (options.new && !shared) {
        this.ledgerId = this.ledgerId || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        this.revision = this.revision || 0;
        this.setData({ cloudReady: true });
        return;
      }
      if (shared) {
        const snapshot = await this.cloudRequest('viewShare', { token: options.share });
        this.setData({ identity: snapshot.identity || {}, hideInvited: snapshot.hideInvited !== false });
        this.ledger = restoreLedger(snapshot.ledger);
        this.render();
        const fields = paymentFields(snapshot.createdAt);
        this.setData({ tab: 'settlement', shareToken: options.share, snapshotTime: `${fields.paymentDate} ${fields.paymentTime}` });
        return;
      }
      this.ledgerId = options.id || 'legacy';
      const state = await this.cloudRequest('load', { ledgerId: this.ledgerId });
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
  async loadBooks() {
    this.setData({ loading: true, blocked: false, error: '' });
    try {
      const state = await this.cloudRequest('list');
      this.setData({ books: state.books.map((item) => ({ ...item, amount: money(item.total), date: item.updatedAt ? paymentFields(item.updatedAt).paymentDate : '' })), cloudReady: true });
    } catch (error) { this.setData({ blocked: true, error: error.message || '账本暂时打不开，请重试' }); }
    finally { this.setData({ loading: false }); }
  },
  onShow() {
    if (this.skipFirstShow) { this.skipFirstShow = false; return; }
    if (this.data.listMode) return this.loadBooks();
  },
  onOpenBook(event) {
    wx.navigateTo({ url: `/pages/tools/aa-ledger/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` });
  },
  onDeleteBook(event) {
    if (this.data.busy || this.data.readOnly || !this.data.listMode) return;
    const book = this.data.books.find((item) => item.id === event.currentTarget.dataset.id);
    if (!book) return;
    this.setData({ busy: true });
    wx.showModal({
      title: '删除账本', content: `删除「${book.title}」及全部支出？删除后无法恢复，之前的分享也会停止。`,
      confirmText: '删除', confirmColor: '#a13924',
      success: async (result) => {
        if (!result.confirm) { this.setData({ busy: false }); return; }
        const key = `${book.id}:${book.revision}`;
        if (!this.pendingDeletion || this.pendingDeletion.key !== key) this.pendingDeletion = { key, requestId: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
        try {
          await this.cloudRequest('delete', { ledgerId: book.id, revision: book.revision, requestId: this.pendingDeletion.requestId });
          this.pendingDeletion = null;
          this.setData({ books: this.data.books.filter((item) => item.id !== book.id), error: '' });
        } catch (error) { this.setData({ error: error.code === 'CONFLICT' ? '这本账本有新的修改，请刷新后再删除' : error.message || '没有删除成功，请重试' }); }
        finally { this.setData({ busy: false }); }
      },
      fail: () => this.setData({ busy: false }),
    });
  },
  onNewBook() {
    if (this.data.readOnly || this.data.busy) return;
    wx.navigateTo({ url: '/pages/tools/aa-ledger/index?new=1' });
  },
  onBookList() {
    if (this.data.busy) return;
    const leave = () => wx.reLaunch({ url: '/pages/tools/aa-ledger/index' });
    if (this.data.editing || this.data.configuring || (!this.data.ready && (this.data.titleInput || this.data.namesInput || this.data.familyDraft.length))) {
      wx.showModal({ title: '返回账本列表', content: '未保存的内容会丢失，确定返回？', success: (result) => { if (result.confirm) leave(); } });
    } else leave();
  },
  async onClaimOpen() {
    if (this.data.busy || !this.data.readOnly) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.cloudRequest('claimOptions', { token: this.options.share });
      this.setData({ claimChoices: result.members, claimPanel: true, claimIndex: -1 });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onClaimSelect(event) { this.setData({ claimIndex: Number(event.detail.value) }); },
  onClaimClose() { this.setData({ claimPanel: false }); },
  onRenameSelf() {
    if (this.data.busy || !this.data.readOnly || this.data.identity.status !== 'confirmed') return;
    wx.showModal({ title: '修改我的名称', editable: true, placeholderText: '填写新名字（1–12 字）',
      success: async (result) => {
        if (!result.confirm || this.data.busy) return;
        const name = (result.content || '').trim();
        if (!name || name.length > 12) { wx.showToast({ title: '名字请填写 1–12 字', icon: 'none' }); return; }
        this.setData({ busy: true, error: '' });
        try {
          await this.cloudRequest('renameSelf', { token: this.options.share, name });
          wx.showModal({ title: '名称已修改', content: '账本已更新，已分享的结算单保留原名，记账人重新分享后会显示新名字。', showCancel: false });
        } catch (error) { this.setData({ error: error.message }); }
        finally { this.setData({ busy: false }); }
      },
    });
  },
  async onClaimSubmit() {
    if (this.data.busy || !this.data.readOnly || this.data.claimIndex < 0) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.cloudRequest('requestClaim', { token: this.options.share, index: this.data.claimIndex });
      this.setData({ claimPanel: false, identity: { status: 'pending', code: result.code } });
    } catch (error) { this.setData({ error: error.message, claimPanel: false }); }
    finally { this.setData({ busy: false }); }
  },
  async onBindingsOpen() {
    if (this.data.busy || this.data.readOnly) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.cloudRequest('bindings', { ledgerId: this.ledgerId });
      this.setData({ bindings: result.claims, bindingsPanel: true });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onBindingsClose() { this.setData({ bindingsPanel: false }); },
  onReviewClaim(event) {
    if (this.data.busy || this.data.readOnly) return;
    const { id, decision } = event.currentTarget.dataset;
    const claim = this.data.bindings.find((item) => item.id === id);
    if (!claim) return;
    wx.showModal({ title: decision === 'confirm' ? '确认成员身份' : '更新成员关联',
      content: decision === 'confirm' ? `请向本人核对确认码 ${claim.code}。确认这是「${claim.name}」的微信账号？` : `确定${decision === 'revoke' ? '解除' : '拒绝'}「${claim.name}」的关联？`,
      success: async (result) => {
        if (!result.confirm || this.data.busy) return;
        this.setData({ busy: true, error: '' });
        try {
          const response = await this.cloudRequest('reviewClaim', { ledgerId: this.ledgerId, claimId: id, decision });
          this.setData({ bindings: response.claims });
        } catch (error) { this.setData({ error: error.message, bindingsPanel: false }); }
        finally { this.setData({ busy: false }); }
      },
    });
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
      if (local === '' || local === undefined) { this.setData({ error: '这台手机上没有旧账本' }); return; }
      this.legacyLedger = restoreLedger(local);
      this.setData({ migration: true, legacyTitle: this.legacyLedger.title, error: '' });
    } catch (error) { this.setData({ error: '旧账本暂时打不开，请重试' }); }
  },
  onReloadCloud() {
    wx.showModal({ title: '重新打开账本', content: '未保存的修改会丢失，是否重新打开？', success: (result) => { if (result.confirm) this.onRetry(); } });
  },
  onOwnLedger() { wx.reLaunch({ url: '/pages/tools/aa-ledger/index' }); },
  async onPrepareShare() {
    if (this.data.busy || this.data.readOnly || !this.data.cloudReady) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.cloudRequest('share', { ledgerId: this.ledgerId, revision: this.revision });
      this.setData({ shareToken: result.shareToken, shareReady: true, sharePanel: true });
    } catch (error) { this.setData({ error: error.message, conflict: error.code === 'CONFLICT' }); }
    finally { this.setData({ busy: false }); }
  },
  async onRevokeShare() {
    if (this.data.busy || this.data.readOnly) return;
    this.setData({ busy: true, error: '' });
    try {
      await this.cloudRequest('revoke', { ledgerId: this.ledgerId, revision: this.revision });
      this.setData({ shareToken: '', shareReady: false });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onCloseShare() { this.setData({ sharePanel: false }); },
  onShareAppMessage() {
    this.setData({ sharePanel: false });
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
      const state = await this.cloudRequest('save', { ledgerId: this.ledgerId, ledger, revision: this.revision, requestId: this.pendingWrite.requestId });
      this.revision = state.revision;
      this.pendingWrite = null;
      if (this.ledgerId) this.options = { id: this.ledgerId };
      this.ledger = state.ledger;
      if (this.ledger) this.render();
      this.setData({ error: '', shareToken: state.shareToken || '', shareReady: false });
      return true;
    } catch (error) {
      this.setData({ error: error.message || '没有保存成功，请重试，已填写的内容还在', conflict: error.code === 'CONFLICT' });
      return false;
    } finally { this.setData({ busy: false }); }
  },
  async onCreate() {
    try {
      const names = this.data.familyDraft.length ? this.data.familyDraft.map((item) => item.name) : this.data.namesInput.split(/[,，、\n]/);
      let ledger = createLedger(this.data.titleInput, names);
      if (this.data.draftMode === 'family') ledger = configureSettlement(ledger, 'family', this.data.familyDraft.map((item) => item.family));
      if (ledger.settlementMode === 'family') ledger = configureRepresentatives(ledger, this.data.familyDraft.map((item, index) => item.representative ? index : -1).filter((index) => index >= 0));
      ledger = configureFreeMembers(ledger, this.data.familyDraft.map((item, index) => item.free ? index : -1).filter((index) => index >= 0));
      await this.commit(ledger);
    } catch (error) { this.setData({ error: error.message }); }
  },
  render() {
    const ledger = this.ledger;
    const result = summarize(ledger);
    const privateIndices = this.data.readOnly && this.data.hideInvited ? ledger.freeMembers || [] : [];
    const publicNames = ledger.members.filter((_, index) => !privateIndices.includes(index));
    const colors = buildGroups(ledger.members.map((name, index) => ({ name, family: ledger.familyNames ? ledger.familyNames[index] : '' })));
    const colorOf = (name) => ledger.settlementMode === 'family' ? (colors.find((group) => group.name === name) || {}).color || '' : '';
    const rows = result.accounts.map((member, index) => ({ index, name: member.name, color: colorOf(member.name), people: member.people ? member.people.filter((name) => !this.data.readOnly || !this.data.hideInvited || publicNames.includes(name)).join('、') : '', paid: money(member.paid), share: money(member.share), balance: money(Math.abs(member.balance)), label: member.balance > 0 ? '应收' : member.balance < 0 ? '应付' : '已平', positive: member.balance > 0, visible: member.paid !== 0 || member.share !== 0 }));
    this.setData({
      ready: true, title: ledger.title, members: this.data.readOnly ? publicNames : ledger.members, total: money(result.total), settlementMode: ledger.settlementMode || 'personal',
      freeNames: (this.data.readOnly && this.data.hideInvited ? [] : ledger.freeMembers || []).map((index) => ledger.members[index]),
      freeNamesText: (this.data.readOnly && this.data.hideInvited ? [] : ledger.freeMembers || []).map((index) => ledger.members[index]).join('、'),
      expenses: sortExpenses(ledger.expenses, this.data.sortMode).map((expense) => {
        const fields = expense.paidAt === undefined ? null : paymentFields(expense.paidAt);
        const free = ledger.freeMembers || [];
        return { ...expense, payingCount: expense.participants.filter((index) => !free.includes(index)).length, paymentLabel: fields ? `${fields.paymentDate} ${fields.paymentTime}` : '未记录付款时间', amount: money(expense.cents), payerName: ledger.members[expense.payer], people: expense.participants.map((index) => ledger.members[index] + (free.includes(index) ? '（受邀）' : '')).join('、') };
      }),
      rows, visibleRows: rows.filter((row) => row.visible), detail: null,
      transfers: result.transfers.map((transfer) => ({ from: result.accounts[transfer.from].representative || result.accounts[transfer.from].name, to: result.accounts[transfer.to].representative || result.accounts[transfer.to].name, fromColor: colorOf(result.accounts[transfer.from].name), toColor: colorOf(result.accounts[transfer.to].name), amount: money(transfer.cents) })),
    });
  },
  async onScreenshot() {
    if (this.data.busy || !this.data.ready) return;
    this.setData({ busy: true, error: '' });
    try {
      await saveReceipt(wx, this.data);
      wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      if (/auth deny|auth denied|authorize|permission/i.test(error.errMsg || error.message || '')) {
        wx.showModal({ title: '允许保存图片', content: '请在设置中允许保存到相册，再点一次截图。', confirmText: '去设置', success: (result) => { if (result.confirm) wx.openSetting({}); } });
      } else this.setData({ error: /cancel/i.test(error.errMsg || '') ? '' : '图片未保存，请重试' });
    } finally { this.setData({ busy: false }); }
  },
  onHelp() {
    wx.showModal({ title: '记账说明', showCancel: false, content: '分组按参与人数分摊，由选中的负责人统一收付款。受邀成员的费用由同一笔支出的其他成员分摊。\n截图仅保存结算内容，不代表已付款。分享的是当时的账目，重新分享会替换旧链接。' });
  },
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
    this.setData({ configuring: true, familyGroups: [], selectedCount: 0, draftMode: this.ledger.settlementMode || 'personal', familyDraft: this.ledger.members.map((name, index) => ({ name, family: this.ledger.familyNames ? this.ledger.familyNames[index] : '', representative: (this.ledger.familyRepresentatives || (this.ledger.familyNames || []).map((family, i, all) => all.indexOf(family) === i ? i : -1)).includes(index), free: (this.ledger.freeMembers || []).includes(index) })), error: '' });
    this.refreshGroups();
  },
  onDraftMode(event) {
    this.onClearFamilySelection();
    if (['personal', 'family'].includes(event.detail.value)) this.setData({ draftMode: event.detail.value, error: '' });
    if (this.data.draftMode === 'family') this.refreshGroups();
  },
  onFreeMembers(event) {
    const selected = event.detail.value.map(Number);
    this.setData({ familyDraft: this.data.familyDraft.map((item, index) => ({ ...item, free: selected.includes(index) })), error: '' });
    if (this.data.draftMode === 'family') this.refreshGroups();
  },
  onAddDraftMember(event) {
    if (this.data.ready || this.data.busy || this.data.familyDraft.length >= 20) return;
    const family = event.currentTarget.dataset.family || '';
    const draft = [...this.data.familyDraft, { name: '', family, free: false, representative: !this.data.familyDraft.some((item) => item.family === family) }];
    this.setData({ familyDraft: draft });
    if (this.data.draftMode === 'family') this.refreshGroups();
  },
  onDraftName(event) {
    if (this.data.ready) return;
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ familyDraft: this.data.familyDraft.map((item, i) => i === index ? { ...item, name: event.detail.value } : item) });
  },
  onDraftNameDone() { if (this.data.draftMode === 'family') this.refreshGroups(); },
  onRemoveDraftMember(event) {
    if (this.data.ready) return;
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ familyDraft: this.data.familyDraft.filter((item, i) => i !== index) });
    if (this.data.draftMode === 'family') this.refreshGroups();
  },
  onRepresentative(event) {
    if (this.data.readOnly || this.data.busy) return;
    const index = Number(event.detail.value);
    const member = this.data.familyDraft[index];
    if (!member) return;
    this.setData({ familyDraft: this.data.familyDraft.map((item, i) => item.family === member.family ? { ...item, representative: i === index } : item) });
    this.refreshGroups();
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
    const fallback = existing[0] || this.data.familyDraft.find((item) => item.family)?.family || nextGroupName([]);
    const draft = this.data.familyDraft.map((item) => ({ ...item, family: item.family || fallback }));
    const chosen = new Set();
    draft.forEach((item) => { if (item.representative && !chosen.has(item.family)) chosen.add(item.family); else item.representative = false; });
    draft.forEach((item) => { if (!chosen.has(item.family)) { item.representative = true; chosen.add(item.family); } });
    this.setData({ familyDraft: draft, familyGroups: buildGroups(draft, existing.length ? existing : [fallback]), selectedCount: draft.filter((item) => item.selected).length });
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
  onSelectFamilyMember(event) {
    if (this.data.readOnly || this.data.busy) return;
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ familyDraft: this.data.familyDraft.map((item, i) => i === index ? { ...item, selected: !item.selected } : item) });
    this.refreshGroups();
  },
  onClearFamilySelection() {
    this.setData({ familyDraft: this.data.familyDraft.map((item) => ({ ...item, selected: false })), selectedCount: 0 });
    if (this.data.familyGroups.length) this.refreshGroups();
  },
  onAssignFamily(event) {
    if (this.data.readOnly || this.data.busy || !this.data.selectedCount) return;
    const family = event.currentTarget.dataset.family;
    if (!this.data.familyGroups.some((group) => group.name === family)) return;
    this.setData({ familyDraft: this.data.familyDraft.map((item) => item.selected ? { ...item, family, selected: false } : item) });
    this.refreshGroups();
  },
  async onSaveConfiguration() {
    try {
      const names = this.data.draftMode === 'family' ? this.data.familyDraft.map((item) => item.family) : this.ledger.familyNames;
      let configured = configureSettlement(this.ledger, this.data.draftMode, names);
      if (this.data.draftMode === 'family') configured = configureRepresentatives(configured, this.data.familyDraft.map((item, index) => item.representative ? index : -1).filter((index) => index >= 0));
      const next = configureFreeMembers(configured, this.data.familyDraft.map((item, index) => item.free ? index : -1).filter((index) => index >= 0));
      if (await this.commit(next)) this.setData({ configuring: false });
    } catch (error) { this.setData({ error: error.message }); }
  },
  onCancelConfiguration() { this.onClearFamilySelection(); this.setData({ configuring: false, error: '' }); },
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
  onReset() { this.onNewBook(); },
  onCopy() {
    const lines = [this.data.title, this.data.settlementMode === 'family' ? '分组 AA' : '个人 AA', `总支出：¥${this.data.total}`, ...this.data.visibleRows.map((row) => `${row.name}${row.people ? `（${row.people}）` : ''}：垫付 ${row.paid}，分摊 ${row.share}，${row.label} ${row.balance}`), '转账方案（未记录付款状态）：', ...this.data.transfers.map((item) => `${item.from} → ${item.to}：¥${item.amount}`)];
    if (this.data.freeNames.length) lines.splice(2, 0, '受邀成员：' + this.data.freeNames.join('、') + '（参与项目，费用由该项目其他非受邀成员分摊）');
    if (!this.data.transfers.length) lines.push('无需转账');
    wx.setClipboardData({ data: lines.join('\n'), fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) });
  },
});
