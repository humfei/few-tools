const test = require('node:test');
const assert = require('node:assert/strict');
const { CROP_PRESETS, cropPlan, cropPreview } = require('../miniprogram/utils/image-crop');

test('全部预设在横竖图和取景边缘都不越界，预览与导出选区一致', () => {
  for (const [width, height] of [[4000, 3000], [600, 1200], [120, 80]]) {
    for (const preset of CROP_PRESETS) {
      for (const position of [0, 50, 100]) {
        const plan = cropPlan(width, height, preset, 2, position, position);
        assert.ok(plan.sx >= 0 && plan.sy >= 0);
        assert.ok(plan.sx + plan.sw <= width + 0.00001);
        assert.ok(plan.sy + plan.sh <= height + 0.00001);
        const preview = cropPreview(width, height, plan);
        assert.ok(Math.abs(preview.left / preview.imageWidth + plan.sx / width) < 0.00001);
        if (preset.width) assert.deepEqual([plan.width, plan.height], [preset.width, preset.height]);
        else assert.ok(Math.max(plan.width, plan.height) <= 2560);
      }
    }
  }
});

test('裁切放大提示准确，非法尺寸和选区被拒绝', () => {
  const photo = CROP_PRESETS.find((preset) => preset.id === 'one-inch');
  assert.equal(cropPlan(100, 100, photo).upscaled, true);
  assert.equal(cropPlan(1000, 1000, photo).upscaled, false);
  assert.deepEqual([cropPlan(1000, 800, photo).width, cropPlan(1000, 800, photo).height], [295, 413]);
  assert.throws(() => cropPlan(0, 100, photo));
  assert.throws(() => cropPlan(100, 100, undefined));
  assert.throws(() => cropPlan(100, 100, photo, 4));
  assert.throws(() => cropPlan(100, 100, photo, 1, 101));
});
