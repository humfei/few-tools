function fitImage(width, height, maxEdge) {
  if (![width, height, maxEdge].every((value) => Number.isInteger(value) && value > 0)) throw new Error('图片尺寸无效');
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

// 先降低 JPEG 质量，再缩小尺寸；只返回实际大小不超过目标的文件。
async function compressToTarget(width, height, target, render) {
  if (!Number.isFinite(target) || target < 1 || target > 20 * 1024 * 1024) throw new Error('目标大小请输入 0–20480 KB 之间的有效数值');
  let size = fitImage(width, height, 4096);
  for (let round = 0; round < 9; round += 1) {
    let low = 0.1;
    let high = 0.95;
    let best = null;
    const smallest = await render(size.width, size.height, low);
    if (smallest.size <= target) {
      best = smallest;
      for (let step = 0; step < 6; step += 1) {
        const quality = (low + high) / 2;
        const file = await render(size.width, size.height, quality);
        if (file.size <= target) { best = file; low = quality; } else high = quality;
      }
      return best;
    }
    const factor = Math.min(0.8, Math.sqrt(target / smallest.size) * 0.9);
    size = { width: Math.max(1, Math.floor(size.width * factor)), height: Math.max(1, Math.floor(size.height * factor)) };
  }
  throw new Error('无法压缩到这个大小，请调大目标后重试');
}

module.exports = { fitImage, formatBytes, compressToTarget };
