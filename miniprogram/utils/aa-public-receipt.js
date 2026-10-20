// 对外导出仅使用副本：保留金额，隐藏受邀姓名与身份说明。
function publicReceipt(data) {
  const names = [...(data.freeNames || [])].sort((a, b) => b.length - a.length);
  const aliases = new Map();
  const used = new Set([
    ...(data.members || []),
    ...data.transfers.flatMap((item) => [item.from, item.to]),
    ...data.visibleRows.map((item) => item.name),
  ]);
  names.forEach((name) => {
    let alias = '同行';
    let suffix = 1;
    while (used.has(alias)) alias = `同行${suffix++}`;
    used.add(alias);
    aliases.set(name, alias);
  });
  const redact = (value) => {
    if (!names.length) return value || '';
    // 单次替换，避免新生成的称呼再次被短姓名命中。
    const pattern = new RegExp(names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    return String(value || '').replace(pattern, (name) => aliases.get(name));
  };
  return {
    ...data,
    title: redact(data.title),
    freeNames: [],
    freeNamesText: '',
    visibleRows: data.visibleRows.map((row) => ({ ...row, name: redact(row.name), people: '' })),
    transfers: data.transfers.map((item) => ({ ...item, from: redact(item.from), to: redact(item.to) })),
  };
}

module.exports = { publicReceipt };
