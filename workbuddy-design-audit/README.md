# WorkBuddy 设计调研交付

本机 Windows 客户端 **v5.6.2**，调研日期 **2026-09-26**。

2026-09-27 补充：[成果侧栏、分享与本地定位调研](ARTIFACTS-RESEARCH.md)，包含 13 张现场截图、40 项带来源的 tokens、自动展示触发链路，以及适配 Zelos 云端 Agent / Electron 的实施顺序。分享入口会立即触发上传，具体操作影响已在文档中记录。

已落地：[Zelos 成果栏实现、组件划分与验收](ARTIFACTS-IMPLEMENTATION.md)，含自动展示、文件版本、差异、桌面定位、只读分享与部署条件。

2026-09-27 补充：[输入框工作空间与权限复核](COMPOSER-RECHECK.md)，包含安装资源证据、与 Zelos 的差异及 20 项补充 tokens。桌面连接恢复后，已补充主页、工作空间菜单、权限菜单的 3 张现场截图，确认「选择工作空间 → 默认权限」顺序及当前弹层内容。精确 CSS 与动画参数仍标记为静态证据。

- [打开可视化设计手册](index.html)：首页拆解、50张页面/状态截图、token检索和组件样张，双击即可离线浏览。
- [完整设计分析](DESIGN-AUDIT.md)：页面地图、首页测量、设计语言、复用规则、证据口径与覆盖边界。
- [逐页截图索引](PAGE-CATALOG.md)：各页面的观察说明与原图。
- [精选设计 tokens · JSON](tokens/workbuddy.tokens.json)：168项，每项含来源。
- [精选设计 tokens · CSS](tokens/workbuddy.css)：`--wb-audit-*`变量，支持`data-wb-theme="dark"`。
- [原始变量档案](tokens/workbuddy.source-tokens.json)：1,912项light变量 + 961项dark覆盖，保留原名及源行号。

`screenshots/`为原始页面截图；`evidence/`为样式变量、组件规则、像素采样与构建核验；`scripts/`为可重复运行的只读样式提取与交付生成脚本。

这是有证据标记的产品设计研究，不是官方规范或全路由穷举。已覆盖主要一级页面及代表性二级状态；授权后的集成、购买发布流程和所有动态详情未覆盖。完整边界见设计分析。
