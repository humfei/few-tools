const https = require('node:https');
const crypto = require('node:crypto');
const { appid: APPID } = require('./deployment');
const denied = (reason = 'proof-invalid') => { return Object.assign(new Error('邀请验证未通过，请从记账人发送的卡片重试'), { code: 'PRIVATE', diagnosticReason: reason }); };

function request(path, params, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'https://api.weixin.qq.com');
    for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, value);
    const req = https.request(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, timeout: 10000 }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; if (data.length > 65536) req.destroy(); });
      res.on('end', () => {
        try {
          const value = JSON.parse(data);

          if (res.statusCode !== 200 || value.errcode) throw new Error();
          resolve(value);
        } catch (_) { reject(new Error('微信邀请验证暂不可用，请稍后重试')); }
      });
    });
    req.on('timeout', () => { req.destroy(); });
    req.on('error', () => { reject(new Error('微信邀请验证暂不可用，请稍后重试')); });
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function createPrivateInvitation(call = request, secret = () => process.env.WECHAT_APP_SECRET) {
  let token;
  let expires = 0;
  function credential() {
    const value = secret();
    if (!value) throw Object.assign(new Error('私密邀请尚未配置，请联系记账人'), { code: 'PRIVATE_CONFIG' });
    return value;
  }
  return {
    async create(openid) {
      const appSecret = credential();
      if (!token || expires <= Date.now()) {
        const result = await call('/cgi-bin/stable_token', {}, { grant_type: 'client_credential', appid: APPID, secret: appSecret, force_refresh: false });
        if (!result.access_token || !Number.isFinite(result.expires_in)) throw new Error('微信邀请创建失败');
        token = result.access_token;
        expires = Date.now() + Math.max(0, result.expires_in - 120) * 1000;
      }
      const result = await call('/cgi-bin/message/wxopen/activityid/create', { access_token: token, openid });
      if (!result.activity_id) throw new Error('微信邀请创建失败');
      const createdAt = Date.now();
      const expiresAt = Number(result.expiration_time) * 1000;
      if (!Number.isFinite(expiresAt) || expiresAt <= createdAt + 120000) throw new Error('微信邀请有效期异常，请稍后重试');

      // 优先采用接口返回的有效期，同时不超过私密消息指南的七天分享窗口。
      return { activityId: result.activity_id, createdAt, expiresAt: Math.min(expiresAt, createdAt + 7 * 86400000), verifyUntil: createdAt + 120 * 86400000 };
    },
    async verify(proof, openid) {
      if (!proof || !['code', 'encryptedData', 'iv'].every(key => typeof proof[key] === 'string' && proof[key].length > 0 && proof[key].length < 8192)) throw denied();
      const session = await call('/sns/jscode2session', { appid: APPID, secret: credential(), js_code: proof.code, grant_type: 'authorization_code' });

      if (session.openid !== openid) throw denied('session-identity');
      if (!session.session_key) throw denied('session-key-missing');

      let plaintext;
      try {
        const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(session.session_key, 'base64'), Buffer.from(proof.iv, 'base64'));
        plaintext = Buffer.concat([decipher.update(Buffer.from(proof.encryptedData, 'base64')), decipher.final()]).toString('utf8');
      } catch (_) { throw denied('decrypt-failed'); }

      let data;
      try { data = JSON.parse(plaintext); } catch (_) {
        // authPrivateMessage 返回的是加密的原始 activityId，并不承诺用户资料 JSON 结构。
        // 不修剪或改写明文；调用方必须继续精确核对服务端活动记录、账本和邀请 token。
        if (!plaintext || plaintext.length > 1024 || /[\s\u0000-\u001f\u007f-\u009f\ufffd{}\[\]"]/.test(plaintext)) throw denied('payload-json');

        return plaintext;
      }
      if (typeof data === 'string' && data.length > 0 && data.length <= 1024 && !/[\s\u0000-\u001f\u007f-\u009f\ufffd]/.test(data)) {
        return data;
      }

      if (!data || !data.watermark) throw denied('watermark-missing');
      if (data.watermark.appid !== APPID) throw denied('watermark-appid');
      const activityId = data.activity_id || data.activityId;
      if (data.activity_id && data.activityId && data.activity_id !== data.activityId) throw denied('activity-conflicting');
      if (typeof activityId !== 'string' || !activityId) throw denied('activity-missing');

      return activityId;
    },
  };
}

module.exports = { createPrivateInvitation };
