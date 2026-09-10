const APP_INFO = {
  name: '几样工具',
  englishName: 'few-tools',
  version: '1.0.0',
  filingNumber: '示例备案号',
  filingUrl: 'https://beian.miit.gov.cn/',
};

const NETWORK_DETAILS = {
  'random-choice': '名单整理、抽取和分组在本机完成；不上传名单，不保存历史。复制结果时写入系统剪贴板。',
  'date-calculator': '使用本机日期完成公历计算，不查询网络日历。复制结果时写入系统剪贴板。',
  'image-compressor': '读取用户选择的相册图片，在本机压缩、裁切或添加水印，不上传图片。生成临时文件；仅点击保存时写入相册。',
  'aa-ledger': '分摊计算在本机完成，账本写入本地存储，不同步服务器、不发起付款。复制结果时写入系统剪贴板。',
  'big-two': '计分与结算在本机完成，玩家、当前对局和历史保存在本地，不联网同步。',
  'text-counter': '文本统计在本机完成，不上传、不持久保存原文。复制时只写入统计结果。',
};

module.exports = { APP_INFO, NETWORK_DETAILS };
