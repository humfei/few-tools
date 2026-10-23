const { invitationTicket } = require('./invitation-entry');

function invoke(wx, name, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof wx[name] !== 'function') { reject(new Error('请更新微信后使用私密邀请')); return; }
    wx[name]({ ...options, success: result => { resolve(result); }, fail: error => {
      const simulatorOnly = /开发者工具.*不支持/.test(error.errMsg || '');
      reject(Object.assign(new Error(simulatorOnly ? '请在手机微信中使用私密邀请' : name === 'updateShareMenu' ? '邀请准备失败，请稍后重试' : '邀请验证未完成，请从聊天中的邀请卡片重试'), { apiError: { api: name, errno: Number.isFinite(error.errno) ? error.errno : null, errCode: Number.isFinite(error.errCode) ? error.errCode : null } }));
    } });
  });
}

async function authorizeInvitation(wx, request, token) {
  // 在异步请求前取本次入口，避免返回前台或登录期间入口被更新。
  const shareTicket = invitationTicket(wx, token);
  const status = await request('authorizeInvitation', { token });
  if (status.authorized) return;
  if (!shareTicket) throw Object.assign(new Error('未获取到邀请凭证，请退出小程序后，从记账人新发送的邀请卡片重新进入'), { code: 'PRIVATE' });
  const login = await invoke(wx, 'login');
  const proof = await invoke(wx, 'authPrivateMessage', { shareTicket });
  if (!proof.valid) throw Object.assign(new Error('邀请已过期或并非直接发给你，请联系记账人重新发送'), { code: 'PRIVATE' });
  await request('authorizeInvitation', { token, proof: { code: login.code, encryptedData: proof.encryptedData, iv: proof.iv } });
}

async function preparePrivateShare(wx, activityId) {
  if (!activityId) throw new Error('私密邀请尚未准备好，请稍后重试');
  await invoke(wx, 'updateShareMenu', { withShareTicket: true, isPrivateMessage: true, activityId });
}

module.exports = { authorizeInvitation, preparePrivateShare };
