# 技术债

记录当前目标外已证实的实现或维护缺陷。现有开发、复测与待排期需求集中在 [活动计划](README.md)。本轮发现的契约文档缺失已通过仓库导出脚本补齐并验证。

| 日期 | 区域 | 已证实问题与依据 | 后续动作 |
|---|---|---|---|
| 2026-11-24 | CLI 同目录多会话的项目归属 | 同一原生 CLI home、同一 cwd 连续创建不同会话，后续 low 请求在队列反复报 `STORAGE_SCOPE_CONFLICT`，零模型请求后超时。`storage-account-index.mjs`以项目 ID 绑定 owner，CLI 每会话生成独立 owner、项目 ID 按 cwd 稳定生成；分离 home 后同一档位请求正常。证据 `.Zelos-temp/thinking-level-20261124/cli-final.log`；本轮档位校验已前移到工作空间准备前，非法配置后重试单独验证 | 结合 CLI 已有共享存储主体统一项目计量归属，保持各会话权限与回执独立；以连续及并发新会话验证 |
| 2026-11-23 | 通用会话维护的存储计量竞争 | `harness-virtual-maintenance.test.mjs`在大回归和首次短路径复验中，分支摘要两次返回`STORAGE_MEASUREMENT_CHANGED`（执行扫描期间账目已变化）；最终当前代码独立复验、旧镜像Linux/Windows对照均通过。新观察节点4项及真实调用通过；日志在`.Zelos-temp/observation-node-20261123/pi-tests.log`、`pi-failures-short-path.log`、`virtual-maintenance-final.log`和两份基线日志 | 定点重现摘要凭据读取、会话计量与账本revision并发，确认暂态扫描冲突的处理归属；保留现有一致性校验 |
| 2026-11-22 | Windows 整目录复制验收 | `storage-home-migration.test.mjs` 的复制保留/中断接续场景分别触及25秒、20秒测试上限。移除本轮挂载改动的隔离基线仍在25秒上限超时，现有其他10项迁移/发现检查通过；证据在`.Zelos-temp/xdterminal-full-20261122/mount-migration-tests.log`、`migration-baseline-2.log` | 单独测量 Windows ACL/ADS 复制阶段耗时并核对测试预算；保留当前失败证据 |
| 2026-11-19 | 桌面设置弹窗窄屏 | 源码Electron将普通设置弹窗缩至520px时，内容与左侧导航被裁切；document整体scrollWidth检查仍通过。截图见`.Zelos-temp/sbx-contract-20261119/ui-final/device-storage-narrow.png`。独立设置页沿原容量验收入口另行验证 | 在界面任务中核对弹窗内部宽度及可见区域，并以控件矩形与真实截图补足窄屏断言 |
