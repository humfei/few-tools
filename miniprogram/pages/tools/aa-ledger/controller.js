const { formFeedback } = require('../../../utils/form-feedback');
const { STORAGE_KEY, amountToCents, money, createLedger, restoreLedger, summarize, validateExpense, paymentFields, parsePaymentTime, sortExpenses, configureSettlement, configureFreeMembers, expenseShares, configureRepresentatives } = require('../../../utils/aa-ledger');
const { request } = require('../../../utils/aa-cloud');
const { relativeTime } = require('../../../utils/relative-time');
const { authorizeInvitation, preparePrivateShare } = require('../../../utils/private-invitation');
const { saveReceipt, createInvitationCover } = require('../../../utils/aa-receipt');
const { publicReceipt } = require('../../../utils/aa-public-receipt');
const newBookMethods = require('./new-book');
const { bookModeMethods, newBookId, preferredLocalMode } = require('./book-mode');
const { profileMethods } = require('../../../utils/user-profile');
const { buildGroups, nextGroupName, assignGroup, GROUP_STYLES } = require('../../../utils/family-groups');

module.exports = (wx, settlementPage = false) => ({
  ...profileMethods(wx),
  ...newBookMethods(wx),
  ...bookModeMethods(wx),
  data: {
    localMode: false, cloudProblem: '', reconnecting: false,
    profile: {}, profileEditing: false, nicknameInput: '', avatarDraft: '', profileDirty: false, profileLoading: false, profileSaving: false, profileError: '', nicknameValid: true, invitationProfile: false, joining: false, privacyReady: false, privacyChecking: false, profileDiagnostic: '',
    inlineFocus: -1,
    newMemberPanel: false, newMemberIndex: -1, newMemberName: '', newMemberFamily: '', newMemberMe: false, newMemberError: '', newGroupPanel: false, newGroupName: '', newGroupOriginal: '', newGroupError: '', groupSuggestions: [], suggestionRound: 0, creatorPanel: false, createdInvite: false,
    invitedPanel: false, invitedChoices: [],
    memberMenu: -1, teamPanel: false, teamChoice: '', bindingMember: -1, invitationGroups: [],
    settlementPage, managementPage: false, invitationPanel: false, listMode: false, memberView: false, books: [], identity: {}, hideInvited: true, claimPanel: false, claimChoices: [], claimIndex: -1, bindingsPanel: false, bindings: [],
    identityPanel: false, identityName: '', identityGroup: '', identityError: '', identitySaving: false, ready: false, blocked: false, invitationUnavailable: false, invitationMessage: '', error: '', titleInput: '', namesInput: '',
    title: '', members: [], expenses: [], rows: [], transfers: [], transferStatus: {}, transferSaving: false, transferError: '', total: '0.00',
    tab: settlementPage ? 'settlement' : 'expenses', editing: false, editId: '', note: '', amount: '', payer: -1, participants: [], choices: [], paymentDate: '', paymentTime: '',
    settlementMode: 'personal', draftMode: 'personal', familyDraft: [], configuring: false, freeNames: [], freeNamesText: '',
    visibleRows: [], detail: null, sharePanel: false, transferPanel: false, memberIndex: null, creatorIndex: -1, memberAvatars: {}, overviewMembers: [], averageCents: null, personalStats: null, overviewSummary: null, averageCost: '0.00',
    familyGroups: [], memberBindings: [], selectedCount: 0, groupStyle: 0, groupStyles: GROUP_STYLES.map((item) => item.name),
    loading: false, busy: false, sharePreparing: false, shareError: '', bindingsLoading: false, readOnly: false, canAddExpense: false, editableExpenseIds: [], editorMembers: [], conflict: false, shareToken: '', shareReady: false, cloudReady: false,
  },
  cloudRequest(action, data) { return request(wx, action, data); },
  onLoad(options = {}) { return this.loadLedger(options); },
  async refreshLedger() {
    if (this.refreshingLedger) return;
    this.refreshingLedger = true;
    try { return await this.loadLedger(this.options, true); }
    finally { this.refreshingLedger = false; }
  },
  async loadLedger(options = {}, preserve = false) {
    if (!preserve) {
      this.invitationEpoch = (this.invitationEpoch || 0) + 1;
      this.invitationCache = null;
      this.setData({ sharePreparing: false, shareReady: false });
    }
    const firstLoad = !this.options;
    if (firstLoad) this.skipFirstShow = true;
    this.options = options;
    if (firstLoad && ((options.share && !options.invite) || options.tab === 'settlement')) this.setData({ tab: 'settlement' });
    if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: options.manage === '1' && options.id ? '成员管理' : options.id || options.member || options.share ? '账本明细' : options.new ? '新建账本' : 'AA账本' });
    // 旧版本地账本已停用，仅清理这一项，不读取或迁移到云端。
    try { wx.removeStorageSync(STORAGE_KEY); } catch (error) { /* 清理失败下次重试，不影响云端使用。 */ }
    const shared = Object.prototype.hasOwnProperty.call(options, 'share') || Object.prototype.hasOwnProperty.call(options, 'member');
    // 分享和参与入口只走云端。明细页按打开时的来源读写，不随其他页面切换。
    if (!preserve) {
      const localMode = !shared && (options.local === '1' || (!options.id && preferredLocalMode(wx)));
      this.setData({ localMode, cloudProblem: '' });
    }
    if (!preserve) this.setData({ managementPage: options.manage === '1' && !!options.id && !shared, invitationPanel: false, invitationUnavailable: false, invitationMessage: '', loading: true, blocked: false, error: '', cloudReady: false, readOnly: shared, canAddExpense: false, editableExpenseIds: [], memberView: Object.prototype.hasOwnProperty.call(options, 'member'), detail: null, identityPanel: false });
    if (!preserve && wx.hideShareMenu) wx.hideShareMenu();
    try {
      if (!shared && !options.id && !options.new) {
        this.setData({ listMode: true });
        await this.loadBooks(preserve);
        return;
      }
      this.setData({ listMode: false });
      if (options.new && !shared) {
        this.ledgerId = this.ledgerId || newBookId(this.data.localMode);
        this.revision = this.revision || 0;
        if (!this.data.localMode) {
          this.setData({ cloudReady: true });
          const problem = await this.loadProfile();
          if (problem && problem.cloudUnavailable) this.setData({ cloudProblem: problem.message });
        }
        this.initializeNewMembers();
        return;
      }
      if (shared) {
        if (!preserve && options.private === '1' && options.share) await authorizeInvitation(wx, this.cloudRequest.bind(this), options.share);
        if (options.share && !preserve) {
          const choices = await this.cloudRequest('joinOptions', { token: options.share });
          if (!choices.bound) {
            this.setData({ profile: choices.profile || {}, nicknameInput: choices.profile?.nickname || '', avatarDraft: '', profileError: '' });
            this.setData({ title: choices.title, identity: { status: 'unclaimed' }, claimChoices: choices.members, memberAvatars: choices.avatars || {}, claimRevision: choices.revision, claimPanel: true, claimIndex: -1, claimName: '', claimError: '', invitationProfile: false, ready: false, loading: false });
            return;
          }
        }
        const snapshot = options.member ? await this.cloudRequest('viewMember', { memberBook: options.member }) : await this.cloudRequest(options.invite ? 'viewInvitation' : 'viewShare', { token: options.share });
        this.memberBook = snapshot.memberBook || options.member || '';
        this.setData({ blocked: false, error: '', cloudProblem: '' });
        this.setData({ canAddExpense: !!snapshot.canAddExpense, editableExpenseIds: snapshot.editableExpenseIds || [] });
        this.setData({ transferStatus: snapshot.transferStatus || {}, identity: snapshot.identity || {}, hideInvited: snapshot.hideInvited !== false, memberAvatars: snapshot.avatars || {}, memberIndex: Number.isInteger(snapshot.memberIndex) ? snapshot.memberIndex : null, averageCents: Number.isInteger(snapshot.averageCents) ? snapshot.averageCents : null });
        this.ledger = restoreLedger(snapshot.ledger);
        this.render();
        const fields = paymentFields(snapshot.createdAt);
        this.setData({ invitationProfile: false, shareToken: options.share || '', snapshotTime: `${fields.paymentDate} ${fields.paymentTime}` });
        return;
      }
      this.ledgerId = options.id || 'legacy';
      const state = await this.bookRequest('load', { ledgerId: this.ledgerId });
      if (preserve && !state.ledger) { const error = new Error('账本已不存在'); error.code = 'NOT_FOUND'; throw error; }
      this.setData({ blocked: false, error: '' });
      this.revision = state.revision;
      this.pendingWrite = null;
      this.ledger = state.ledger ? restoreLedger(state.ledger) : null;
      this.setData({ transferStatus: state.transferStatus || {}, memberIndex: Number.isInteger(state.memberIndex) ? state.memberIndex : null, memberAvatars: state.avatars || {} });
      if (this.ledger) this.render();
      else this.setData({ ready: false });
      this.setData({ cloudReady: !this.data.localMode, shareToken: state.shareToken || '', shareReady: false, conflict: false, editing: false, configuring: false });
      if (this.ledger && this.data.managementPage) this.onConfigure();

    } catch (error) {
      if (shared) this.setData({ cloudProblem: error.cloudUnavailable ? error.message : '' });
      if (preserve && !['AUTH', 'PRIVATE', 'SHARE', 'CLAIM', 'NOT_FOUND'].includes(error.code)) {
        wx.showToast({ title: error.message || '更新失败，请稍后下拉重试', icon: 'none' });
        return false;
      }
      const invitationUnavailable = shared && ['PRIVATE', 'SHARE', 'CLAIM', 'NOT_FOUND'].includes(error.code);
      this.setData({ blocked: true, invitationUnavailable, invitationMessage: invitationUnavailable ? (['PRIVATE', 'CLAIM'].includes(error.code) ? error.message : '邀请已失效，请联系记账人重新邀请') : '', ...(invitationUnavailable ? { ready: false, invitationProfile: false } : {}), error: error.message || '账本读取失败，原记录未被覆盖' });
    } finally { this.setData({ loading: false }); this.prewarmInvitation(); }
  },
  onUnload() {
    this.loadingBooks = null;
    this.invitationEpoch = (this.invitationEpoch || 0) + 1;
  },
  prewarmInvitation() {
    const epoch = this.invitationEpoch;
    const run = () => {
      if (this.invitationEpoch !== epoch || !this.ledger || !this.data.ready || !this.data.cloudReady || this.data.cloudProblem || this.data.listMode || this.data.readOnly || this.data.managementPage || this.data.blocked || this.data.busy) return;
      this.onPrepareShare(true);
    };
    // 等页面和封面 canvas 就绪，不阻塞账本内容展示。
    if (wx.nextTick) wx.nextTick(run);
    else run();
  },
  onShow() {
    if (this.skipFirstShow) { this.skipFirstShow = false; return; }
    if (this.data.listMode) return this.loadBooks(!this.data.blocked, preferredLocalMode(wx, this.data.localMode));
  },
  async onPullDownRefresh() {
    try {
      if (this.data.busy || this.data.loading) return;
      if (this.data.editing || this.data.configuring || (this.options && this.options.new)) {
        wx.showToast({ title: '请先保存或取消编辑', icon: 'none' });
        return;
      }
      if (this.data.listMode) await this.loadBooks(!this.data.blocked);
      else if (this.data.ready && !this.data.blocked) await this.refreshLedger();
      else await this.onRetry();
    } finally { if (wx.stopPullDownRefresh) wx.stopPullDownRefresh(); }
  },
  onOpenBook(event) {
    const book = this.data.books.find((item) => item.id === event.currentTarget.dataset.id);
    if (!book || this.data.busy) return;
    wx.navigateTo({ url: `/pages/tools/aa-ledger/index?${book.joined ? 'member' : 'id'}=${encodeURIComponent(book.id)}${this.data.localMode ? '&local=1' : ''}` });
  },
  onManageBook(event) {
    const book = this.data.books.find((item) => item.id === event.currentTarget.dataset.id);
    if (!book || book.joined || this.data.busy) return;
    wx.navigateTo({ url: `/pages/tools/aa-ledger/index?id=${encodeURIComponent(book.id)}&manage=1${this.data.localMode ? '&local=1' : ''}` });
  },
  onDeleteBook(event) {
    if (this.data.busy || this.data.readOnly || !this.data.listMode) return;
    const book = this.data.books.find((item) => item.id === event.currentTarget.dataset.id);
    if (!book || book.joined) return;
    this.setData({ busy: true });
    wx.showModal({
      title: this.data.localMode ? '删除本地账本' : '删除账本',
      content: `删除「${book.title}」及全部支出？删除后无法恢复${this.data.localMode ? '。' : '，之前的分享也会停止。'}`,
      confirmText: '删除', confirmColor: '#a13924',
      success: async (result) => {
        if (!result.confirm) { this.setData({ busy: false }); return; }
        const key = `${book.id}:${book.revision}`;
        if (!this.pendingDeletion || this.pendingDeletion.key !== key) this.pendingDeletion = { key, requestId: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
        try {
          await this.bookRequest('delete', { ledgerId: book.id, revision: book.revision, requestId: this.pendingDeletion.requestId });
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
    wx.navigateTo({ url: '/pages/tools/aa-ledger/index?new=1' + (this.data.localMode ? '&local=1' : '') });
  },
  onBookList() {
    if (this.data.busy) return;
    const leave = () => wx.reLaunch({ url: '/pages/tools/aa-ledger/index' });
    if (this.data.editing || this.data.configuring || (!this.data.ready && (this.data.titleInput || this.data.namesInput || this.data.familyDraft.length))) {
      wx.showModal({ title: '返回账本列表', content: '未保存的内容会丢失，确定返回？', success: (result) => { if (result.confirm) leave(); } });
    } else leave();
  },
  async onClaimOpen() {
    if (this.data.busy || !this.data.readOnly || !this.options.share || ['confirmed', 'owner'].includes(this.data.identity.status)) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.cloudRequest('joinOptions', { token: this.options.share });
      this.setData({ profile: result.profile || {}, nicknameInput: result.profile?.nickname || '', avatarDraft: '', profileError: '' });
      this.setData({ claimChoices: result.members, memberAvatars: result.avatars || {}, claimRevision: result.revision, claimPanel: true, identityPanel: false, claimIndex: -1, claimName: '', claimError: '' });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  onClaimSelect(event) {
    if (this.data.busy) return;
    const choice = this.data.claimChoices.find(item => item.index === Number(event.detail.value));
    if (choice && !choice.bound) this.setData({ claimIndex: choice.index, claimName: choice.name, claimError: '' });
  },
  onClaimClose() { if (!this.data.busy && this.data.ready) this.setData({ claimPanel: false }); },
  onIdentityOpen() {
    if (this.data.busy || this.data.loading || !this.data.readOnly || this.data.identity.status === 'owner' || this.data.identity.readOnly) return;
    if (this.data.identity.status !== 'confirmed') return this.onClaimOpen();
    this.setData({ identityPanel: true, identityName: this.data.identity.name || (this.ledger && this.ledger.members[this.data.memberIndex]) || '', identityGroup: this.data.identity.groupName || '', identityError: '' });
  },
  onIdentityClose() { if (!this.data.identitySaving) this.setData({ identityPanel: false, identityError: '' }); },
  onIdentityField(event) {
    if (this.data.identitySaving) return;
    const field = event.currentTarget.dataset.field;
    if (['identityName', 'identityGroup'].includes(field)) this.setData({ [field]: event.detail.value, identityError: '' });
  },
  async onIdentitySave() {
    if (this.data.identitySaving || this.data.busy || !this.data.readOnly || this.data.identity.status !== 'confirmed' || this.data.identity.readOnly) return;
    const name = this.data.identityName.trim();
    const groupName = this.data.identityGroup.trim();
    if (!name || name.length > 12) { formFeedback(wx, this, { identityError: '名称请填写 1–12 字' }); return; }
    if (this.data.identity.canRenameGroup && (!groupName || groupName.length > 12)) { formFeedback(wx, this, { identityError: '组名请填写 1–12 字' }); return; }
    this.setData({ identitySaving: true, identityError: '' });
    try {
      await this.cloudRequest('updateMemberInfo', { ...(this.options.member ? { memberBook: this.options.member } : { token: this.options.share }), name, ...(this.data.identity.canRenameGroup ? { groupName } : {}) });
      this.setData({ identityPanel: false });
      await this.refreshLedger();
      if (!this.data.blocked) wx.showToast({ title: '已保存', icon: 'success' });
    } catch (error) { formFeedback(wx, this, { identityError: error.message || '保存失败，请重试' }); }
    finally { this.setData({ identitySaving: false }); }
  },
  onCopyClaimCode() {
    if (this.data.identity.status !== 'pending' || !this.data.identity.code) return;
    wx.setClipboardData({ data: String(this.data.identity.code) });
  },
  async onIdentityRefresh() {
    if (this.data.busy || this.data.loading) return;
    this.setData({ identityPanel: false });
    await this.onRetry();
    if (this.data.blocked) return;
    if (['confirmed', 'pending'].includes(this.data.identity.status)) this.onIdentityOpen();
    if (this.data.identity.status === 'confirmed') wx.showToast({ title: '已确认是你', icon: 'success' });
    else if (this.data.identity.status !== 'pending') wx.showToast({ title: '请重新选择自己', icon: 'none' });
  },
  onGroupStyle(event) { this.setData({ groupStyle: Number(event.detail.value) }); },
  onRenameGroup(event) {
    if (this.data.busy) return;
    const member = this.data.readOnly;
    if (member && (this.data.identity.status !== 'confirmed' || !this.data.identity.canRenameGroup)) return;
    const previous = member ? this.data.identity.groupName : event.currentTarget.dataset.family;
    if (!previous) return;
    const existing = member ? this.ledger.familyNames || [] : this.data.familyGroups.map((group) => group.name);
    const edit = (suggestion) => wx.showModal({ title: '修改组名', editable: true, content: suggestion, placeholderText: '填写组名（1–12 字）',
      success: async (result) => {
        if (!result.confirm || this.data.busy) return;
        const name = (result.content || '').trim();
        if (!name || name.length > 12) { wx.showToast({ title: '组名请填写 1–12 字', icon: 'none' }); return; }
        if (existing.some((group) => group !== previous && group === name)) { wx.showToast({ title: '这个组名已被使用', icon: 'none' }); return; }
        if (!member) {
          const draft = this.data.familyDraft.map((item) => item.family === previous ? { ...item, family: name } : item);
          this.setData({ shareReady: false, familyDraft: draft, familyGroups: buildGroups(draft, existing.map((group) => group === previous ? name : group)) });
          return;
        }
        this.setData({ busy: true, error: '' });
        try {
          await this.cloudRequest('renameGroup', { ...(this.options.member ? { memberBook: this.options.member } : { token: this.options.share }), name });
          await this.onRetry();
          if (this.options.member) wx.showToast({ title: '组名已修改', icon: 'success' });
          else wx.showModal({ title: '组名已修改', content: '账本已更新，当前分享保留原组名，记账人重新分享后显示新组名。', showCancel: false });
        } catch (error) { this.setData({ error: error.message }); }
        finally { this.setData({ busy: false }); }
      },
    });
    wx.showActionSheet({ itemList: ['自定义组名', ...GROUP_STYLES.map((item) => item.name)], success: ({ tapIndex }) => edit(tapIndex === 0 ? previous : nextGroupName(existing, tapIndex - 1)) });
  },
  onRenameSelf() {
    if (this.data.busy || !this.data.readOnly || this.data.identity.status !== 'confirmed' || this.data.identity.readOnly) return;
    wx.showModal({ title: '修改我的名称', editable: true, placeholderText: '填写新名字（1–12 字）',
      success: async (result) => {
        if (!result.confirm || this.data.busy) return;
        const name = (result.content || '').trim();
        if (!name || name.length > 12) { wx.showToast({ title: '名字请填写 1–12 字', icon: 'none' }); return; }
        this.setData({ busy: true, error: '' });
        try {
          await this.cloudRequest('renameSelf', { ...(this.options.member ? { memberBook: this.options.member } : { token: this.options.share }), name });
          if (this.options.member) { await this.onRetry(); wx.showToast({ title: '名称已修改', icon: 'success' }); }
          else wx.showModal({ title: '名称已修改', content: '账本已更新，已分享的结算单保留原名，记账人重新分享后会显示新名字。', showCancel: false });
        } catch (error) { this.setData({ error: error.message }); }
        finally { this.setData({ busy: false }); }
      },
    });
  },
  async onClaimSubmit() {
    if (this.data.busy || !this.data.readOnly || this.data.claimIndex < 0 || ['confirmed', 'owner'].includes(this.data.identity.status)) return;
    if (!this.data.avatarDraft && !this.data.profile.avatar) { formFeedback(wx, this, { claimError: '请先选择头像，方便大家认出你' }); return; }
    const nickname = (this.data.nicknameInput || '').trim() || this.data.claimName.slice(0, 10);
    if (!nickname || nickname.length > 10 || this.data.nicknameValid === false) { formFeedback(wx, this, { claimError: '昵称请填写 1–10 字' }); return; }
    this.setData({ busy: true, joining: true, error: '', claimError: '' });
    try {
      if (this.data.avatarDraft || nickname !== this.data.profile.nickname) {
        this.setData({ nicknameInput: nickname });
        await profileMethods(wx).onProfileSave.call(this);
        if (this.data.profileError || !this.data.profile.avatar) { this.setData({ claimError: this.data.profileError || '头像未保存成功，请重试' }); return; }
      }
      const result = await this.cloudRequest('joinMember', { token: this.options.share, index: this.data.claimIndex, revision: this.data.claimRevision });
      this.setData({ claimPanel: false, identityPanel: false });
      await this.onLoad({ member: result.memberBook });
      if (!this.data.blocked) wx.showToast({ title: '已加入账本', icon: 'success' });
    } catch (error) {
      if (error.code === 'CONFLICT') {
        try { const choices = await this.cloudRequest('joinOptions', { token: this.options.share }); this.setData({ claimChoices: choices.members, claimRevision: choices.revision, claimIndex: -1, claimName: '' }); } catch (_) { /* 保留错误供重试 */ }
      }
      formFeedback(wx, this, { claimError: error.message, claimPanel: true });
    }
    finally { this.setData({ busy: false, joining: false }); }
  },
  async onBindingsOpen() {
    if (this.data.localMode || this.data.busy || this.data.bindingsLoading || this.data.readOnly) return;
    this.setData({ bindingsLoading: true, error: '' });
    try {
      const result = await this.bookRequest('bindings', { ledgerId: this.ledgerId });
      if (this.data.localMode) return;
      this.setData({ bindings: result.claims });
      this.refreshMemberBindings();
    } catch (error) { if (!this.data.localMode) this.setData({ error: error.message }); }
    finally { this.setData({ bindingsLoading: false }); }
  },
  onBindingsClose() { this.setData({ bindingsPanel: false }); },
  onReviewClaim(event) {
    if (this.data.busy || this.data.readOnly) return;
    const { id, decision } = event.currentTarget.dataset;
    const claim = this.data.bindings.find((item) => item.id === id);
    if (!claim) return;
    wx.showModal({ title: decision === 'confirm' ? '确认成员身份' : '更新成员关联',
      content: decision === 'confirm' ? `请向本人核对确认码 ${claim.code}。确认这是「${claim.name}」的微信账号？` : decision === 'revoke' ? `仅解除「${claim.name}」的关联，其他成员不受影响。` : `拒绝「${claim.name}」的绑定申请？`,
      success: async (result) => {
        if (!result.confirm || this.data.busy) return;
        this.setData({ busy: true, error: '' });
        try {
          const response = await this.cloudRequest('reviewClaim', { ledgerId: this.ledgerId, claimId: id, decision });
          this.setData({ bindings: response.claims, bindingMember: -1 });
          if (this.data.configuring || this.data.invitationPanel) await this.reloadManagedMembers();
          else this.refreshMemberBindings();
        } catch (error) { this.setData({ error: error.message, bindingsPanel: false }); }
        finally { this.setData({ busy: false }); }
      },
    });
  },
  onRetry() { return this.onLoad(this.options); },
  onReloadCloud() {
    if (this.data.busy || this.data.loading) return;
    if (!this.data.editing && !this.data.configuring) return this.onRetry();
    wx.showModal({ title: '重新打开账本', content: '未保存的修改会丢失，是否重新打开？', success: (result) => { if (result.confirm) this.onRetry(); } });
  },
  onOwnLedger() { wx.reLaunch({ url: '/pages/tools/aa-ledger/index' }); },
  prepareInvitationCover() { return createInvitationCover(wx, this.ledger.title); },
  async onPrepareShare(background = false) {
    if (this.data.busy || this.data.sharePreparing || this.data.readOnly || !this.data.cloudReady) return;
    if (this.data.configuring && this.memberDraftOriginal !== this.memberDraftKey()) {
      if (background !== true) wx.showToast({ title: '请先保存成员设置', icon: 'none' });
      return;
    }
    const epoch = this.invitationEpoch;
    const ledgerId = this.ledgerId;
    const title = this.ledger.title;
    const cache = this.invitationCache;
    // 仅在当前账本页面短期复用；重载后重新获取，避免跨账号复用。

    const reusable = cache && cache.ledgerId === ledgerId && cache.shareToken === this.data.shareToken && cache.expiresAt > Date.now();

    if (reusable && this.invitationCover && this.invitationCover.title === title) {
      this.setData({ shareReady: true, shareImage: this.invitationCover.imageUrl, shareError: '' });
      return;
    }
    this.setData({ sharePreparing: true, shareError: '', shareReady: false });
    try {
      const [result, imageUrl] = await Promise.all([
        reusable ? Promise.resolve(cache) : this.cloudRequest('privateShare', { ledgerId, revision: this.revision }),
        this.invitationCover && this.invitationCover.title === title ? Promise.resolve(this.invitationCover.imageUrl) : this.prepareInvitationCover(),
      ]);
      if (this.invitationEpoch !== epoch || this.ledgerId !== ledgerId) return;
      if (!reusable) await preparePrivateShare(wx, result.activityId);
      if (this.invitationEpoch !== epoch || this.ledgerId !== ledgerId) return;

      this.invitationCover = { title, imageUrl };
      this.invitationCache = { ...result, ledgerId, expiresAt: reusable ? cache.expiresAt : Math.min(Date.now() + 10 * 60 * 1000, result.expiresAt ? result.expiresAt - 120000 : Date.now()) };
      this.setData({ shareToken: result.shareToken, shareImage: imageUrl, shareReady: true });
    } catch (error) {
      if (this.invitationEpoch !== epoch) return;
      this.invitationCache = null;
      this.setData({ shareError: error.message });
    } finally { if (this.invitationEpoch === epoch) this.setData({ sharePreparing: false }); }
  },
  onCloseShare() { this.setData({ sharePanel: false }); },
  onTransfersOpen() { if (this.data.ready && !this.data.busy) this.setData({ transferPanel: true }); },
  onTransfersClose() { this.setData({ transferPanel: false }); },
  onTransferStatus(event) {
    if (this.data.transferSaving) return;
    const index = Number(event.currentTarget.dataset.index);
    const item = this.data.transfers[index];
    if (!item || (this.data.readOnly && !item.canEdit)) return;
    const status = this.data.transferStatus;
    wx.showModal({ title: item.paid ? '取消已转账标记？' : '标记为已转账？', content: `${item.from} → ${item.to}，¥${item.amount}`, confirmText: '确定', success: async result => {
      if (!result.confirm || (this.data.readOnly && !item.canEdit) || this.data.transferSaving) return;
      this.setData({ transferSaving: true, transferError: '' });
      try {
        const saved = await this.bookRequest(this.data.readOnly ? 'setMemberTransferStatus' : 'setTransferStatus', { ...(this.data.readOnly ? { memberBook: this.memberBook } : { ledgerId: this.ledgerId }), index: this.data.readOnly ? status.indices[index] : index, key: status.key, version: status.version, paid: !item.paid });
        this.setData({ transferStatus: saved, transfers: this.data.transfers.map((row, i) => ({ ...row, paid: !!saved.paid[i] })) });
      } catch (error) { this.setData({ transferError: error.message || '保存失败，请重试' }); }
      finally { this.setData({ transferSaving: false }); }
    } });
  },
  onTransferName(event) {
    const name = event.currentTarget.dataset.name;
    if (name) wx.showModal({ title: '完整名称', content: name, showCancel: false, confirmText: '知道了' });
  },
  onShareAppMessage() {
    this.setData({ sharePanel: false });
    if (!this.data.shareToken || !this.data.shareReady) return { title: '几样工具，刚好够用', path: '/pages/index/index', imageUrl: '/assets/images/aa-invitation.png' };
    return { title: `邀请你加入「${this.data.title}」`, path: `/pages/tools/aa-ledger/index?share=${encodeURIComponent(this.data.shareToken)}&private=1&invite=1`, imageUrl: this.data.shareImage || '/assets/images/aa-invitation.png' };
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
    if (this.data.readOnly || this.data.busy || this.data.blocked || (!this.data.cloudReady && !this.data.localMode) || this.data.conflict) return false;
    try { if (ledger) summarize(ledger); } catch (error) { formFeedback(wx, this, { error: error.message }); return false; }
    const serialized = JSON.stringify({ ledger, creatorIndex: !this.data.ready ? this.data.creatorIndex : null });
    if (!this.pendingWrite || this.pendingWrite.serialized !== serialized) this.pendingWrite = { serialized, requestId: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
    this.setData({ busy: true, error: '' });
    try {
      const state = await this.bookRequest('save', { ledgerId: this.ledgerId, ledger, revision: this.revision, requestId: this.pendingWrite.requestId, ...(!this.data.ready ? { creatorIndex: this.data.creatorIndex, requireIdentity: true } : {}) });
      this.revision = state.revision;
      this.pendingWrite = null;
      if (this.ledgerId) this.options = { id: this.ledgerId, ...(this.data.localMode ? { local: '1' } : {}) };
      if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: '账本明细' });
      this.ledger = state.ledger;
      this.setData({ transferStatus: state.transferStatus || {} });
      if (Number.isInteger(state.memberIndex)) this.setData({ memberIndex: state.memberIndex });
      if (this.ledger) this.render();
      this.setData({ error: '', shareToken: state.shareToken || '', shareReady: false });
      return true;
    } catch (error) {
      formFeedback(wx, this, { error: error.message || '没有保存成功，请重试，已填写的内容还在', conflict: error.code === 'CONFLICT' });
      return false;
    } finally { this.setData({ busy: false }); if (!this.data.error) this.prewarmInvitation(); }
  },
  async onCreate() {
    try {
      const names = this.data.familyDraft.length ? this.data.familyDraft.map((item) => item.name) : this.data.namesInput.split(/[,，、\n]/);
      if (!Number.isInteger(this.data.creatorIndex) || this.data.creatorIndex < 0 || this.data.creatorIndex >= names.length) throw new Error('请选择你在名单中的姓名');
      let ledger = createLedger(this.data.titleInput, names);
      if (this.data.draftMode === 'family') ledger = configureSettlement(ledger, 'family', this.data.familyDraft.map((item) => item.family));
      if (ledger.settlementMode === 'family') ledger = configureRepresentatives(ledger, this.data.familyDraft.map((item, index) => item.representative ? index : -1).filter((index) => index >= 0));
      ledger = configureFreeMembers(ledger, this.data.familyDraft.map((item, index) => item.free ? index : -1).filter((index) => index >= 0));
      await this.commit(ledger);
    } catch (error) { formFeedback(wx, this, { error: error.message }); }
  },
  render() {
    const ledger = this.ledger;
    const result = summarize(ledger);
    const representatives = ledger.settlementMode === 'family'
      ? result.accounts.map(account => ledger.members.indexOf(account.representative)) : [];
    const overviewMembers = [...new Set([...representatives, ...ledger.members.map((_, index) => index)])]
      .filter(index => index >= 0).slice(0, 3)
      .map(index => ({ index, name: ledger.members[index], avatar: this.data.memberAvatars[index] || '' }));
    const myIndex = !this.data.readOnly || (['confirmed', 'owner'].includes(this.data.identity.status) && !this.data.hideInvited) ? this.data.memberIndex : null;
    const me = Number.isInteger(myIndex) ? result.members[myIndex] : null;
    const group = me && ledger.settlementMode === 'family' ? result.accounts.find((item) => item.name === ledger.familyNames[myIndex]) : null;
    const showPersonal = me && !(ledger.freeMembers || []).includes(myIndex);
    const responsible = group ? group.representative === ledger.members[myIndex] : true;
    const account = group || me;
    const overviewSummary = showPersonal ? {
      cost: money(me.share), paid: money(me.paid), groupCost: group ? money(group.share) : null,
      representative: group ? group.representative : '', responsible,
      balance: money(Math.abs(account.balance)),
      balanceLabel: account.balance === 0 ? '无需转账' : `${group ? '本组' : ''}${account.balance > 0 ? '应收' : '应付'}`,
      balanceTone: account.balance === 0 ? 'neutral' : account.balance > 0 ? 'receive' : 'pay',
    } : null;
    const privateIndices = this.data.readOnly && this.data.hideInvited ? ledger.freeMembers || [] : [];
    const publicNames = ledger.members.filter((_, index) => !privateIndices.includes(index));
    const colors = buildGroups(ledger.members.map((name, index) => ({ name, family: ledger.familyNames ? ledger.familyNames[index] : '' })));
    const colorOf = (name) => ledger.settlementMode === 'family' ? (colors.find((group) => group.name === name) || {}).color || '' : '';
    const rows = result.accounts.map((member, index) => ({ index, name: member.name, color: colorOf(member.name), people: member.people ? member.people.filter((name) => !this.data.readOnly || !this.data.hideInvited || publicNames.includes(name)).join('、') : '', paid: money(member.paid), share: money(member.share), balance: money(Math.abs(member.balance)), label: member.balance > 0 ? '应收' : member.balance < 0 ? '应付' : '已平', positive: member.balance > 0, visible: member.paid !== 0 || member.share !== 0 }));
    this.setData({
      overviewMembers, ready: true, title: ledger.title, members: this.data.readOnly ? publicNames : ledger.members, total: money(result.total), settlementMode: ledger.settlementMode || 'personal',
      averageCost: money(this.data.readOnly && this.data.averageCents !== null ? this.data.averageCents : Math.round(result.total / ledger.members.length)),
      overviewSummary,
      personalStats: me ? { cost: money(me.share), paid: money(me.paid), groupCost: group ? money(group.share) : null } : null,
      freeNames: (this.data.readOnly && this.data.hideInvited ? [] : ledger.freeMembers || []).map((index) => ledger.members[index]),
      freeNamesText: (this.data.readOnly && this.data.hideInvited ? [] : ledger.freeMembers || []).map((index) => ledger.members[index]).join('、'),
      expenses: sortExpenses(ledger.expenses, 'timeline').map((expense) => {
        const fields = expense.paidAt === undefined ? null : paymentFields(expense.paidAt);
        const relativePayment = relativeTime(expense.paidAt);
        const free = ledger.freeMembers || [];
        const myShare = me ? expenseShares(ledger, expense).find((item) => item.index === myIndex) : null;
        return { ...expense, canEdit: !this.data.readOnly || this.data.editableExpenseIds.includes(expense.id), relativePayment, payerAvatar: this.data.memberAvatars[expense.payer] || '', myShare: me ? money(myShare ? myShare.cents : 0) : null, payingCount: expense.participants.filter((index) => !free.includes(index)).length, paymentLabel: fields ? `${fields.paymentDate} ${fields.paymentTime}` : '未记录付款时间', amount: money(expense.cents), payerName: ledger.members[expense.payer], people: expense.participants.map((index) => ledger.members[index] + (free.includes(index) ? '（受邀）' : '')).join('、') };
      }),
      rows, visibleRows: rows.filter((row) => row.visible), detail: null,
      transfers: result.transfers.map((transfer, index) => {
        const from = result.accounts[transfer.from].representative || result.accounts[transfer.from].name;
        const to = result.accounts[transfer.to].representative || result.accounts[transfer.to].name;
        return { from, to, canEdit: !this.data.readOnly || !!(this.data.transferStatus.editable || [])[index], paid: !!(this.data.transferStatus.paid || [])[index], fromAvatar: this.data.memberAvatars[ledger.members.indexOf(from)] || '', toAvatar: this.data.memberAvatars[ledger.members.indexOf(to)] || '', fromColor: colorOf(result.accounts[transfer.from].name), toColor: colorOf(result.accounts[transfer.to].name), amount: money(transfer.cents) };
      }),
    });
  },
  async onScreenshot() {
    if (this.data.busy || !this.data.ready) return;
    this.setData({ busy: true, error: '' });
    try {
      await saveReceipt(wx, publicReceipt(this.data));
      wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      if (/auth deny|auth denied|authorize|permission/i.test(error.errMsg || error.message || '')) {
        wx.showModal({ title: '允许保存图片', content: '请在设置中允许保存到相册，再点一次截图。', confirmText: '去设置', success: (result) => { if (result.confirm) wx.openSetting({}); } });
      } else this.setData({ error: /cancel/i.test(error.errMsg || '') ? '' : '图片未保存，请重试' });
    } finally { this.setData({ busy: false }); }
  },
  async onMembersOpen() {
    if (this.data.localMode || !this.data.ready || !this.ledger || this.data.loading || this.data.busy || this.data.readOnly || this.data.editing || this.data.configuring) return;
    this.onConfigure();
    this.setData({ configuring: false, invitationPanel: true });
    await Promise.all([this.onBindingsOpen(), this.onPrepareShare()]);
  },
  memberDraftKey() {
    return JSON.stringify({ mode: this.data.draftMode, members: this.data.familyDraft.map(({ name, family, free, representative }) => ({ name, family, free, representative })) });
  },
  refreshMemberBindings() {
    const grouped = this.ledger.settlementMode === 'family';
    const names = grouped ? [...new Set(this.ledger.familyNames)] : ['成员'];
    const colors = buildGroups(this.ledger.members.map((name, index) => ({ name, family: this.ledger.familyNames ? this.ledger.familyNames[index] : '' })));
    const invitationGroups = names.map(name => ({ name, color: (colors.find(group => group.name === name) || {}).color || '', grouped, members: this.ledger.members.flatMap((member, index) => !grouped || this.ledger.familyNames[index] === name ? [{ name: member, index }] : []) }));
    this.setData({ invitationGroups, memberBindings: this.ledger.members.map((name, index) => ({
      own: index === this.data.memberIndex,
      confirmed: this.data.bindings.some((claim) => claim.name === name && claim.status === 'confirmed'),
      pending: this.data.bindings.some((claim) => claim.name === name && claim.status === 'pending'),
      claims: this.data.bindings.filter((claim) => claim.name === name),
    })) });
  },
  async onInvitationContinue(event) {
    if (this.data.joining || this.data.profileSaving || this.data.loading) return;
    if (event && event.detail && event.detail.value && typeof event.detail.value.nickname === 'string') this.setData({ nicknameInput: event.detail.value.nickname });
    if (!this.data.avatarDraft && !this.data.profile.avatar) { formFeedback(wx, this, { profileError: '请选择头像' }); return; }
    this.setData({ joining: true });
    try {
      await profileMethods(wx).onProfileSave.call(this);
      if (!this.data.profileError && this.data.profile.nickname && this.data.profile.avatar) await this.onRetry();
    } finally { this.setData({ joining: false }); }
  },
  onMemberEdit(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ memberMenu: this.data.memberMenu === index ? -1 : index });
  },
  onMemberRepresentative() {
    this.onRepresentative({ detail: { value: this.data.memberMenu } });
    this.setData({ memberMenu: -1 });
  },
  onMemberTeamOpen() {
    const member = this.data.familyDraft[this.data.memberMenu];
    if (!member) return;
    this.setData({ teamPanel: true, teamChoice: member.family });
  },
  onMemberTeamChoice(event) { this.setData({ teamChoice: event.detail.value }); },
  onMemberTeamClose() { this.setData({ teamPanel: false, memberMenu: -1 }); },
  onMemberTeamSave() {
    if (!this.data.familyGroups.some((group) => group.name === this.data.teamChoice)) return;
    this.moveToFamily(this.data.memberMenu, this.data.teamChoice);
    this.onMemberTeamClose();
  },
  onMemberBindingOpen(event) {
    if (this.data.bindingsLoading) return;
    if (this.data.busy) return;
    if (this.memberDraftOriginal !== this.memberDraftKey()) { wx.showToast({ title: '请先保存成员设置', icon: 'none' }); return; }
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ bindingMember: index, memberMenu: -1 });
  },
  onMemberBindingClose() { this.setData({ bindingMember: -1 }); },
  async reloadManagedMembers() {
    const state = await this.cloudRequest('load', { ledgerId: this.ledgerId });
    this.ledger = restoreLedger(state.ledger);
    this.setData({ transferStatus: state.transferStatus || {} });
    this.revision = state.revision;
    this.pendingWrite = null;
    this.setData({ memberAvatars: state.avatars || {}, memberIndex: state.memberIndex, shareReady: false });
    this.render();
    this.onConfigure(true);
    if (this.data.invitationPanel) this.setData({ configuring: false });
  },
  onMembersAction(event) {
    const { action, id, decision } = event.detail;
    if (this.data.busy) return;
    if (action === 'settings') { this.setData({ shareReady: false }); return; }
    if (action === 'invite') return this.onPrepareShare();
    if (action === 'refresh') return this.onBindingsOpen();
    if (action === 'review') return this.onReviewClaim({ currentTarget: { dataset: { id, decision } } });
    if (action === 'close') {
      if (this.data.invitationPanel) { this.setData({ invitationPanel: false, bindingMember: -1, error: '' }); return; }
      if (this.memberDraftOriginal !== this.memberDraftKey()) {
        wx.showModal({ title: '放弃修改？', content: '成员设置尚未保存。', success: (result) => { if (result.confirm) this.onCancelConfiguration(); } });
      } else this.onCancelConfiguration();
    }
  },
  onCloseDetail() { this.setData({ detail: null }); },
  onPreventMove() {},
  onExpenseDetail(event) {
    const expense = this.ledger.expenses.find((item) => item.id === event.currentTarget.dataset.id);
    if (!expense) return;
    const shares = expenseShares(this.ledger, expense).map((item) => ({ ...item, amount: money(item.cents), family: this.ledger.settlementMode === 'family' ? this.ledger.familyNames[item.index] : '' }));
    const grouped = this.ledger.settlementMode === 'family';
    const allGroups = buildGroups(this.ledger.members.map((name, index) => ({ name, family: this.ledger.familyNames?.[index] || '' })));
    const groups = grouped ? allGroups.map((group) => ({ name: group.name, color: group.color, members: shares.filter((item) => item.family === group.name) })).filter((group) => group.members.length) : [{ name: '', members: shares }];
    const canEdit = !this.data.readOnly || (this.data.canAddExpense && this.data.editableExpenseIds.includes(expense.id));
    this.setData({ detail: { id: expense.id, canEdit, canDelete: !this.data.readOnly, groups, title: expense.note, subtitle: `${this.ledger.members[expense.payer]} 垫付 · 总额 ¥${money(expense.cents)}`, expenses: [{ id: expense.id, shares }] } });
  },
  onAccountDetail(event) {
    const row = this.data.rows[Number(event.currentTarget.dataset.index)];
    if (!row) return;
    const ledger = this.ledger;
    const indices = ledger.members.map((name, index) => (ledger.settlementMode === 'family' ? ledger.familyNames[index] === row.name : name === row.name) ? index : -1).filter((index) => index >= 0);
    const expenses = sortExpenses(ledger.expenses, 'timeline').filter((expense) => indices.includes(expense.payer) || expense.participants.some((index) => indices.includes(index))).map((expense) => {
      const shares = expenseShares(ledger, expense).filter((item) => indices.includes(item.index));
      return { id: expense.id, note: expense.note, paid: money(indices.includes(expense.payer) ? expense.cents : 0), share: money(shares.reduce((sum, item) => sum + item.cents, 0)), shares: shares.map((item) => ({ ...item, amount: money(item.cents) })) };
    });
    this.setData({ detail: { title: `${row.name} · 分摊明细`, subtitle: `垫付 ¥${row.paid} / 分摊 ¥${row.share}`, expenses } });
  },
  onConfigure(force = false) {
    if (this.data.readOnly || (this.data.busy && force !== true)) return;
    this.setData({ configuring: true, memberMenu: -1, inlineFocus: -1, familyGroups: [], selectedCount: 0, draftMode: this.ledger.settlementMode || 'personal', familyDraft: this.ledger.members.map((name, index) => ({ name, family: this.ledger.familyNames ? this.ledger.familyNames[index] : '', representative: (this.ledger.familyRepresentatives || (this.ledger.familyNames || []).map((family, i, all) => all.indexOf(family) === i ? i : -1)).includes(index), free: (this.ledger.freeMembers || []).includes(index) })), error: '' });
    this.refreshGroups();
    this.memberDraftOriginal = this.memberDraftKey();
    this.refreshMemberBindings();
  },
  onDraftMode(event) {
    this.onClearFamilySelection();
    if (['personal', 'family'].includes(event.detail.value)) this.setData({ draftMode: event.detail.value, error: '' });
    if (this.data.draftMode === 'family') {
      if (!this.data.ready) this.ensureNewGroups();
      this.refreshGroups();
    }
  },
  onInvitedOpen() {
    if (this.data.busy || this.data.readOnly) return;
    this.setData({ invitedPanel: true, invitedChoices: this.data.familyDraft.map((item, index) => ({ index, name: item.name || `成员${index + 1}`, checked: !!item.free })) });
  },
  onInvitedChange(event) {
    const selected = new Set(event.detail.value.map(Number));
    this.setData({ invitedChoices: this.data.invitedChoices.map((item) => ({ ...item, checked: selected.has(item.index) })) });
  },
  onInvitedClose() { this.setData({ invitedPanel: false, invitedChoices: [] }); },
  onInvitedSave() {
    this.onFreeMembers({ detail: { value: this.data.invitedChoices.filter((item) => item.checked).map((item) => String(item.index)) } });
    this.onInvitedClose();
  },
  onFreeMembers(event) {
    const selected = event.detail.value.map(Number);
    this.setData({ shareReady: false, familyDraft: this.data.familyDraft.map((item, index) => ({ ...item, free: selected.includes(index) })), error: '' });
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
  onCreatorSelect(event) { if (!this.data.ready) this.setData({ creatorIndex: Number(event.detail.value) }); },
  onRemoveDraftMember(event) {
    if (this.data.readOnly || this.data.busy) return;
    const index = Number(event.currentTarget.dataset.index);
    if (this.data.ready && index < this.ledger.members.length) { wx.showToast({ title: '已有成员需保留，以免影响历史账目和绑定', icon: 'none' }); return; }
    const selected = this.data.creatorIndex;
    this.setData({ shareReady: false, familyDraft: this.data.familyDraft.filter((item, i) => i !== index), creatorIndex: selected === index ? -1 : selected > index ? selected - 1 : selected });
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
    this.setData({ shareReady: false, familyDraft: draft, familyGroups: buildGroups(draft, existing.length ? existing : [fallback]), selectedCount: draft.filter((item) => item.selected).length });
  },
  onAddFamily() {
    this.releaseMemberFocus();
    if (this.data.familyGroups.length >= 20) { this.setData({ error: '最多设置 20 个分组' }); return; }
    const names = this.data.familyGroups.map((group) => group.name);
    this.setData({ familyGroups: buildGroups(this.data.familyDraft, [...names, nextGroupName(names, this.data.groupStyle)]), error: '' });
  },
  onRemoveFamily(event) {
    this.releaseMemberFocus();
    const name = event.currentTarget.dataset.family;
    if (this.data.familyGroups.length <= 1 || this.data.familyDraft.some((item) => item.family === name)) return;
    this.setData({ familyGroups: buildGroups(this.data.familyDraft, this.data.familyGroups.filter((group) => group.name !== name).map((group) => group.name)) });
  },
  moveToFamily(index, family) {
    this.releaseMemberFocus();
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
      if (!this.cleanNewMembers()) return;
      const base = { ...this.ledger, members: this.data.familyDraft.map(item => item.name) };
      const names = this.data.familyDraft.map((item) => item.family);
      let configured = configureSettlement(base, this.data.draftMode, names);
      if (this.data.draftMode === 'family') configured = configureRepresentatives(configured, this.data.familyDraft.map((item, index) => item.representative ? index : -1).filter((index) => index >= 0));
      const next = configureFreeMembers(configured, this.data.familyDraft.map((item, index) => item.free ? index : -1).filter((index) => index >= 0));
      if (await this.commit(next)) {
        this.setData({ configuring: false });
        if (this.data.managementPage && wx.navigateBack) wx.navigateBack();
      }
    } catch (error) { formFeedback(wx, this, { error: error.message }); }
  },
  onCancelConfiguration() { if (this.data.managementPage) { wx.navigateBack(); return; } this.onClearFamilySelection(); this.setData({ configuring: false, memberMenu: -1, bindingMember: -1, teamPanel: false, invitedPanel: false, error: '' }); },
  onTab(event) {
    const tab = event.currentTarget.dataset.tab;
    if (this.data.busy || this.data.editing || this.data.configuring || !['expenses', 'settlement'].includes(tab)) return;
    this.setData({ tab, detail: null });
  },
  async onAdd(event) {
    if (this.data.busy || (this.data.readOnly && !this.data.canAddExpense)) return;
    const selectedId = event.currentTarget.dataset.id;
    if (this.data.readOnly && selectedId && !this.data.editableExpenseIds.includes(selectedId)) return;
    if (this.data.readOnly) {
      this.setData({ busy: true, error: '' });
      try { this.expenseEditor = await this.bookRequest('memberExpenseEditor', { memberBook: this.memberBook, ...(selectedId ? { expenseId: selectedId } : {}) }); }
      catch (error) { this.setData({ error: error.message }); return; }
      finally { this.setData({ busy: false }); }
    } else this.expenseEditor = this.ledger;
    const source = this.expenseEditor;
    this.pendingMemberWrite = null;
    this.newExpenseId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const id = event.currentTarget.dataset.id;
    const expense = source.expenses.find((item) => item.id === id);
    const participants = expense ? expense.participants.slice() : source.members.map((name, index) => index);
    const fields = expense && expense.paidAt === undefined ? { paymentDate: '', paymentTime: '' } : paymentFields(expense ? expense.paidAt : Date.now());
    this.setData({ ...fields, detail: null, editorMembers: source.members, editing: true, editId: expense ? expense.id : '', note: expense ? expense.note : '', amount: expense ? money(expense.cents) : '', payer: expense ? expense.payer : -1, participants, error: '', choices: source.members.map((name, index) => ({ name, index, checked: participants.includes(index), free: (source.freeMembers || []).includes(index) })) });
  },
  onPayer(event) { this.setData({ payer: Number(event.detail.value) }); },
  onParticipants(event) {
    const source = this.expenseEditor || this.ledger;
    const participants = event.detail.value.map(Number);
    this.setData({ participants, choices: source.members.map((name, index) => ({ name, index, checked: participants.includes(index), free: (source.freeMembers || []).includes(index) })) });
  },
  onCancel() { if (!this.data.busy) this.setData({ editing: false, error: '' }); },
  async onSave() {
    if (this.data.busy) return;
    const source = this.expenseEditor || this.ledger;
    try {
      if (!this.data.editId && (source.expenseCount || source.expenses.length) >= 1000) throw new Error('单个账本最多记录 1000 笔');
      if (this.data.payer < 0) throw new Error('请选择垫付人');
      const previous = source.expenses.find((item) => item.id === this.data.editId);
      const keepUnknown = previous && previous.paidAt === undefined && !this.data.paymentDate && !this.data.paymentTime;
      const payment = keepUnknown ? {} : { paidAt: parsePaymentTime(this.data.paymentDate, this.data.paymentTime) };
      const expense = validateExpense({ ...payment, id: this.data.editId || this.newExpenseId, note: this.data.note.trim(), cents: amountToCents(this.data.amount), payer: this.data.payer, participants: this.data.participants.slice() }, source.members.length);
      if (this.data.readOnly) {
        if (!this.data.canAddExpense) return;
        const serialized = JSON.stringify(expense);
        if (!this.pendingMemberWrite || this.pendingMemberWrite.serialized !== serialized) this.pendingMemberWrite = { serialized, requestId: Date.now() + '-' + Math.random().toString(36).slice(2) };
        this.setData({ busy: true, error: '' });
        try {
          await this.bookRequest('saveMemberExpense', { memberBook: this.memberBook, expense, expenseId: this.data.editId, revision: source.revision, requestId: this.pendingMemberWrite.requestId });
          this.pendingMemberWrite = null;
          this.setData({ editing: false });
          await this.refreshLedger();
        } finally { this.setData({ busy: false }); }
        return;
      }
      const expenses = this.data.editId ? source.expenses.map((item) => item.id === expense.id ? expense : item) : [...source.expenses, expense];
      if (await this.commit({ ...this.ledger, expenses })) this.setData({ editing: false });
    } catch (error) { formFeedback(wx, this, { error: error.message }); }
  },
  onDelete(event) {
    if (this.data.readOnly || this.data.busy) return;
    const id = event.currentTarget.dataset.id;
    return wx.showModal({ title: '删除这笔支出', content: '删除后会重新计算分摊和转账方案。', success: async (result) => {
      if (result.confirm) {
        const saved = await this.commit({ ...this.ledger, expenses: this.ledger.expenses.filter((item) => item.id !== id) });
        if (saved || this.data.cloudProblem) this.onCloseDetail();
      }
    } });
  },
  onReset() { this.onNewBook(); },
  onCopy() {
    const data = publicReceipt(this.data);
    const lines = [data.title, `总支出：¥${data.total}`, '转账方案：', ...data.transfers.map((item) => `${item.from} → ${item.to}：¥${item.amount}`)];
    if (!data.transfers.length) lines.push('无需转账');
    lines.push('分摊明细：', ...data.visibleRows.map((row) => `${row.name}：垫付 ${row.paid}，分摊 ${row.share}，${row.label} ${row.balance}`), '以上为结算建议，不代表已付款');
    wx.setClipboardData({ data: lines.join('\n'), fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) });
  },
});
