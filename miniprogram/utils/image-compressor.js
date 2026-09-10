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

module.exports = { fitImage, formatBytes };
