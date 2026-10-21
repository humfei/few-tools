const APP_INFO = {
  name: '几样工具',
  englishName: 'few-tools',
  version: '1.0.19',
  filingNumber: '示例备案号',
  filingUrl: 'https://beian.miit.gov.cn/',
};

const NETWORK_DETAILS = {
  'image-compressor': '选择图片及生成结果时需联网，将用于审核的缩略图和水印文字发送至微信内容安全接口。压缩、裁切和水印在本机完成，工具不保存云端图片历史；保存到相册需你的许可。',
  'random-choice': '名单不上传，也不保存历史。',
  'date-calculator': '日期计算无需联网。',
  'aa-ledger': '成员姓名、分组和账目保存在当前微信账号下，打开和保存需要联网。分享内容根据成员身份展示，其他人不能修改账目；认领获确认后可修改自己的名称。你可以随时停止分享。',
  'big-two': '对局记录保存在这台手机上，不会上传。',
  'text-counter': '文字不上传，也不保存。',
};

module.exports = { APP_INFO, NETWORK_DETAILS };
