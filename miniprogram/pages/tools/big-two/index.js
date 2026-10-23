const { withTheme } = require('../../../utils/theme');
const { formFeedback } = require('../../../utils/form-feedback');
const { STORAGE_KEY, createState, parseRoundInput, updatePlayers, summarize, restoreState, archiveSession } = require('../../../utils/big-two');

function timeLabel(time) {
  const date = new Date(time);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function rowsFor(players, rounds) {
  const { totals, scores } = summarize(rounds);
  return players.map((name, index) => ({ name, avatar: /^玩家[1-4]$/.test(name) ? name.slice(-1) : Array.from(name)[0], total: totals[index], score: scores[index], label: scores[index] > 0 ? `+${scores[index]}` : String(scores[index]) }));
}

Page(withTheme(wx, {
  data: {
    tab: 'current', players: [], rounds: [], rows: [], history: [], detailSession: null,
    form: ['', '', '', ''], editing: false, preview: false, managing: false, playerDraft: [], keyboardHeight: 0, error: '', blocked: false,
  },

  onLoad() {
    try {
      const stored = wx.getStorageSync(STORAGE_KEY);
      this.state = stored === '' || stored === undefined ? createState() : restoreState(stored);
      this.render();
    } catch (error) {
      this.setData({ blocked: true, error: error.message || '无法读取本地记录，请重新进入工具' });
    }
  },

  render() {
    this.setData({
      players: this.state.players,
      rounds: this.state.rounds.map((counts, index) => ({ number: index + 1, counts })),
      rows: rowsFor(this.state.players, this.state.rounds),
      history: this.state.history.map((session) => ({
        id: session.id, time: timeLabel(session.time), count: session.rounds.length,
        rows: rowsFor(session.players, session.rounds),
        rounds: session.rounds.map((counts, index) => ({ number: index + 1, counts })),
      })),
    });
  },

  commit(next) {
    try {
      wx.setStorageSync(STORAGE_KEY, next);
      this.state = next;
      this.render();
      this.setData({ error: '' });
      return true;
    } catch (error) {
      formFeedback(wx, this, { error: '保存失败，请检查本机存储空间后重试；本次操作尚未保存。' });
      return false;
    }
  },

  onTab(event) {
    this.setData({ tab: event.currentTarget.dataset.tab });
  },

  onDetails(event) {
    const session = this.data.history.find((item) => item.id === event.currentTarget.dataset.id);
    if (!session) return;
    this.setData({ detailSession: session, editing: false, preview: false, managing: false, keyboardHeight: 0, error: '' });
  },

  onEditPlayers() {
    this.setData({ managing: true, error: '', playerDraft: this.data.rows.map((row, index) => ({ name: row.avatar, index })) });
  },

  onPlayerInput(event) {
    const playerDraft = this.data.playerDraft.map((item) => ({ ...item }));
    playerDraft[Number(event.currentTarget.dataset.index)].name = event.detail.value;
    this.setData({ playerDraft });
  },

  onMovePlayer(event) {
    const index = Number(event.currentTarget.dataset.index);
    const offset = Number(event.currentTarget.dataset.offset);
    const target = index + offset;
    if (!Number.isInteger(index) || ![-1, 1].includes(offset) || index < 0 || index > 3 || target < 0 || target > 3) return;
    const playerDraft = this.data.playerDraft.slice();
    [playerDraft[index], playerDraft[target]] = [playerDraft[target], playerDraft[index]];
    this.setData({ playerDraft });
  },

  onSavePlayers() {
    try {
      if (this.commit(updatePlayers(this.state, this.data.playerDraft))) this.onCancel();
    } catch (error) { formFeedback(wx, this, { error: error.message }); }
  },

  onKeyboardHeight(event) {
    const height = Math.max(0, Number(event.detail.height) || 0);
    if (height !== this.data.keyboardHeight) this.setData({ keyboardHeight: height });
  },

  onPreventTouch() {},

  closeKeyboard() {
    if (wx.hideKeyboard) wx.hideKeyboard();
  },

  onOpenRound() {
    this.setData({ editing: true, form: ['', '', '', ''], error: '' });
  },

  onInput(event) {
    const form = this.data.form.slice();
    form[Number(event.currentTarget.dataset.index)] = event.detail.value;
    this.setData({ form });
  },

  onSaveRound() {
    try {
      const counts = parseRoundInput(this.data.form);
      if (this.commit({ ...this.state, rounds: [...this.state.rounds, counts] })) {
        this.setData({ editing: false, form: ['', '', '', ''], keyboardHeight: 0 });
        this.closeKeyboard();
      }
    } catch (error) {
      formFeedback(wx, this, { error: error.message });
    }
  },

  onCancel() {
    this.setData({ editing: false, preview: false, managing: false, detailSession: null, keyboardHeight: 0, error: '' });
    this.closeKeyboard();
  },

  onUndo() {
    if (!this.state.rounds.length) return;
    wx.showModal({
      title: '撤销最近一轮', content: '确认撤销最后一轮？之前的轮次会保留。',
      success: (result) => {
        if (result.confirm) this.commit({ ...this.state, rounds: this.state.rounds.slice(0, -1) });
      },
    });
  },

  onPreview() {
    if (this.state.rounds.length) this.setData({ preview: true, editing: false, error: '' });
  },

  onArchive() {
    if (!this.state.rounds.length) return;
    if (this.commit(archiveSession(this.state))) {
      this.setData({ preview: false, tab: 'history' });
      wx.showToast({ title: '对局已保存', icon: 'success' });
    }
  },

  onDelete(event) {
    const id = event.currentTarget.dataset.id;
    wx.showModal({
      title: id ? '删除这场对局' : '清空历史记录',
      content: '删除后无法恢复，当前记分不会受影响。',
      success: (result) => {
        if (result.confirm) this.commit({ ...this.state, history: id ? this.state.history.filter((session) => session.id !== id) : [] });
      },
    });
  },
}));
