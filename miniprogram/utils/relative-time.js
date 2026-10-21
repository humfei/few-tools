function relativeTime(time, now = Date.now()) {
  if (!Number.isFinite(time)) return '';
  const difference = now - time;
  const minutes = Math.floor(Math.abs(difference) / 60000);
  if (minutes < 1) return difference >= 0 ? '刚刚' : '即将';
  const suffix = difference >= 0 ? '前' : '后';
  if (minutes < 60) return `${minutes} 分钟${suffix}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时${suffix}`;
  return `${Math.floor(hours / 24)} 天${suffix}`;
}

module.exports = { relativeTime };
