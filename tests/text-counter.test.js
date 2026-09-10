const test = require('node:test');
const assert = require('node:assert/strict');
const { countText, formatTextStats } = require('../miniprogram/utils/text-counter');

const cases = [
  ['空文本全部为零', '', { characters: 0, withoutWhitespace: 0, words: 0, lines: 0 }],
  ['中文逐字统计', '几样工具', { characters: 4, withoutWhitespace: 4, words: 0, lines: 1 }],
  ['英文标点不增加单词数', 'Hello, world!', { characters: 13, withoutWhitespace: 12, words: 2, lines: 1 }],
  ['混合中文、表情与 Windows 换行', '中文 A😊\r\nB\t', { characters: 8, withoutWhitespace: 5, words: 2, lines: 2 }],
  ['连续换行保留空行', '\r\n\r', { characters: 2, withoutWhitespace: 0, words: 0, lines: 3 }],
  ['词内撇号与连字符保留为一个单词', 'don’t re-enter', { characters: 14, withoutWhitespace: 13, words: 2, lines: 1 }],
  ['全角空格和制表符属于空白', '\u3000\t \n', { characters: 4, withoutWhitespace: 0, words: 0, lines: 2 }],
  ['组合表情按 Unicode 码点统计', '👨‍👩‍👧‍👦', { characters: 7, withoutWhitespace: 7, words: 0, lines: 1 }],
  ['支持输入上限长度的文本', 'a'.repeat(10000), { characters: 10000, withoutWhitespace: 10000, words: 1, lines: 1 }],
];

for (const [name, input, expected] of cases) {
  test(name, () => {
    assert.deepEqual(countText(input), expected);
  });
}

test('非字符串输入明确报错', () => {
  for (const value of [null, undefined, 42, {}, []]) {
    assert.throws(() => countText(value), TypeError);
  }
});

test('复制内容使用明确的中文统计标签', () => {
  const result = formatTextStats(countText('Hi 中文'));
  assert.equal(result, '字符数：5\n去空白字符数：4\n英文单词：1\n行数：1');
});
