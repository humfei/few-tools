const STORAGE_KEY = 'few-tools:tool-order:v1';

function orderTools(tools, ids) {
  const remaining = new Map(tools.map((tool) => [tool.id, tool]));
  const result = [];
  if (Array.isArray(ids)) ids.forEach((id) => {
    if (remaining.has(id)) { result.push(remaining.get(id)); remaining.delete(id); }
  });
  return result.concat([...remaining.values()]);
}

function moveTool(items, id, offset) {
  const index = items.findIndex((item) => item.id === id);
  const target = index + offset;
  if (![-1, 1].includes(offset) || index < 0 || target < 0 || target >= items.length) return items.slice();
  const result = items.slice();
  [result[index], result[target]] = [result[target], result[index]];
  return result;
}

module.exports = { STORAGE_KEY, orderTools, moveTool };
