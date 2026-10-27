# WorkBuddy 设计 Token

调研对象：Windows WorkBuddy 5.6.2，2026-09-26。`workbuddy.tokens.json` 含 168 个带来源的变量；`evidence.kind` 区分客户端 CSS 声明、截图测量与重建值。截图测量不等于官方设计规范。

2026-09-27 新增 `workbuddy.composer.tokens.json`：20 项输入框底栏、工作空间菜单与权限菜单的安装 CSS 声明。见 [复核报告](../../workbuddy-design-audit/COMPOSER-RECHECK.md)。核心尺寸已用于 `src/composer.css` 和独立菜单组件。已通过真实窗口确认 WorkBuddy 首页布局与两个菜单的可见内容；精确 CSS 数值和动画参数仍以安装资源为来源。Zelos 已在浏览器核验控件高 32px、字号 13px、图文间距 4px，以及 390px 窄屏菜单不溢出。

## 语义映射

| 用途 | 应用变量 | 浅色 | 深色 |
| --- | --- | --- | --- |
| 品牌强调 | `--wb-brand` | `#00c29a` | `#4cf0ce` |
| 主画布 | `--wb-canvas` | `#ffffff` | `#141414` |
| 次级面板 | `--wb-panel` | `#f7f7f7` | `#242424` |
| 侧栏 | `--wb-sidebar` | `#f2f2f2` | `#1f1f1f` |
| 选中底色 | `--wb-selected` | `#e6e6e6` | `#3a3a3a` |
| 分隔线 | `--wb-line` | `#ebebeb` | `#333333` |
| 正文 | `--wb-text` | `#000000` | `#f5f5f5` |
| 次级文字 | `--wb-secondary` | 黑色 70% | 白色 70% |
| 辅助文字 | `--wb-tertiary` | 黑色 50% | 白色 50% |
| 禁用文字 | `--wb-disabled` | 黑色 30% | 白色 30% |
| 主要按钮 | `--wb-primary` | `#1a1a1a` | `#f5f5f5` |

设置页面板等组件有局部覆盖，见 `src/theme.css`。shadcn 基础语义变量映射到以上变量，使弹窗、输入框和菜单随主题切换。

## 尺寸与排版

- 基础文字 14px / 22px；次要标签 12px；页面标题 24px / 34px；首页标题 30px / 42px、600。
- 字体：PingFang SC → 系统无衬线 → Helvetica Neue → Microsoft YaHei → sans-serif。
- 主要间距：4、8、12、16、24、32px，按截图局部校准。
- 首页参考视口 1200 × 800px；设置 902 × 680px；全局搜索 787 × 634px。
- 标题栏 30px，侧栏 264px，首页输入框 800 × 184px，外圆角 24px。
- 控件常用圆角 6–8px，卡片 12–16px，主输入区 / 大弹窗 24px，标签为胶囊形。
- 弹层使用细边框与柔和阴影；主要操作为黑色按钮，品牌绿用于开关、状态和选中强调。

## 使用

本项目已导入运行时语义样式，无需重复导入调研导出 CSS。其他项目可导入此目录 `workbuddy.css`，再根据 `--wb-audit-*` 变量建立组件映射。JSON 内每个 Token 的来源可用于回溯和更新。

视觉语言以低饱和灰阶、充足留白、细描边与紧凑侧栏为主，输入区和主要工作内容形成视觉中心。插画与彩色缩略图承担内容识别，品牌色不大面积填充背景。
