const test = require('node:test');
const assert = require('node:assert/strict');
const { compressToTarget } = require('../miniprogram/utils/image-compressor');

test('按实际文件大小寻找质量，返回的结果不超过目标', async () => {
  const result = await compressToTarget(1000, 800, 30000, async (width, height, quality) => ({ width, height, size: Math.ceil(width * height * quality / 10), quality }));
  assert.ok(result.size <= 30000);
  assert.ok(result.quality > 0.3);
  assert.equal(result.width, 1000);
});

test('最低质量仍超标时缩小尺寸，无法满足目标明确失败', async () => {
  const result = await compressToTarget(2000, 1000, 2000, async (width, height, quality) => ({ width, height, size: Math.ceil(width * height * quality / 10) }));
  assert.ok(result.width < 2000);
  assert.ok(result.size <= 2000);
  await assert.rejects(compressToTarget(100, 100, 10, async () => ({ size: 100 })), /无法压缩/);
  for (const target of [0, NaN, -1, Infinity, 21 * 1024 * 1024]) await assert.rejects(compressToTarget(100, 100, target, async () => {}), /目标大小/);
});
