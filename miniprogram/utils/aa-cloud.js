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
  } catch (error) { throw new Error('连接失败，请检查网络后重试；已填写的内容还在'); }
  const result = response.result;
  if (!result || !result.ok) {
    const error = new Error(result && result.message || '暂时无法打开账本，请稍后重试');
    error.code = result && result.code;
    throw error;
  }
  return result.data;
}

module.exports = { request };
