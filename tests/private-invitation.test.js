const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createPrivateInvitation } = require('../cloudfunctions/aaLedger/private-invitation');
const { authorizeInvitation, preparePrivateShare } = require('../miniprogram/utils/private-invitation');

test('私密消息解密支持原始活动编号，拒绝损坏内容且不输出排查日志', async t => {
  const logs = [];
  t.mock.method(console, 'info', (...args) => logs.push(args));
  t.mock.method(console, 'warn', (...args) => logs.push(args));
  const key = crypto.randomBytes(16);
  const iv = crypto.randomBytes(16);
  const api = createPrivateInvitation(async () => ({ openid: '本人', session_key: key.toString('base64') }), () => 'test-secret');
  const verify = plaintext => {
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    return api.verify({ code: 'login', iv: iv.toString('base64'), encryptedData: Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]).toString('base64') }, '本人');
  };
  assert.equal(await verify('activity-123_ABC+/='), 'activity-123_ABC+/=');
  assert.equal(await verify(JSON.stringify('activity-123')), 'activity-123');
  for (const invalid of ['', '{"activity_id":', ' activity-123', 'activity\n123', 'activity\u0000123', '\ufffdactivity', 'a'.repeat(1025)]) {
    await assert.rejects(verify(invalid), { diagnosticReason: 'payload-json' });
  }
  assert.equal(logs.length, 0);
});

test('私密邀请必须解密并核对可信微信身份和小程序标识', async () => {
  const key = crypto.randomBytes(16);
  const iv = crypto.randomBytes(16);
  const encrypt = data => {
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    return Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]).toString('base64');
  };
  const api = createPrivateInvitation(async () => ({ openid: '本人', session_key: key.toString('base64') }), () => 'test-secret');
  const proof = { code: 'login', iv: iv.toString('base64'), encryptedData: encrypt({ activity_id: 'activity', watermark: { appid: require('../cloudfunctions/aaLedger/deployment').appid } }) };
  assert.equal(await api.verify(proof, '本人'), 'activity');
  assert.equal(await api.verify({ ...proof, encryptedData: encrypt({ activityId: 'activity', watermark: { appid: require('../cloudfunctions/aaLedger/deployment').appid } }) }, '本人'), 'activity');
  await assert.rejects(api.verify({ ...proof, encryptedData: encrypt({ activityId: 'activity' }) }, '本人'), { diagnosticReason: 'watermark-missing' });
  await assert.rejects(api.verify({ ...proof, encryptedData: encrypt({ activityId: 'one', activity_id: 'two', watermark: { appid: require('../cloudfunctions/aaLedger/deployment').appid } }) }, '本人'), { diagnosticReason: 'activity-conflicting' });
  await assert.rejects(api.verify({ ...proof, encryptedData: 'broken' }, '本人'), { diagnosticReason: 'decrypt-failed' });
  await assert.rejects(api.verify(proof, '别人'), { code: 'PRIVATE' });
  await assert.rejects(api.verify({ ...proof, encryptedData: encrypt({ activity_id: 'activity', watermark: { appid: '其他小程序' } }) }, '本人'), { code: 'PRIVATE' });
  await assert.rejects(api.verify({ valid: true }, '本人'), { code: 'PRIVATE' });
  await assert.rejects(createPrivateInvitation(undefined, () => '').create('本人'), { code: 'PRIVATE_CONFIG' });
});

test('创建私密活动指定分享者，复用服务端凭证但每次创建独立活动', async () => {
  const calls = [];
  const api = createPrivateInvitation(async (path, params, body) => {
    calls.push({ path, params, body });
    return body ? { access_token: 'server-token', expires_in: 7200 } : { activity_id: `activity-${calls.length}`, expiration_time: Math.floor(Date.now() / 1000) + 86400 };
  }, () => 'test-secret');
  const first = await api.create('记账人');
  const second = await api.create('记账人');
  assert.notEqual(first.activityId, second.activityId);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].params.openid, '记账人');
});

test('私密分享配置成功才可分享，验证先登录且上传加密凭证，失败不放行', async () => {
  let configured;
  await preparePrivateShare({ updateShareMenu(options) { configured = options; options.success(); } }, 'activity');
  assert.equal(configured.isPrivateMessage, true);
  assert.equal(configured.withShareTicket, true);
  await assert.rejects(preparePrivateShare({}, 'activity'));
  await assert.rejects(preparePrivateShare({ updateShareMenu(options) { options.fail({ errMsg: '开发者工具暂时不支持此 API 调试' }); } }, 'activity'), /请在手机微信中使用私密邀请/);
  const calls = [];
  const wx = { getEnterOptionsSync: () => ({ shareTicket: 'ticket' }), login(options) { calls.push('login'); options.success({ code: 'code' }); }, authPrivateMessage(options) { calls.push('verify'); options.success({ valid: true, encryptedData: 'cipher', iv: 'iv' }); } };
  await authorizeInvitation(wx, async (_, payload) => { if (payload.proof) calls.push(payload.proof); return { authorized: !!payload.proof }; }, 'token');
  assert.deepEqual(calls, ['login', 'verify', { code: 'code', encryptedData: 'cipher', iv: 'iv' }]);
  await assert.rejects(authorizeInvitation({}, async () => ({ authorized: false }), 'token'), { code: 'PRIVATE' });
  await authorizeInvitation({}, async () => ({ authorized: true }), 'token');
});


test('邀请凭证兼容冷启动和前台入口，普通入口不复用旧卡片，异步期间保留本次凭证', async () => {
  const { rememberEntry, invitationTicket } = require('../miniprogram/utils/invitation-entry');
  const launch = { query: { share: 'token' }, shareTicket: 'launch-ticket' };
  try {
    rememberEntry(null);
    assert.equal(invitationTicket({ getEnterOptionsSync: () => ({}), getLaunchOptionsSync: () => launch }, 'token'), 'launch-ticket');
    rememberEntry({ query: { share: 'token' }, shareTicket: 'show-ticket' });
    assert.equal(invitationTicket({ getEnterOptionsSync: () => ({}) }, 'token'), 'show-ticket');
    assert.equal(invitationTicket({ getEnterOptionsSync: () => ({}) }, 'another'), '');
    rememberEntry({ query: {}, scene: 1001 });
    assert.equal(invitationTicket({ getEnterOptionsSync: () => ({}), getLaunchOptionsSync: () => launch }, 'token'), '');
    rememberEntry(launch);
    let ticket;
    await authorizeInvitation({
      getEnterOptionsSync: () => ({}),
      login(o) { o.success({ code: 'code' }); },
      authPrivateMessage(o) { ticket = o.shareTicket; o.success({ valid: true, encryptedData: 'cipher', iv: 'iv' }); },
    }, async (_, payload) => { rememberEntry({ query: {} }); return { authorized: !!payload.proof }; }, 'token');
    assert.equal(ticket, 'launch-ticket');
    await assert.rejects(authorizeInvitation({}, async () => ({ authorized: false }), 'token'), { code: 'PRIVATE' });
  } finally { rememberEntry(null); }
});
