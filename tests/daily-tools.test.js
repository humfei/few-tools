const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOptions, decide } = require('../miniprogram/utils/random-choice');
const { parseDate, dateDifference, shiftDate } = require('../miniprogram/utils/date-calculator');
const { fitImage, formatBytes } = require('../miniprogram/utils/image-compressor');

test('随机名单去空去重，抽取不重复且不修改原数组', () => {
  const items = parseOptions('甲\n乙\n 甲 \n\n丙');
  assert.deepEqual(items, ['甲', '乙', '丙']);
  assert.deepEqual(decide(items, 2, 'pick', () => 0)[0].items, ['乙', '丙']);
  assert.deepEqual(items, ['甲', '乙', '丙']);
  for (const count of ['', 0, 4, 1.5, 'x']) assert.throws(() => decide(items, count, 'pick'));
  assert.throws(() => parseOptions('甲\n甲'));
  assert.throws(() => parseOptions('甲\n' + '乙'.repeat(41)));
});

test('随机分组完整分配每个人，各组人数差不超过一', () => {
  const items = Array.from({ length: 17 }, (_, index) => `成员${index}`);
  const groups = decide(items, 4, 'group');
  assert.deepEqual(groups.flatMap((group) => group.items).sort(), items.slice().sort());
  assert.deepEqual(groups.map((group) => group.items.length), [5, 4, 4, 4]);
});

test('日期间隔跨闰年、跨年和反向，含起止日口径明确', () => {
  assert.equal(dateDifference('2024-02-28', '2024-03-01').days, 2);
  assert.equal(dateDifference('2023-12-31', '2024-01-01').days, 1);
  assert.equal(dateDifference('2024-03-01', '2024-02-28', true).days, 3);
  assert.equal(dateDifference('2024-03-10', '2024-03-11').days, 1);
  assert.equal(dateDifference('2024-01-01', '2024-01-01').days, 0);
  assert.equal(dateDifference('2024-01-01', '2024-01-01', true).days, 1);
  for (const date of ['1900-02-29', '2023-02-29', '2024-04-31', '2101-01-01', '2024-1-1']) assert.throws(() => parseDate(date));
});

test('日期推算可跨月反向，超出范围或无效天数被拦截', () => {
  assert.deepEqual(shiftDate('2024-03-01', '1', 'before'), { date: '2024-02-29', weekday: '星期四' });
  assert.equal(shiftDate('2024-12-31', '1', 'after').date, '2025-01-01');
  assert.equal(shiftDate('2024-01-01', '0', 'after').date, '2024-01-01');
  for (const count of ['', '-1', '1.2', '99999']) assert.throws(() => shiftDate('2024-01-01', count, 'after'));
  assert.throws(() => shiftDate('2100-12-31', '1', 'after'));
  assert.throws(() => shiftDate('1900-01-01', '1', 'before'));
});

test('图片按最长边缩小，横竖比例正确且不放大或产生零尺寸', () => {
  assert.deepEqual(fitImage(4000, 3000, 1920), { width: 1920, height: 1440 });
  assert.deepEqual(fitImage(3000, 4000, 800), { width: 600, height: 800 });
  assert.deepEqual(fitImage(400, 300, 1920), { width: 400, height: 300 });
  assert.deepEqual(fitImage(1, 10000, 800), { width: 1, height: 800 });
  assert.throws(() => fitImage(0, 300, 800));
  assert.equal(formatBytes(1024), '1.0 KB');
});
