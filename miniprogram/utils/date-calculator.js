const DAY = 86400000;

function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('请选择有效日期');
  const [year, month, day] = value.split('-').map(Number);
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  if (year < 1900 || year > 2100 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error('日期范围为 1900–2100 年');
  return timestamp;
}

function dateDifference(start, end, inclusive = false) {
  const days = (parseDate(end) - parseDate(start)) / DAY;
  return { days: Math.abs(days) + (inclusive ? 1 : 0), direction: days < 0 ? '结束日期早于开始日期' : days > 0 ? '结束日期晚于开始日期' : '两个日期相同' };
}

function shiftDate(start, count, direction) {
  if (!/^\d+$/.test(String(count)) || Number(count) > 73000) throw new Error('天数须为 0–73000 的整数');
  if (!['after', 'before'].includes(direction)) throw new Error('请选择推算方向');
  const date = new Date(parseDate(start) + Number(count) * DAY * (direction === 'after' ? 1 : -1));
  const value = date.toISOString().slice(0, 10);
  parseDate(value);
  return { date: value, weekday: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][date.getUTCDay()] };
}

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

module.exports = { parseDate, dateDifference, shiftDate, today };
