const APP_INFO = {
  name: '几样工具',
  englishName: 'few-tools',
  version: '1.0.31',
  filingNumber: require('./deployment').filingNumber,
  filingUrl: 'https://beian.miit.gov.cn/',
};

const NETWORK_DETAILS = {
  'image-compressor': '每次选择图片时联网检查一次，将缩略图发送至微信内容安全接口。检查通过后，压缩和水印在本机完成，不再重复检查，水印文字不上传，工具不保存云端图片历史；保存到相册需你的许可。',
  'random-choice': '名单不上传，也不保存历史。',
  'date-calculator': '日期计算无需联网。',
  'aa-ledger': '成员姓名、分组和账目保存在云端，打开和保存需要联网。普通成员绑定后可记支出、修改自己记录的支出，以及更新与自己有关的转账状态；受邀成员仅可查看隐藏受邀信息后的账目。记账人管理整个账本，删除账本后邀请失效。',
  'big-two': '对局记录保存在这台手机上，不会上传。',
  'text-counter': '文字不上传，也不保存。',
};

module.exports = { APP_INFO, NETWORK_DETAILS };
