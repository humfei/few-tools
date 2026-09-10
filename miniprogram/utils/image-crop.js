const { fitImage } = require('./image-compressor');

const CROP_PRESETS = [
  { id: 'square', label: '1:1', ratio: 1 },
  { id: 'landscape', label: '4:3', ratio: 4 / 3 },
  { id: 'portrait', label: '3:4', ratio: 3 / 4 },
  { id: 'wide', label: '16:9', ratio: 16 / 9 },
  { id: 'vertical', label: '9:16', ratio: 9 / 16 },
  { id: 'one-inch', label: '一寸', detail: '25 × 35 mm · 295 × 413 px', width: 295, height: 413 },
  { id: 'two-inch', label: '二寸', detail: '35 × 49 mm · 413 × 579 px', width: 413, height: 579 },
  { id: 'small-one', label: '小一寸', detail: '22 × 32 mm · 260 × 378 px', width: 260, height: 378 },
];

function cropPlan(width, height, preset, zoom = 1, offsetX = 50, offsetY = 50) {
  if (![width, height].every((value) => Number.isInteger(value) && value > 0) || !preset || ![zoom, offsetX, offsetY].every(Number.isFinite) || zoom < 1 || zoom > 3 || offsetX < 0 || offsetX > 100 || offsetY < 0 || offsetY > 100) throw new Error('裁切参数无效');
  const ratio = preset.width ? preset.width / preset.height : preset.ratio;
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('裁切比例无效');
  const sw = Math.min(width, height * ratio) / zoom;
  const sh = sw / ratio;
  const size = preset.width ? { width: preset.width, height: preset.height } : fitImage(Math.max(1, Math.round(sw)), Math.max(1, Math.round(sh)), 2560);
  return { sx: (width - sw) * offsetX / 100, sy: (height - sh) * offsetY / 100, sw, sh, ...size, upscaled: size.width > sw || size.height > sh };
}

function cropPreview(width, height, plan) {
  const frameWidth = Math.min(620, 420 * plan.sw / plan.sh);
  const scale = frameWidth / plan.sw;
  return { frameWidth, frameHeight: plan.sh * scale, imageWidth: width * scale, imageHeight: height * scale, left: -plan.sx * scale, top: -plan.sy * scale };
}

module.exports = { CROP_PRESETS, cropPlan, cropPreview };
