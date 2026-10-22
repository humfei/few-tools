function invoke(wx, name, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof wx[name] !== 'function') { reject(new Error('请更新微信后使用私密邀请')); return; }
    wx[name]({ ...options, success: resolve, fail: error => {
      const simulatorOnly = /开发者工具.*不支持/.test(error.errMsg || '');
      reject(new Error(simulatorOnly ? '请在手机微信中使用私密邀请' : name === 'updateShareMenu' ? '邀请准备失败，请稍后重试' : '邀请验证未完成，请从聊天中的邀请卡片重试'));
    } });
  });
}

async function authorizeInvitation(wx, request, token) {
  const status = await request('authorizeInvitation', { token });
  if (status.authorized) return;
  const entry = wx.getEnterOptionsSync ? wx.getEnterOptionsSync() : {};
  if (!entry.shareTicket) throw Object.assign(new Error('请打开记账人直接发送给你或所在群的邀请'), { code: 'PRIVATE' });
  const login = await invoke(wx, 'login');
  const proof = await invoke(wx, 'authPrivateMessage', { shareTicket: entry.shareTicket });
  if (!proof.valid) throw Object.assign(new Error('这条邀请不是直接发送给你的，请联系记账人'), { code: 'PRIVATE' });
  await request('authorizeInvitation', { token, proof: { code: login.code, encryptedData: proof.encryptedData, iv: proof.iv } });
}

async function preparePrivateShare(wx, activityId) {
  if (!activityId) throw new Error('私密邀请尚未准备好，请稍后重试');
  await invoke(wx, 'updateShareMenu', { withShareTicket: true, isPrivateMessage: true, activityId });
}

module.exports = { authorizeInvitation, preparePrivateShare };
