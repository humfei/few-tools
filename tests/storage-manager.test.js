const test = require('node:test');
const assert = require('node:assert/strict');
const { RECORDS, estimateBytes, inspectStorage, clearRecords } = require('../miniprogram/utils/storage-manager');
const { NETWORK_DETAILS, APP_INFO } = require('../miniprogram/config/app-info');
const { tools } = require('../miniprogram/config/tools');

test('单项占用按UTF8估算，用量采用微信返回值而非估算总和', () => {
  assert.equal(estimateBytes({ name: '中文😀' }), Buffer.byteLength(JSON.stringify({ name: '中文😀' })));
  const result = inspectStorage({ getStorageInfoSync: () => ({ keys: [RECORDS[0].key, 'other'], currentSize: 12, limitSize: 10240 }), getStorageSync: () => ({ data: 1 }) });
  assert.equal(result.usedKB, 12);
  assert.equal(result.limitKB, 10240);
  assert.equal(result.otherCount, 1);
  assert.equal(result.records[0].present, true);
  assert.equal(result.records[1].present, false);
});

test('单项损坏仍显示可清理，全局读取失败不会伪装成零占用', () => {
  const result = inspectStorage({ getStorageInfoSync: () => ({ keys: [RECORDS[0].key], currentSize: 1, limitSize: 10240 }), getStorageSync() { throw new Error('无法读取'); } });
  assert.equal(result.records[0].readable, false);
  assert.equal(result.records[0].bytes, null);
  assert.throws(() => inspectStorage({ getStorageInfoSync: () => ({ keys: [], currentSize: 0 }) }));
});

test('只删除白名单中的工具记录，未知键保留，部分失败如实返回', () => {
  const data = { [RECORDS[0].key]: '账本', [RECORDS[1].key]: '记分', other: '保留' };
  const result = clearRecords({ removeStorageSync(key) { if (key === RECORDS[1].key) throw new Error('失败'); delete data[key]; } }, 'all');
  assert.deepEqual(result.cleared, ['锄大地记分']);
  assert.deepEqual(result.failed, ['首页工具排序']);
  assert.equal(data.other, '保留');
  assert.equal(data[RECORDS[1].key], '记分');
  assert.throws(() => clearRecords({ removeStorageSync() { assert.fail('不应调用'); } }, 'other'));
});

test('全部工具都有联网说明，备案信息统一配置', () => {
  assert.deepEqual(Object.keys(NETWORK_DETAILS).sort(), tools.map((tool) => tool.id).sort());
  assert.equal(APP_INFO.filingNumber, require('../miniprogram/config/deployment').filingNumber);
  assert.equal(APP_INFO.filingUrl, 'https://beian.miit.gov.cn/');
});
