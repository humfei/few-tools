function parseOptions(text) {
  const items = [...new Set(text.split(/\r?\n/).map((item) => item.trim()).filter(Boolean))];
  if (items.length < 2 || items.length > 100) throw new Error('请填写 2–100 个不同选项，每行一个');
  if (items.some((item) => item.length > 40)) throw new Error('每个选项最多 40 字');
  return items;
}

function decide(items, count, mode, random = Math.random) {
  const number = Number(count);
  if (!['pick', 'group'].includes(mode) || !Number.isInteger(number) || number < 1 || number > items.length) throw new Error('数量须为 1 到选项数之间的整数');
  const shuffled = items.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
  }
  if (mode === 'pick') return [{ title: '抽取结果', items: shuffled.slice(0, number) }];
  const groups = Array.from({ length: number }, (_, index) => ({ title: `第 ${index + 1} 组`, items: [] }));
  shuffled.forEach((item, index) => groups[index % number].items.push(item));
  return groups;
}

module.exports = { parseOptions, decide };
