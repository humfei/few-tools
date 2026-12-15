const { env, functionName } = require('../config/cloud');
const initializedClients = new WeakSet();
const readTimeout = 15000;
const readActions = ['list', 'load', 'getProfile', 'getProfileReset', 'joinOptions', 'viewMember', 'viewInvitation', 'viewShare', 'bindings', 'memberExpenseEditor'];
const businessCodes = ['PRIVATE', 'PRIVATE_CONFIG', 'AUTH', 'INVALID', 'CONFLICT', 'SHARE', 'EMPTY', 'NOT_FOUND', 'CLAIM', 'PROFILE', 'CONTENT_REJECTED'];
const diagnosticReasons = ['proof-invalid', 'session-identity', 'session-key-missing', 'decrypt-failed', 'payload-json', 'watermark-missing', 'watermark-appid', 'activity-conflicting', 'activity-missing', 'activity-record-mismatch', 'activity-expired'];

function unavailable(action, message = '云服务暂不可用，请稍后重试', code = 'CLOUD_UNAVAILABLE') {
  const error = new Error(action === 'checkImage' ? `图片检查未完成，${message}` : message);
  return Object.assign(error, { code, cloudUnavailable: true });
}

function validData(action, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (action === 'checkImage') return data.passed === true;
  if (action === 'setTransferStatus' || action === 'setMemberTransferStatus') return Array.isArray(data.paid) && data.paid.every(value => typeof value === 'boolean');
  if (action === 'list') return Array.isArray(data.books) && data.books.every(book => book && typeof book.id === 'string' && Number.isSafeInteger(book.total));
  if (['load', 'save', 'delete'].includes(action) && (!Number.isSafeInteger(data.revision) || data.revision < 0)) return false;
  if (action === 'load' && data.ledger === null) return true;
  if (['load', 'save', 'viewMember', 'viewInvitation', 'viewShare'].includes(action)) {
    return data.ledger && Array.isArray(data.ledger.members) && Array.isArray(data.ledger.expenses);
  }
  return true;
}

async function callCloud(cloud, action, payload) {
  if (!initializedClients.has(cloud)) {
    const initialization = cloud.init({ env, traceUser: false });
    if (initialization && typeof initialization.then === 'function') await initialization;
    initializedClients.add(cloud);
  }
  return cloud.callFunction({ name: functionName, data: { ...payload, action }, config: { env } });
}

async function request(api, action, payload = {}) {
  const cloud = api.cloud;
  if (!cloud || typeof cloud.init !== 'function' || typeof cloud.callFunction !== 'function') {
    throw unavailable(action, '当前微信无法连接云服务，请更新微信后重试');
  }
  let response;
  let timer;
  try {
    const call = callCloud(cloud, action, payload);
    // 只限制账本读取等待时间，避免写入仍在进行时提示用户重试。
    if (readActions.includes(action)) {
      const timeout = new Promise((resolve, reject) => { timer = setTimeout(reject, readTimeout); });
      response = await Promise.race([call, timeout]);
    } else response = await call;
  } catch (error) {
    throw unavailable(action, '云服务连接失败，请检查网络或稍后重试');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const result = response && response.result;
  if (!result || typeof result.ok !== 'boolean') throw unavailable(action);
  if (!result.ok) {
    if (!businessCodes.includes(result.code)) {
      const code = ['SERVER', 'ACTION', 'SAFETY_UNAVAILABLE'].includes(result.code) ? result.code : undefined;
      throw unavailable(action, undefined, code);
    }
    const error = new Error(typeof result.message === 'string' && result.message || '操作未完成，请重试');
    error.code = result.code;
    if (diagnosticReasons.includes(result.diagnosticReason)) error.diagnosticReason = result.diagnosticReason;
    throw error;
  }
  if (!validData(action, result.data)) throw unavailable(action);
  return result.data;
}

module.exports = { request };
