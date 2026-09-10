const POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center'];

function validateWatermark(options) {
  const text = typeof options.text === 'string' ? options.text.trim() : '';
  if (!text || Array.from(text).length > 40 || /[\r\n]/.test(text)) throw new Error('水印请填写 1–40 个字，暂不支持换行');
  if (!POSITIONS.includes(options.position) || !['white', 'black'].includes(options.color)) throw new Error('水印位置或颜色无效');
  if (!Number.isFinite(options.opacity) || options.opacity < 10 || options.opacity > 100 || !Number.isFinite(options.scale) || options.scale < 2 || options.scale > 8) throw new Error('水印大小或透明度无效');
  return { ...options, text };
}

function drawWatermark(context, width, height, options) {
  const settings = validateWatermark(options);
  if (Math.min(width, height) < 32) throw new Error('图片太小，添加水印至少需要 32 × 32 像素');
  const margin = Math.max(4, Math.round(Math.min(width, height) * 0.035));
  const available = width - margin * 2;
  let fontSize = Math.max(4, Math.round(Math.min(width, height) * settings.scale / 100));
  context.save();
  try {
    context.font = `500 ${fontSize}px sans-serif`;
    const measured = context.measureText(settings.text).width;
    if (measured > available) {
      fontSize = Math.floor(fontSize * available / measured);
      if (fontSize < 4) throw new Error('文字过长，请缩短水印或增加输出尺寸');
      context.font = `500 ${fontSize}px sans-serif`;
    }
    const center = settings.position === 'center';
    const right = settings.position.endsWith('right');
    const top = settings.position.startsWith('top');
    const x = center ? width / 2 : right ? width - margin : margin;
    const y = center ? height / 2 : top ? margin + fontSize / 2 : height - margin - fontSize / 2;
    context.textAlign = center ? 'center' : right ? 'right' : 'left';
    context.textBaseline = 'middle';
    context.globalAlpha = settings.opacity / 100;
    context.lineWidth = Math.max(0.5, fontSize * 0.06);
    context.lineJoin = 'round';
    context.strokeStyle = settings.color === 'white' ? '#222222' : '#ffffff';
    context.fillStyle = settings.color === 'white' ? '#ffffff' : '#222222';
    context.strokeText(settings.text, x, y, available);
    context.fillText(settings.text, x, y, available);
    return { fontSize, x, y, text: settings.text };
  } finally { context.restore(); }
}

module.exports = { POSITIONS, validateWatermark, drawWatermark };
