const { env, functionName } = require('../config/cloud');

async function request(api, action, payload = {}) {
  if (!api.cloud || !api.cloud.callFunction) throw new Error('当前微信不支持云开发，请升级微信后重试');
  let response;
  try {
    api.cloud.init({ env, traceUser: false });
    response = await api.cloud.callFunction({ name: functionName, data: { ...payload, action }, config: { env } });
  } catch (error) { throw new Error('云端连接失败，请检查网络后重试；当前输入已保留'); }
  const result = response.result;
  if (!result || !result.ok) {
    const error = new Error(result && result.message || '云端返回异常，请稍后重试');
    error.code = result && result.code;
    throw error;
  }
  return result.data;
}

module.exports = { request };
