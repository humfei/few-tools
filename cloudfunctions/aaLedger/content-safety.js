// 图片仅在本次调用中用于审核，不写入数据库或云存储。
async function checkImage(event, context, cloud) {
  const invalid = () => { throw Object.assign(new Error('图片审核数据无效，请重新选择图片'), { code: 'INVALID' }); };
  if (typeof event.image !== 'string' || event.image.length > 1400000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(event.image)) invalid();
  const buffer = Buffer.from(event.image, 'base64');
  if (!buffer.length || buffer.length > 1024 * 1024 || buffer[0] !== 255 || buffer[1] !== 216 || buffer[2] !== 255) invalid();
  if (event.text !== undefined && (typeof event.text !== 'string' || event.text.length > 80)) invalid();
  try {
    const safety = cloud && cloud.openapi && cloud.openapi.security;
    if (!safety) throw new Error('unavailable');
    if (event.text && event.text.trim()) {
      const text = await safety.msgSecCheck({ content: event.text.trim(), version: 2, scene: 3, openid: context.OPENID });
      if (text.errCode !== 0 || !text.result || text.result.suggest !== 'pass') throw Object.assign(new Error('请修改水印内容后重试'), { code: 'CONTENT_REJECTED' });
    }
    const result = await safety.imgSecCheck({ media: { contentType: 'image/jpeg', value: buffer } });
    if (result.errCode !== 0) throw Object.assign(new Error('这张图片暂不能处理，请换一张'), { code: 'CONTENT_REJECTED' });
    return { passed: true };
  } catch (error) {
    if (error.code === 'CONTENT_REJECTED' || Number(error.errCode) === 87014) throw Object.assign(new Error('内容未通过检查，请更换图片或水印文字'), { code: 'CONTENT_REJECTED' });
    console.error('Image safety unavailable', error.errCode || error.code || 'UNKNOWN', error.errMsg || error.message);
    throw Object.assign(new Error('图片检查暂不可用，请稍后重试'), { code: 'SAFETY_UNAVAILABLE' });
  }
}
module.exports = { checkImage };
