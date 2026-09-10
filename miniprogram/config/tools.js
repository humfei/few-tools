// 新工具同时在 app.json 注册页面，并在此配置首页入口。
const tools = [
  {
    id: 'random-choice', name: '随机决定', description: '抽签选择 · 随机分组',
    category: '生活工具', badge: '签',
    keywords: ['随机', '抽签', '选择', '分组', '吃什么'],
    path: '/pages/tools/random-choice/index',
  },
  {
    id: 'date-calculator', name: '日期计算', description: '日期间隔 · 前后推算',
    category: '计算工具', badge: '日',
    keywords: ['日期', '天数', '倒数日', '日历', '时间'],
    path: '/pages/tools/date-calculator/index',
  },
  {
    id: 'image-compressor', name: '图片工具', description: '压缩 · 裁切 · 水印',
    category: '图片工具', badge: '图',
    keywords: ['图片', '照片', '压缩', '尺寸', 'JPEG', 'PNG', '水印', '加水印', '裁切', '裁剪', '证件照', '一寸', '二寸'],
    path: '/pages/tools/image-compressor/index',
  },
  {
    id: 'aa-ledger',
    name: 'AA账本',
    description: '共同开销 · 分摊结算',
    category: '生活工具',
    badge: '账',
    keywords: ['AA', '账本', '分摊', '聚餐', '旅行', '垫付'],
    path: '/pages/tools/aa-ledger/index',
  },
  {
    id: 'big-two',
    name: '锄大地记分',
    description: '四人记分 · 对局记录',
    category: '生活工具',
    badge: '牌',
    keywords: ['锄大地', '大老二', '扑克牌', '计分', '记分', 'big two'],
    path: '/pages/tools/big-two/index',
  },
  {
    id: 'text-counter',
    name: '文本统计',
    description: '字符、单词与行数统计',
    category: '文字工具',
    badge: '字',
    keywords: ['字数', '字符', '单词', '行数', '文字', 'text', 'word'],
    path: '/pages/tools/text-counter/index',
  },
];

module.exports = { tools };
