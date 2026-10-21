const test = require('node:test');
const assert = require('node:assert/strict');
const { checkImage } = require('../cloudfunctions/aaLedger/content-safety');
const image = Buffer.from([255, 216, 255, 0]).toString('base64');
test('图片和水印必须明确通过，文字审核使用可信身份', async () => {
  let args;
  const cloud = { openapi: { security: { async imgSecCheck() { return { errCode: 0 }; }, async msgSecCheck(value) { args = value; return { errCode: 0, result: { suggest: 'pass' } }; } } } };
  assert.equal((await checkImage({ image, text: '仅供参考', openid: 'fake' }, { OPENID: 'trusted' }, cloud)).passed, true);
  assert.equal(args.openid, 'trusted');
  cloud.openapi.security.msgSecCheck = async () => ({ errCode: 0, result: { suggest: 'review' } });
  await assert.rejects(checkImage({ image, text: '文字' }, { OPENID: 'trusted' }, cloud), { code: 'CONTENT_REJECTED' });
});
test('违规、异常、空响应与无效图片均不放行', async () => {
  for (const result of [{ errCode: 87014 }, {}, null]) {
    const cloud = { openapi: { security: { async imgSecCheck() { return result; } } } };
    await assert.rejects(checkImage({ image }, {}, cloud));
  }
  await assert.rejects(checkImage({ image }, {}, {}), { code: 'SAFETY_UNAVAILABLE' });
  await assert.rejects(checkImage({ image: 'bad' }, {}, {}), { code: 'INVALID' });
});
