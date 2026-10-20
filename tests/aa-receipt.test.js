const test = require('node:test');
const assert = require('node:assert/strict');
const { receiptLayout, saveReceipt } = require('../miniprogram/utils/aa-receipt');
const { publicReceipt } = require('../miniprogram/utils/aa-public-receipt');
const data = {
  title: '一家人一起去旅行的结算单', total: '90.00', expenses: [{}], settlementMode: 'family',
  visibleRows: [{ name: '家庭1', people: '甲、乙', paid: '90.00', share: '60.00', label: '应收', balance: '30.00' }],
  transfers: [{ from: '丙', to: '乙', amount: '30.00' }], freeNamesText: '',
};
test('结算图片长文字换行且末行在画布内，转账使用负责人', () => {
  const layout = receiptLayout(data, (text, size) => Array.from(text).length * size);
  assert.ok(layout.lines.some((line) => line.text === '丙 → 乙'));
  assert.ok(layout.lines.every((line) => line.y + line.size < layout.height));
  assert.ok(layout.lines.every((line) => Array.from(line.text).length * line.size <= line.width));
  assert.ok(!layout.lines.some((line) => line.text.includes('截图模式')));
});
test('导出完成后才保存图片，保存失败向页面抛出，不伪装成功', async () => {
  const ctx = { font: '', measureText: (text) => ({ width: text.length * 20 }), scale() {}, fillRect() {}, fillText() {} };
  const canvas = { getContext: () => ctx };
  let exported = false;
  const api = {
    createSelectorQuery() { return { select() { return this; }, fields() { return this; }, exec(fn) { fn([{ node: canvas }]); } }; },
    canvasToTempFilePath({ success }) { exported = true; success({ tempFilePath: 'receipt.png' }); },
    saveImageToPhotosAlbum({ filePath, fail }) { assert.equal(exported, true); assert.equal(filePath, 'receipt.png'); fail(new Error('permission denied')); },
  };
  await assert.rejects(saveReceipt(api, data), /permission denied/);
  assert.ok(canvas.height > 0);
});

test('长姓名和大金额在各自列内换行，所有区块完整落在图片内', () => {
  const layout = receiptLayout({ ...data, total: '2000000000.00', visibleRows: Array.from({ length: 20 }, (_, i) => ({ name: '很长的家庭成员姓名测试', people: '甲乙丙丁戊己庚辛壬癸'.repeat(12), paid: '2000000000.00', share: '1000000000.00', label: '应收', balance: '1000000000.00', color: '#497c69' })) }, (text, size) => Array.from(text).length * size);
  assert.ok(layout.lines.every((line) => Array.from(line.text).length * line.size <= line.width));
  assert.ok(layout.lines.every((line) => line.y + line.size < layout.height));
  assert.ok(layout.blocks.every((block) => block.y + block.height < layout.height));
  assert.ok(layout.lines.some((line) => line.align === 'right' && line.text === '垫付'));
});

test('结算图片不带产品名称，应收绿色、应付砖红色、已平灰色', () => {
  const layout = receiptLayout({ ...data, visibleRows: ['应收', '应付', '已平'].map((label) => ({ name: '成员', paid: '1.00', share: '1.00', balance: '0.00', label })) }, (text, size) => text.length * size);
  assert.ok(!layout.lines.some((line) => line.text.includes('几样')));
  assert.equal(layout.lines.find((line) => line.text.startsWith('应收')).color, '#497c69');
  assert.equal(layout.lines.find((line) => line.text.startsWith('应付')).color, '#b94f2b');
  assert.equal(layout.lines.find((line) => line.text.startsWith('已平')).color, '#887e70');
});

test('发群结果隐藏受邀姓名和组内名单，垫付款与转账关系保留且不改原数据', () => {
  const source = { ...data, title: '爷爷的旅行', members: ['爷爷', '小明', '同行'], freeNames: ['爷爷'], freeNamesText: '爷爷',
    visibleRows: [{ name: '爷爷组', people: '爷爷、小明', paid: '90.00', share: '60.00', label: '应收', balance: '30.00' }],
    transfers: [{ from: '同行', to: '爷爷', amount: '30.00' }] };
  const before = JSON.stringify(source);
  const result = publicReceipt(source);
  assert.equal(result.transfers[0].from, '同行');
  assert.equal(result.transfers[0].to, '同行1');
  assert.equal(result.transfers[0].amount, '30.00');
  assert.equal(result.visibleRows[0].people, '');
  assert.equal(result.visibleRows[0].paid, '90.00');
  const layout = receiptLayout(result, (text, size) => text.length * size);
  const content = layout.lines.map(line => line.text).join('');
  assert.ok(!content.includes('爷爷'));
  assert.ok(!content.includes('受邀'));
  assert.ok(content.indexOf('转账建议') < content.indexOf('分摊明细'));
  assert.equal(JSON.stringify(source), before);
});
