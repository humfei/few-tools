const https = require('node:https');
const crypto = require('node:crypto');
const APPID = 'wx0000000000000000';
const denied = () => Object.assign(new Error('请打开记账人直接发送给你或所在群的邀请'), { code: 'PRIVATE' });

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
    req.on('timeout', () => req.destroy());
    req.on('error', () => reject(new Error('微信邀请验证暂不可用，请稍后重试')));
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
      return { activityId: result.activity_id };
    },
    async verify(proof, openid) {
      if (!proof || !['code', 'encryptedData', 'iv'].every(key => typeof proof[key] === 'string' && proof[key].length > 0 && proof[key].length < 8192)) throw denied();
      const session = await call('/sns/jscode2session', { appid: APPID, secret: credential(), js_code: proof.code, grant_type: 'authorization_code' });
      if (session.openid !== openid || !session.session_key) throw denied();
      try {
        const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(session.session_key, 'base64'), Buffer.from(proof.iv, 'base64'));
        const data = JSON.parse(Buffer.concat([decipher.update(Buffer.from(proof.encryptedData, 'base64')), decipher.final()]).toString('utf8'));
        if (!data.watermark || data.watermark.appid !== APPID || typeof data.activity_id !== 'string' || !data.activity_id) throw denied();
        return data.activity_id;
      } catch (_) { throw denied(); }
    },
  };
}

module.exports = { createPrivateInvitation };
