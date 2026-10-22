const test = require('node:test');
const assert = require('node:assert/strict');
const { nextBuild } = require('../scripts/bump-build');

test('编译号取前后端最大值递增，发布版本变化不重置', () => {
  assert.deepEqual(nextBuild('1.0.28', []), { version: '1.0.28', build: 1 });
  const first = nextBuild('1.0.28', [2, 5]);
  assert.equal(first.build, 6);
  assert.deepEqual(nextBuild('1.0.29', [first.build, first.build]), { version: '1.0.29', build: 7 });
});

test('无效编译号阻止构建，避免静默重置或重复', () => {
  for (const value of [-1, NaN, undefined, '3', 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => nextBuild('1.0.28', [value]));
  }
});
