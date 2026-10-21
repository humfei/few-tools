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


test('审核原因区分文字待复核、内容风险和服务故障', async () => {
  const makeCloud = (suggest) => ({ openapi: { security: {
    async msgSecCheck() { return { errCode: 0, result: { suggest } }; },
    async imgSecCheck() { return { errCode: 0 }; },
  } } });
  await assert.rejects(checkImage({ image, text: '测试' }, {}, makeCloud('review')), (error) => error.code === 'CONTENT_REJECTED' && /水印文字.*进一步审核/.test(error.message));
  await assert.rejects(checkImage({ image, text: '测试' }, {}, makeCloud('risky')), (error) => error.code === 'CONTENT_REJECTED' && /水印文字.*存在风险/.test(error.message));
  const cloud = makeCloud('pass');
  cloud.openapi.security.imgSecCheck = async () => ({ errCode: 87014 });
  await assert.rejects(checkImage({ image }, {}, cloud), (error) => error.code === 'CONTENT_REJECTED' && /图片.*未提供具体原因/.test(error.message));
  cloud.openapi.security.imgSecCheck = async () => ({ errCode: 40001 });
  await assert.rejects(checkImage({ image }, {}, cloud), (error) => error.code === 'SAFETY_UNAVAILABLE' && /服务暂不可用/.test(error.message));
  cloud.openapi.security.msgSecCheck = async () => { throw { errCode: 87014 }; };
  await assert.rejects(checkImage({ image, text: '测试' }, {}, cloud), (error) => error.code === 'CONTENT_REJECTED' && /水印文字/.test(error.message));
});
