const APP_INFO = {
  name: '几样工具',
  englishName: 'few-tools',
  version: '1.0.31',
  filingNumber: require('./deployment').filingNumber,
  filingUrl: 'https://beian.miit.gov.cn/',
};

const NETWORK_DETAILS = {
  'image-compressor': '每次选图都会联网发送缩略图给微信做内容安全检查。通过后才能在本机压缩、加水印和保存。水印文字不会上传，图片工具不保存云端图片历史。',
  'random-choice': '名单不上传，也不保存历史。',
  'date-calculator': '日期计算无需联网。',
  'aa-ledger': '云端模式需要联网，成员姓名、分组和账目保存在云端，可邀请成员协作。本地模式可以离线记账，数据只存在这台手机上，不支持邀请、协作或跨设备同步。',
  'big-two': '对局记录保存在这台手机上，不会上传。',
  'text-counter': '文字不上传，也不保存。',
};

module.exports = { APP_INFO, NETWORK_DETAILS };
