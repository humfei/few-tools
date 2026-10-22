const { env, functionName } = require('../config/cloud');
const initializedClients = new WeakSet();

async function request(api, action, payload = {}) {
  if (!api.cloud || !api.cloud.callFunction) throw new Error('微信版本较旧，请更新微信后重试');
  let response;
  try {
    if (!initializedClients.has(api.cloud)) {
      api.cloud.init({ env, traceUser: false });
      initializedClients.add(api.cloud);
    }
    response = await api.cloud.callFunction({ name: functionName, data: { ...payload, action }, config: { env } });
  } catch (error) {
    throw new Error(action === 'checkImage' ? '图片检查未完成：连接失败，请检查网络后重试' : '连接失败，请检查网络后重试；已填写的内容还在');
  }
  const result = response.result;
  if (!result || !result.ok) {
    const error = new Error(result && result.message || (action === 'checkImage' ? '图片检查暂不可用，请稍后重试' : '暂时无法打开账本，请稍后重试'));
    error.code = result && result.code;
    const reasons = ['proof-invalid', 'session-identity', 'session-key-missing', 'decrypt-failed', 'payload-json', 'watermark-missing', 'watermark-appid', 'activity-conflicting', 'activity-missing', 'activity-record-mismatch', 'activity-expired'];
    if (result && reasons.includes(result.diagnosticReason)) error.diagnosticReason = result.diagnosticReason;
    throw error;
  }
  return result.data;
}

module.exports = { request };
