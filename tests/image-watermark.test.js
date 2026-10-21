const test = require('node:test');
const assert = require('node:assert/strict');
const { drawWatermark, validateWatermark, POSITIONS } = require('../miniprogram/utils/image-watermark');

const settings = { text: '仅供审核', position: 'bottom-right', scale: 4, opacity: 60, color: 'white' };
function mockContext() {
  return { save() {}, restore() { this.restored = true; }, measureText(text) { return { width: text.length * Number(this.font.split(' ')[1].replace('px', '')) }; }, strokeText() {}, fillText(text, x, y) { this.drawn = { text, x, y }; } };
}

test('五个水印位置均在画布内，透明度和文字正确', () => {
  for (const position of POSITIONS.filter((position) => position !== 'tile')) {
    const context = mockContext();
    const result = drawWatermark(context, 1000, 600, { ...settings, position });
    assert.ok(result.x > 0 && result.x < 1000);
    assert.ok(result.y > 0 && result.y < 600);
    assert.equal(context.globalAlpha, 0.6);
    assert.equal(context.drawn.text, settings.text);
    assert.equal(context.restored, true);
    if (position === 'center') assert.deepEqual([result.x, result.y], [500, 300]);
  }
});

test('全屏水印重复绘制到多个行列，旋转并恢复画布状态', () => {
  const points = [];
  const angles = [];
  const context = { ...mockContext(), translate(x, y) { points.push([x, y]); }, rotate(angle) { angles.push(angle); } };
  const result = drawWatermark(context, 1000, 600, { ...settings, position: 'tile' });
  assert.ok(result.count > 10);
  assert.equal(points.length, result.count);
  assert.ok(new Set(points.map((point) => point[1])).size > 3);
  assert.ok(points.some(([x]) => x < 0));
  assert.ok(points.some(([x]) => x > 1000));
  assert.ok(points.some(([, y]) => y < 0));
  assert.ok(points.some(([, y]) => y > 600));
  assert.ok(angles.every((angle) => angle === -Math.PI / 6));
  assert.equal(context.restored, true);
});

test('长水印自动缩小，空白换行和过小图片被拒绝', () => {
  const result = drawWatermark(mockContext(), 400, 300, { ...settings, text: '水'.repeat(40), scale: 8 });
  assert.ok(result.fontSize < 24);
  for (const text of ['', '   ', 'a\nb', '水'.repeat(41)]) assert.throws(() => validateWatermark({ ...settings, text }));
  assert.throws(() => drawWatermark(mockContext(), 20, 30, settings));
});
