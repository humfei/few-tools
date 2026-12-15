const { money, paymentFields } = require('../../../utils/aa-ledger');
const { localRequest } = require('../../../utils/aa-local');

const MODE_KEY = 'few-tools:aa-mode:v1';
const sessionModes = new WeakMap();

function newBookId(local) {
  return (local ? 'local-' : '') + Date.now() + '-' + Math.random().toString(36).slice(2);
}

function preferredLocalMode(wx, fallback = false) {
  if (sessionModes.has(wx)) return sessionModes.get(wx);
  try { return wx.getStorageSync(MODE_KEY) === 'local'; }
  catch (error) { return fallback; }
}

function rememberMode(wx, local) {
  try {
    wx.setStorageSync(MODE_KEY, local ? 'local' : 'cloud');
    sessionModes.delete(wx);
    return '';
  } catch (error) {
    // 偏好写入失败也应允许打开已有账本。账本本身写入失败仍会单独报错。
    sessionModes.set(wx, local);
    return '无法记住模式选择，本次切换仅在小程序重启前有效';
  }
}

function bookModeMethods(wx) {
  return {
    async bookRequest(action, data) {
      if (this.data.localMode) return localRequest(wx, action, data);
      try {
        const result = await this.cloudRequest(action, data);
        if (this.data.cloudProblem) this.setData({ cloudProblem: '', error: '' });
        return result;
      } catch (error) {
        if (this.data.localMode) throw error;
        this.setData({ cloudProblem: error.cloudUnavailable ? error.message : '' });
        if (error.cloudUnavailable && !this.data.loading && wx.pageScrollTo) {
          wx.pageScrollTo({ scrollTop: 0, duration: 200 });
        }
        throw error;
      }
    },
    async loadBooks(preserve = false, local = this.data.localMode) {
      const switching = local !== this.data.localMode;
      if (this.loadingBooks && !switching) return;
      const operation = {};
      this.loadingBooks = operation;
      if (switching) this.setData({ busy: true });
      else if (!preserve) this.setData({ loading: true, blocked: false, error: '' });
      try {
        // 明细页可能在后台刷新期间切到了本地模式，丢弃旧列表的迟到响应。
        const state = local ? localRequest(wx, 'list') : await this.cloudRequest('list');
        if (this.loadingBooks !== operation) return;
        const books = state.books.map(item => ({
          ...item, amount: money(item.total), date: item.updatedAt ? paymentFields(item.updatedAt).paymentDate : '',
        }));
        const warning = switching ? rememberMode(wx, local) : '';
        if (switching) this.pendingDeletion = null;
        this.setData({
          books, localMode: local, cloudReady: !local, blocked: false,
          cloudProblem: '', error: state.warning || warning,
        });
      } catch (error) {
        if (this.loadingBooks !== operation) return;
        const message = error.message || '账本暂时打不开，请重试';
        if (switching) {
          this.setData({ error: local ? message : message + '，已保留本地模式' });
        } else {
          this.setData({ blocked: !preserve, error: message, cloudProblem: error.cloudUnavailable ? message : '' });
        }
      } finally {
        if (this.loadingBooks === operation) {
          this.loadingBooks = null;
          this.setData({ loading: false, ...(switching ? { busy: false } : {}) });
        }
      }
    },
    async onRetryConnection() {
      if (this.data.reconnecting || this.data.loading || this.data.busy || this.data.editing || this.data.configuring) return;
      this.setData({ reconnecting: true });
      try {
        if (this.data.listMode) await this.loadBooks(!this.data.blocked);
        else if (this.data.blocked) await this.onRetry();
        else if (this.data.ready) await this.refreshLedger();
      } finally { this.setData({ reconnecting: false }); }
    },
    onSwitchMode() {
      if (this.data.loading || this.data.busy || this.data.transferSaving || this.refreshingLedger) return;
      if (this.data.localMode) {
        if (this.data.listMode) return this.loadBooks(true, false);
        return;
      }
      const ownPage = !this.data.listMode && !this.data.readOnly && !this.data.blocked;
      const copy = ownPage && this.data.ready && !!this.ledger;
      const draft = ownPage && !this.data.ready;
      const explanation = copy ? '将已加载的账目另存为独立副本。当前编辑内容会保留，请切换后再保存。'
        : draft ? '保留当前表单，创建后只存到本机。'
          : '打开独立的本地账本列表，云端账本不会自动下载。';
      wx.showModal({
        title: copy ? '另存为本地账本？' : '切换到本地模式？',
        content: explanation + '本地账本不支持邀请或同步，清理小程序数据或更换手机后可能丢失。',
        confirmText: copy ? '另存本地' : '切换',
        success: ({ confirm }) => {
          if (!confirm || this.data.busy || this.data.loading) return;
          if (this.data.listMode) return this.loadBooks(true, true);
          if (copy || draft) {
            try { this.useLocalDraft(); }
            catch (error) { this.setData({ error: error.message }); }
          } else {
            const warning = rememberMode(wx, true);
            if (warning) wx.showToast({ title: warning, icon: 'none' });
            wx.navigateTo({
              url: '/pages/tools/aa-ledger/index',
              fail: () => this.setData({ error: '请返回首页，重新打开 AA 账本进入本地模式' }),
            });
          }
        },
      });
    },
    useLocalDraft() {
      if (this.data.localMode || this.data.readOnly || this.data.blocked || this.data.listMode) return;
      const ledgerId = newBookId(true);
      const state = this.data.ready ? localRequest(wx, 'copy', {
        ledgerId, ledger: this.ledger, creatorIndex: this.data.memberIndex, paid: this.data.transferStatus.paid,
      }) : null;
      const warning = rememberMode(wx, true);
      this.invitationEpoch += 1;
      this.invitationCache = null;
      this.ledgerId = ledgerId;
      this.pendingWrite = null;
      this.revision = state ? state.revision : 0;
      this.options = state ? { id: ledgerId, local: '1', manage: this.options.manage } : { new: '1', local: '1' };
      this.setData({
        localMode: true, cloudReady: false, cloudProblem: '', error: warning, conflict: false,
        sharePreparing: false, shareReady: false, shareToken: '', shareError: '', profile: {},
        memberAvatars: {}, bindings: [], memberBindings: [], invitationGroups: [],
        transferStatus: state ? state.transferStatus : {}, transferError: '',
      });
      if (state) {
        this.ledger = state.ledger;
        if (this.data.editing) this.expenseEditor = state.ledger;
        this.render();
        wx.showToast({ title: this.data.editing || this.data.configuring ? '已另存，请继续保存修改' : '已另存到本地', icon: 'none' });
      }
    },
  };
}

module.exports = { bookModeMethods, newBookId, preferredLocalMode };
