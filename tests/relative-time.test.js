const test = require('node:test');
const assert = require('node:assert/strict');
const { relativeTime } = require('../miniprogram/utils/relative-time');

test('付款相对时间按分钟、小时和天展示，缺失时间不展示', () => {
  const now = 1800000000000;
  for (const [elapsed, expected] of [[0, '刚刚'], [59999, '刚刚'], [60000, '1 分钟前'], [3600000, '1 小时前'], [86400000, '1 天前'], [259200000, '3 天前'], [-120000, '2 分钟后']]) {
    assert.equal(relativeTime(now - elapsed, now), expected);
  }
  assert.equal(relativeTime(undefined, now), '');
  assert.equal(relativeTime(null, now), '');
  assert.equal(relativeTime(NaN, now), '');
});
