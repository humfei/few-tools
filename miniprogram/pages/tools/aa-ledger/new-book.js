const { buildGroups, nextGroupName, GROUP_STYLES } = require('../../../utils/family-groups');

module.exports = (wx) => ({
  ensureNewGroups() {
    if (this.data.familyGroups.length) return;
    const names = [nextGroupName([], 0)];
    const draft = this.data.familyDraft.map(item => ({ ...item, family: item.family || names[0] }));
    this.setData({ familyDraft: draft, familyGroups: buildGroups(draft, names) });
    this.refreshGroups();
  },
  initializeNewMembers() {
    if (this.data.familyDraft.length) return;
    this.setData({ familyDraft: [{ name: this.data.profile.nickname || '我', family: nextGroupName([]), free: false, representative: true }], creatorIndex: 0 });
    this.ensureNewGroups();
  },
  onInlineMemberAdd(event) {
    if (this.data.ready || this.data.busy) return;
    if (this.data.familyDraft.length >= 20) { wx.showToast({ title: '最多添加 20 人', icon: 'none' }); return; }
    const family = event.currentTarget.dataset.family || this.data.familyGroups[0]?.name || nextGroupName([]);
    const index = this.data.familyDraft.length;
    this.setData({ familyDraft: [...this.data.familyDraft, { name: '', family, free: false, representative: !this.data.familyDraft.some(item => item.family === family) }], inlineFocus: index });
    this.refreshGroups();
  },
  onInlineMemberName(event) {
    const index = Number(event.currentTarget.dataset.index);
    const draft = this.data.familyDraft.map((item, i) => i === index ? { ...item, name: event.detail.value } : item);
    this.setData({ familyDraft: draft, familyGroups: buildGroups(draft, this.data.familyGroups.map(group => group.name)), error: '' });
  },
  onInlineMemberNext(event) {
    const index = Number(event.currentTarget.dataset.index);
    const member = this.data.familyDraft[index];
    if (!member || !member.name.trim()) return;
    this.onInlineMemberAdd({ currentTarget: { dataset: { family: member.family } } });
  },
  onInlineMemberBlur() { this.setData({ inlineFocus: -1 }); },
  cleanNewMembers() {
    const kept = this.data.familyDraft.map((item, index) => ({ ...item, name: item.name.trim(), original: index })).filter(item => item.name);
    if (!kept.length) { this.setData({ error: '请先填写成员姓名' }); return false; }
    const names = kept.map(item => item.name);
    if (new Set(names).size !== names.length) { this.setData({ error: '成员姓名重复，请加个称呼区分' }); return false; }
    const creatorIndex = kept.findIndex(item => item.original === this.data.creatorIndex);
    const draft = kept.map(({ original, ...item }) => item);
    this.setData({ familyDraft: draft, creatorIndex });
    this.refreshGroups();
    return true;
  },
  onNewMemberOpen(event) {
    if (this.data.ready || this.data.busy) return;
    if (this.data.familyDraft.length >= 20) { wx.showToast({ title: '最多添加 20 人', icon: 'none' }); return; }
    const first = !this.data.familyDraft.length;
    this.setData({ newMemberPanel: true, newMemberIndex: -1, newMemberFamily: event.currentTarget.dataset.family || '', newMemberName: first ? this.data.profile.nickname || '' : '', newMemberMe: first, newMemberError: '' });
  },
  onNewMemberName(event) { this.setData({ newMemberName: event.detail.value, newMemberError: '' }); },
  onNewMemberMe(event) { this.setData({ newMemberMe: event.detail.value.length > 0 }); },
  onNewMemberClose() { this.setData({ newMemberPanel: false, newMemberError: '' }); },
  onNewMemberSave(event) {
    const name = this.data.newMemberName.trim();
    const index = this.data.newMemberIndex;
    if (!name || name.length > 12) { this.setData({ newMemberError: '姓名请填写 1–12 字' }); return; }
    if (this.data.familyDraft.some((item, i) => i !== index && item.name === name)) { this.setData({ newMemberError: '这个姓名已被使用，请加个称呼区分' }); return; }
    if (index < 0 && this.data.familyDraft.length >= 20) return;
    const draft = this.data.familyDraft.map(item => ({ ...item }));
    const target = index < 0 ? draft.length : index;
    if (index < 0) draft.push({ name, family: this.data.newMemberFamily, free: false, representative: !draft.some(item => item.family === this.data.newMemberFamily) });
    else draft[index].name = name;
    const creatorIndex = this.data.newMemberMe ? target : this.data.creatorIndex === target ? -1 : this.data.creatorIndex;
    this.setData({ familyDraft: draft, creatorIndex, newMemberError: '' });
    if (this.data.familyGroups.length) this.refreshGroups();
    if (event && event.currentTarget.dataset.more && draft.length < 20) this.setData({ newMemberIndex: -1, newMemberName: '', newMemberMe: false });
    else this.onNewMemberClose();
  },
  onNewMemberEdit(event) {
    const index = Number(event.currentTarget.dataset.index);
    const member = this.data.familyDraft[index];
    if (!member) return;
    const actions = this.data.draftMode === 'family' ? ['设为我', '移到其他组', '移除成员'] : ['设为我', '移除成员'];
    wx.showActionSheet({ itemList: actions, success: ({ tapIndex }) => {
      if (actions[tapIndex] === '设为我') this.setData({ creatorIndex: index });
      if (actions[tapIndex] === '移到其他组') { this.setData({ memberMenu: index }); this.onMemberTeamOpen(); }
      if (actions[tapIndex] === '移除成员') wx.showModal({ title: '移除成员', content: `移除「${member.name}」？`, success: result => { if (result.confirm) this.onRemoveDraftMember({ currentTarget: { dataset: { index } } }); } });
    } });
  },
  onNewGroupRename(event) {
    this.setData({ newGroupPanel: true, newGroupOriginal: event.currentTarget.dataset.family, newGroupName: event.currentTarget.dataset.family, newGroupError: '', suggestionRound: 0 });
    this.onNewGroupSuggestions();
  },
  onNewGroupSuggestions() {
    const round = this.data.suggestionRound;
    const existing = this.data.familyGroups.map(group => group.name);
    const suggestions = GROUP_STYLES.flatMap(style => {
      const available = style.names.filter(name => !existing.includes(name));
      return Array.from({ length: Math.min(3, available.length) }, (_, i) => available[(round * 3 + i) % available.length]);
    });
    this.setData({ groupSuggestions: suggestions, suggestionRound: round + 1 });
  },
  onNewGroupName(event) { this.setData({ newGroupName: event.detail.value, newGroupError: '' }); },
  onNewGroupSuggestion(event) { this.setData({ newGroupName: event.currentTarget.dataset.name, newGroupError: '' }); },
  onNewGroupClose() { this.setData({ newGroupPanel: false }); },
  onNewGroupSave() {
    const name = this.data.newGroupName.trim();
    const previous = this.data.newGroupOriginal;
    if (!name || name.length > 12) { this.setData({ newGroupError: '组名请填写 1–12 字' }); return; }
    if (this.data.familyGroups.some(group => group.name !== previous && group.name === name)) { this.setData({ newGroupError: '这个组名已被使用' }); return; }
    const draft = this.data.familyDraft.map(item => item.family === previous ? { ...item, family: name } : item);
    this.setData({ familyDraft: draft, familyGroups: buildGroups(draft, this.data.familyGroups.map(group => group.name === previous ? name : group.name)), newGroupPanel: false });
  },
  onNewGroupRemove(event) {
    const family = event.currentTarget.dataset.family;
    if (this.data.familyGroups.length <= 1) { wx.showToast({ title: '至少保留一个组', icon: 'none' }); return; }
    const groups = this.data.familyGroups.filter(group => group.name !== family);
    const remove = (target) => {
      const draft = this.data.familyDraft.map(item => item.family === family ? { ...item, family: target, representative: false } : item);
      this.setData({ familyDraft: draft, familyGroups: buildGroups(draft, groups.map(group => group.name)) });
      this.refreshGroups();
    };
    if (!this.data.familyDraft.some(item => item.family === family)) { remove(''); return; }
    wx.showActionSheet({ alertText: '将本组成员移入其他组后删除', itemList: groups.map(group => group.name), success: ({ tapIndex }) => remove(groups[tapIndex].name) });
  },
  onNewBookSubmit() {
    if (this.data.busy) return;
    if (!this.cleanNewMembers()) return;
    if (this.data.creatorIndex < 0) { this.setData({ creatorPanel: true }); return; }
    return this.onCreate();
  },
  onCreatorClose() { this.setData({ creatorPanel: false }); },
  onCreatorConfirm() { if (this.data.creatorIndex >= 0) { this.onCreatorClose(); return this.onCreate(); } },
});
