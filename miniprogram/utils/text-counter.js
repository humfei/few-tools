function countText(text) {
  if (typeof text !== 'string') {
    throw new TypeError('文本统计仅接受字符串。');
  }

  const normalized = text.replace(/\r\n?/g, '\n');
  const characters = Array.from(normalized);
  const words = normalized.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || [];

  return {
    characters: characters.length,
    withoutWhitespace: characters.filter((character) => !/\s/.test(character)).length,
    words: words.length,
    lines: normalized.length === 0 ? 0 : normalized.split('\n').length,
  };
}

function formatTextStats(stats) {
  return [
    `字符数：${stats.characters}`,
    `去空白字符数：${stats.withoutWhitespace}`,
    `英文单词：${stats.words}`,
    `行数：${stats.lines}`,
  ].join('\n');
}

module.exports = { countText, formatTextStats };
