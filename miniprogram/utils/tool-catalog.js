function filterTools(tools, keyword = '') {
  const query = keyword.trim().toLowerCase();

  if (!query) {
    return tools.slice();
  }

  return tools.filter((tool) => {
    const searchable = [
      tool.name,
      tool.description,
      tool.category,
      ...(tool.keywords || []),
    ].join(' ').toLowerCase();

    return searchable.includes(query);
  });
}

module.exports = { filterTools };
