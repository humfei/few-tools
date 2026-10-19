const APP_INFO = {
  name: '几样工具',
  englishName: 'few-tools',
  version: '1.0.6',
  filingNumber: '示例备案号',
  filingUrl: 'https://beian.miit.gov.cn/',
};

const NETWORK_DETAILS = {
  'random-choice': '名单整理、抽取和分组在本机完成；不上传名单，不保存历史。复制结果时写入系统剪贴板。',
  'date-calculator': '使用本机日期完成公历计算，不查询网络日历。复制结果时写入系统剪贴板。',
  'aa-ledger': '账本通过微信云开发保存至当前微信账号，上传成员姓名、家庭归属、受邀设置、支出与分摊数据；读取和保存需要联网。生成分享时保存结算快照，持有链接的人可只读查看，创建者可撤销。使用微信身份识别账本归属，不发起付款。',
  'big-two': '计分与结算在本机完成，玩家、当前对局和历史保存在本地，不联网同步。',
  'text-counter': '文本统计在本机完成，不上传、不持久保存原文。复制时只写入统计结果。',
};

module.exports = { APP_INFO, NETWORK_DETAILS };
