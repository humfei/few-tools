# Repository Guidelines

## 项目定位

「几样工具」（英文名称：`few-tools`）是工具合集类微信小程序。各项工具按功能独立组织，共享组件与通用逻辑统一复用。用户界面和项目文档统一使用中文。

## 项目结构与模块组织

前端使用微信原生 JavaScript、WXML、WXSS，无第三方运行依赖。`miniprogram/` 为小程序根目录，`project.config.json` 为开发者工具配置。AA账本云函数在 `cloudfunctions/aaLedger/`，使用官方 `wx-server-sdk`；部署与权限规则见 `cloudfunctions/README.md`。

页面位于 `miniprogram/pages/`，复用组件位于 `components/`，纯业务逻辑位于 `utils/`，主题位于 `styles/theme.wxss`。`config/tools.js` 注册工具入口；新增工具须同步注册 `app.json` 路由。根目录 `tests/` 存放测试，`scripts/` 存放检查脚本。

## 构建、测试与本地开发

在微信开发者工具导入项目根目录，填写 AppID 或选择测试号，点击「编译」。完整步骤见 `README.md`。本地检查使用 Node.js 22+，无需安装依赖。

- `npm run check`：检查语法、JSON、页面与组件文件及注册路由。
- `npm test`：执行 Node.js 内置测试。
- `npm run test:watch`：监听修改并重新测试。
- `npm run prepare:cloud`：将共用账本校验逻辑同步至云函数；修改 `utils/aa-ledger.js` 后必须执行，部署时在云端安装依赖。
- 编译、预览和真机调试使用微信开发者工具；个人配置 `project.private.config.json` 不提交。

## 编码风格与命名

遵循 `.editorconfig`：UTF-8、LF、两个空格缩进、文件末尾换行。JavaScript 使用 CommonJS、单引号、分号和 `camelCase` 标识符。目录与工具标识使用小写短横线，例如 `text-counter/`。页面和组件使用同名 `index.js/json/wxml/wxss`。

业务逻辑与 `wx` 接口分离。当前未引入 ESLint 或格式化依赖；保持现有风格。沟通、文档和 Git 提交说明统一使用中文。

## 测试规范

使用 `node:test` 与 `node:assert/strict`，文件命名为 `tests/<module>.test.js`，测试名称用中文描述行为。验证正常、空值、无效输入及边界情况；修复缺陷时增加回归测试。暂无覆盖率门槛。提交前运行检查与测试；页面模拟测试不能替代开发者工具和真机验证，未验证项须说明。

## 提交与合并请求

当前无 Git 历史可供归纳。初始化后建议采用“类型：中文说明”，例如 `docs: 补充开发指南`、`fix: 修复空输入处理`。每次提交聚焦一个目的。

合并请求说明变更目的、涉及的工具及验证结果；有对应 issue 时附链接，小程序界面变化附截图。新增依赖或配置时同步更新使用说明。

## Agent 执行约定

- 微信开发者工具工作流使用 `.agents/skills/wechatide-skill/SKILL.md`（0.3.14）；先读根入口，再按需读取场景文档。用户授权与本项目执行约定优先。
- 默认直接使用 PowerShell 执行命令，不额外包裹 `pwsh.exe -Command`；仅在明确需要其他解释器时切换。
- 脚本涉及下载、安装依赖或修改系统环境时，先说明并获得确认。
- 删除默认移至回收站，永久删除须明确授权；不得删除、清空、覆盖或批量移动项目目录外的文件。
- 结构、符号及调用关系优先使用 `codegraph_*`；字面文本检索使用 `rg`。无需用文本检索重复验证索引结果。未初始化 CodeGraph 时，先询问是否运行 `codegraph init -i`；编辑后避免立即查询索引。
