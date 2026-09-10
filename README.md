# 几样工具（few-tools）

工具合集类微信小程序，使用微信原生 JavaScript、WXML 和 WXSS 开发。提供可搜索的工具首页，包含随机决定、日期计算、图片压缩、AA账本、锄大地记分和文本统计。

## 日常工具

- **随机决定**：每行一个选项，自动去空去重，支持不重复抽取和人数均衡分组；限 2–100 项、每项 40 字。结果可复制，不保存历史，适用于日常趣味选择。
- **日期计算**：公历 1900–2100 年的自然日间隔、前后 N 天推算，含起止日期选项；不排除周末和节假日。按日期计算，不受夏令时小时数变化影响。
- **图片压缩**：从相册选 JPEG/PNG，最大 20 MB、3000 万像素；最长边可选 800/1280/1920/2560，不放大原图。画质 20–95%，输出白底 JPEG，显示前后大小，支持预览及用户主动保存相册。图片不上传，原图不覆盖。文件可能因转码变大，此时会明确提示；实际压缩效果、方向和相册权限仍需在 iOS/Android 真机验证。

图片处理使用微信原生 Canvas 2D 和 `canvasToTempFilePath`，无需新增依赖；相关接口见 [微信 Canvas 文档](https://developers.weixin.qq.com/miniprogram/dev/api/canvas/wx.canvasToTempFilePath.html)。

图片工具中「图片压缩」与「加水印」为平行功能。水印支持 1–40 字、四角或居中、黑白文字、大小和不透明度；长文本自动缩小。水印模式保留原图尺寸及透明区域并导出 PNG，不应用压缩参数，文件可能变大。支持短边至少 32 像素、最长边 4096 像素、最多 1600 万像素；切换模式或修改参数后需重新生成，结果可预览和保存。

## AA账本

创建 2–20 人的本机账本，记录事项、金额、垫付人和分摊成员。支持修改、删除支出及复制转账方案。成员建账后固定，重新建账经确认清空旧账。金额以整数分计算，均分尾差按名单顺序分配；方案不代表付款状态，不发起支付。

仅保存一个当前账本，最多 1000 笔、单笔最多 100 万元，存储键为 `few-tools:aa-ledger:v1`，不联网同步。计算逻辑在 `miniprogram/utils/aa-ledger.js`。

## 锄大地记分说明

从首页搜索「锄大地」或「大老二」进入。支持单字字符头像（默认 1–4）、四人名称与顺序修改、弹窗添加与撤销轮次、四列结算预览、历史对局概览与详情弹窗、删除单场和清空历史。新名称只允许一个字，头像下不再重复显示名称；旧版多字名称兼容读取并用首字展示（玩家1–4 显示数字）。调整顺序时已记分数跟随玩家，历史快照保持不变。历史卡片右上角依次为详情按钮、删除图标，逐轮明细仅在详情弹窗中展示，长列表可滚动。结算保存后开始新对局，名称与顺序保留；撤销和删除需二次确认。

依据用户提供源码的业务逻辑重新实现，未引入原工程、图片、上传脚本或依赖。沿用源码实际执行的 0–52 剩余分口径（源码注释中的 1–13 与实际校验不一致），不额外加权。每轮恰好一人填 0，其余填 1–52；结算分为全场剩余分合计减去本人剩余分的四倍，四人合计为零。填分弹窗中仅有一项空白时自动补 0；多项空白或出现多位出完者仍拒绝保存。本地记录恢复继续严格校验，不补齐损坏记录。输入框无占位文字，启用 `hold-keyboard` 并根据键盘高度调整弹窗；键盘切换效果仍需 iOS/Android 真机验证。

纯计分逻辑位于 `miniprogram/utils/big-two.js`，页面位于 `miniprogram/pages/tools/big-two/`。所有记录以 `few-tools:big-two:v1` 单一存储键保存在本机，不联网；结算时一次写入历史和新对局，写入失败会保留原状态。清理小程序数据或更换设备后无法恢复记录，暂无跨设备同步。

## 设置与备案信息

在「设置 → 工具排序」点击上下箭头调整首页排列，按从左到右、从上到下展示；每次调整自动保存至本机 `few-tools:tool-order:v1`，不联网同步。可确认恢复默认顺序；新增工具自动追加到末尾，搜索也遵循自定义顺序。

首页右上角齿轮按钮提供「设置」入口，含工具排序、介绍、页尾版本号、存储空间、联网说明、权限与数据说明、使用帮助及微信反馈。存储总量来自 `wx.getStorageInfoSync`，单项按 JSON UTF-8 大小估算，不含临时图片、代码包或相册。仅可清理 AA账本、锄大地和首页工具排序的白名单存储键，操作需确认，其他键保留；不会调用全局 `clearStorage`。当前无完整数据备份/导入功能。

六个工具当前无主动业务请求；首页的备案查询仅在点击后访问工信部网站，微信反馈由用户主动提交。微信代码加载/更新、分享及系统云相册可能联网，不能把工具本机计算表述为微信客户端完全不联网。新增工具需同步维护 `miniprogram/config/app-info.js` 中的联网说明。

备案号使用用户提供的 `示例备案号`，统一配置于 `app-info.js`，仅展示在首页底部，点击进入备案查询。工信部信管〔2023〕105号第二部分第（八）项要求在显著位置展示编号并按要求链接备案系统，参见 [工信部通知](https://www.miit.gov.cn/zwgk/zcwj/wjfb/tz/art/2023/art_920db564162e4312916a01bed6540ad8.html)。这是 APP/小程序的显著位置要求，不直接套用网站主页底部中央的旧规定。

「工信部备案查询」固定使用 `https://beian.miit.gov.cn/` 的 web-view，未附带账本/文本/图片参数；失败页提供复制网址。**发布前需核对号码与本小程序备案记录一致，并真机验证查询链接。web-view 受微信主体资质与业务域名规则限制，开发者工具能打开不代表线上可用；当前未代为完成后台配置，复制网址不应被视为已经满足直接链接要求。** 本次只实现展示与查询入口，没有提交或修改备案。

## 启动步骤

1. 使用微信开发者工具导入本项目根目录 `few-tools/`，目录中包含 `project.config.json`。
2. 项目名称填写「几样工具」，选择小程序项目。配置已绑定「几样工具」的 AppID `wx0000000000000000`，请使用具有该小程序开发权限的微信账号登录。
3. 确认小程序目录为 `miniprogram/`，选择工具内可用的稳定版基础库，点击「编译」。首页路由为 `pages/index/index`。
4. 在模拟器搜索「字数」并打开「文本统计」，输入文字检查结果。配置可用的 AppID 后，通过「预览」或「真机调试」验证手机端体验。

运行小程序无需安装第三方包，也无需执行「构建 npm」。Node.js 仅用于本地检查和测试，要求版本 22 或更高。开发者工具个人设置存放在被忽略的 `project.private.config.json` 中。

## 微信开发者工具 Skills

项目级技能包位于 `.agents/skills/wechatide-skill/`，来自导出的 `wechatide-skill-0.3.10.zip`，版本为 **0.3.10**。保留官方原始文件和目录结构，包含一个总入口、9 个场景 Skill，以及配套参考文档和脚本。

从 [根入口 SKILL.md](.agents/skills/wechatide-skill/SKILL.md) 开始，按任务读取编译、预览、调试、自动化或项目管理等场景文档。可以在下一轮对话中说：「使用 wechatide-skill 检查开发者工具状态」。首次连接时按官方流程检查环境、登录和授权。

Codex 自动识别项目的 `.agents/skills/`；若技能列表未更新，可重启 Codex。加载机制见 [OpenAI 官方 Skills 文档](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills)。后续更新请从开发者工具重新导出完整技能包，保持文档、工具清单和脚本版本一致。

## 开发与验证命令

在项目根目录直接执行：

```powershell
npm run check
npm test
npm run test:watch
```

- `npm run check`：检查 JavaScript 语法、JSON 格式、页面文件、组件引用、工具路由和文件末尾空白。
- `npm test`：使用 Node.js 内置测试框架验证统计逻辑、搜索、导航事件及复制和清空流程。
- `npm run test:watch`：修改文件后自动重新执行测试，按 `Ctrl+C` 退出。

上述命令无需先运行 `npm install`。小程序编译由微信开发者工具负责；Node.js 检查不编译 WXML/WXSS，也不模拟完整微信运行环境。提交前还需在开发者工具和真机验证页面布局、返回导航、搜索空状态、长文本输入与复制失败提示。

## 目录结构

```text
few-tools/
├─ .agents/skills/wechatide-skill/  # 微信开发者工具官方 Skills
├─ miniprogram/
│  ├─ app.js / app.json / app.wxss   # 小程序入口、路由与全局样式
│  ├─ sitemap.json                  # 页面索引配置
│  ├─ config/tools.js               # 工具注册表
│  ├─ components/tool-card/         # 首页工具卡片
│  ├─ pages/index/                  # 工具首页与搜索
│  ├─ pages/tools/text-counter/     # 文本统计页面
│  ├─ styles/theme.wxss             # 颜色与圆角变量
│  └─ utils/                        # 可独立测试的业务逻辑
├─ scripts/check-project.js         # 项目结构与语法检查
├─ tests/                          # Node.js 测试
├─ project.config.json             # 微信开发者工具配置
├─ package.json                    # 本地开发命令
└─ AGENTS.md                       # 贡献与 Agent 执行约定
```

## 新增一个工具

1. 在 `miniprogram/pages/tools/<tool-id>/` 创建 `index.js`、`index.json`、`index.wxml`、`index.wxss`，工具标识使用小写短横线，如 `unit-converter`。
2. 在 `miniprogram/app.json` 的 `pages` 中注册 `pages/tools/<tool-id>/index`。
3. 在 `miniprogram/config/tools.js` 添加工具信息：首页会自动生成卡片，名称、分类、描述和关键词都会参与搜索。

```javascript
{
  id: 'unit-converter',
  name: '单位换算',
  description: '快速换算常用单位。',
  category: '生活工具',
  badge: '尺',
  keywords: ['长度', '米', '厘米'],
  path: '/pages/tools/unit-converter/index',
}
```

4. 将计算或转换逻辑放入 `miniprogram/utils/`，避免依赖 `wx`、`Page` 或页面状态；微信接口调用留在页面或组件中。
5. 在 `tests/<tool-id>.test.js` 增加正常、边界及失败用例，运行检查和测试，再通过开发者工具编译新页面。工具注册表变化时同步调整目录相关测试。

## 文本统计口径

- 字符按 Unicode 码点统计，含标点和空白；组合表情可能包含多个码点。先将 CRLF 和 CR 换行统一为 LF。
- 去空白字符数排除空格、换行、制表符和全角空格等空白字符。
- 英文单词按连续英文字母统计，支持词内的撇号和连字符，不提供中文分词。
- 空文本为零行；非空文本按换行分隔，包含空行。
- 输入最多 10000 字符，由原生 `textarea` 的 `maxlength` 控制；统计结果不作为输入上限的判定依据。文本只保留在当前页面内存中，不写入本地存储、不发送网络请求；仅点击复制时写入统计结果到剪贴板。

## 官方参考

工程配置参考微信团队维护的 [小程序示例配置](https://github.com/wechat-miniprogram/miniprogram-demo/blob/master/project.config.json) 与 [Quickstart 配置](https://github.com/wechat-miniprogram/miniprogram-quickstart/blob/master/project.config.json)，页面注册方式可参考 [示例 app.json](https://github.com/wechat-miniprogram/miniprogram-demo/blob/master/miniprogram/app.json)。
