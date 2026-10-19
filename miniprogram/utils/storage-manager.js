const { STORAGE_KEY: ledgerKey } = require('./aa-ledger');
const { STORAGE_KEY: scoreKey } = require('./big-two');
const { STORAGE_KEY: orderKey } = require('./tool-order');

const RECORDS = [
  { id: 'aa-ledger', key: ledgerKey, name: 'AA账本本地备份', detail: '旧版本地账本备份（不包含云端账本和分享结算单）' },
  { id: 'big-two', key: scoreKey, name: '锄大地记分', detail: '玩家昵称、当前轮次与全部历史对局' },
  { id: 'tool-order', key: orderKey, name: '首页工具排序', detail: '自定义工具顺序，清空后恢复默认排列' },
];

function estimateBytes(value) {
  const text = JSON.stringify(value);
  if (text === undefined) return 0;
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0);
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function inspectStorage(api) {
  const info = api.getStorageInfoSync();
  if (!Array.isArray(info.keys) || !Number.isFinite(info.currentSize) || !Number.isFinite(info.limitSize) || info.limitSize <= 0 || info.currentSize < 0) throw new Error('无法读取存储用量');
  const records = RECORDS.map((record) => {
    const present = info.keys.includes(record.key);
    try {
      return { ...record, present, bytes: present ? estimateBytes(api.getStorageSync(record.key)) : 0, readable: true };
    } catch (error) { return { ...record, present, bytes: null, readable: false }; }
  });
  return { usedKB: info.currentSize, limitKB: info.limitSize, percent: Math.min(100, info.currentSize / info.limitSize * 100), records, otherCount: info.keys.filter((key) => !RECORDS.some((record) => record.key === key)).length };
}

function clearRecords(api, id) {
  const records = id === 'all' ? RECORDS : RECORDS.filter((record) => record.id === id);
  if (!records.length) throw new Error('不支持清理该项目');
  const failed = [];
  const cleared = [];
  records.forEach((record) => {
    try { api.removeStorageSync(record.key); cleared.push(record.name); }
    catch (error) { failed.push(record.name); }
  });
  return { cleared, failed };
}

module.exports = { RECORDS, estimateBytes, inspectStorage, clearRecords };
