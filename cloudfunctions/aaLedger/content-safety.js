// 图片仅在本次调用中用于审核，不写入数据库或云存储。
async function checkImage(event, context, cloud) {
  const invalid = () => { throw Object.assign(new Error('图片审核数据无效，请重新选择图片'), { code: 'INVALID' }); };
  if (typeof event.image !== 'string' || event.image.length > 1400000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(event.image)) invalid();
  const buffer = Buffer.from(event.image, 'base64');
  if (!buffer.length || buffer.length > 1024 * 1024 || buffer[0] !== 255 || buffer[1] !== 216 || buffer[2] !== 255) invalid();
  if (event.text !== undefined && (typeof event.text !== 'string' || event.text.length > 80)) invalid();
  let stage = '图片';
  const rejected = (message) => Object.assign(new Error(message), { code: 'CONTENT_REJECTED' });
  try {
    const safety = cloud && cloud.openapi && cloud.openapi.security;
    if (!safety) throw new Error('unavailable');
    if (event.text && event.text.trim()) {
      stage = '水印文字';
      const text = await safety.msgSecCheck({ content: event.text.trim(), version: 2, scene: 3, openid: context.OPENID });
      if (text && Number(text.errCode) === 87014) throw rejected('水印文字未通过微信检查：内容可能存在风险，微信未提供具体原因。请修改文字后重试。');
      if (!text || text.errCode !== 0 || !text.result) throw new Error('文字检查未返回有效结果');
      if (text.result.suggest === 'review') throw rejected('水印文字未通过微信检查：微信判定内容需要进一步审核，暂不能使用。请修改文字后重试。');
      if (text.result.suggest === 'risky') throw rejected('水印文字未通过微信检查：微信判定内容存在风险。请修改文字后重试。');
      if (text.result.suggest !== 'pass') throw new Error('文字检查结果未知');
    }
    stage = '图片';
    const result = await safety.imgSecCheck({ media: { contentType: 'image/jpeg', value: buffer } });
    if (result && Number(result.errCode) === 87014) throw rejected('图片未通过微信检查：内容可能存在风险，微信未提供具体原因。请更换图片后重试。');
    if (!result || result.errCode !== 0) throw new Error('图片检查未返回有效结果');
    return { passed: true };
  } catch (error) {
    if (error.code === 'CONTENT_REJECTED') throw error;
    if (Number(error.errCode) === 87014) throw rejected(`${stage}未通过微信检查：内容可能存在风险，微信未提供具体原因。请${stage === '图片' ? '更换图片' : '修改文字'}后重试。`);
    console.error('Image safety unavailable', error.errCode || error.code || 'UNKNOWN', error.errMsg || error.message);
    throw Object.assign(new Error(`${stage}检查未完成：微信检查服务暂不可用，请稍后重试。`), { code: 'SAFETY_UNAVAILABLE' });
  }
}
module.exports = { checkImage };
