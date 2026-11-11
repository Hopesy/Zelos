# CAD 交接格式入口

当前使用 MCDESIGN CadDrawingRecognitionResult 2.0 单 JSON。完整规则见 [MCDESIGN 交换与复建](mcdesign-exchange.md)。

导出入口为 scripts/mcdesign_exchange.py；配套 handoff-to-autocad/scripts/rebuild_cad.py 直接读取新 JSON。新任务不使用旧 Codex 私有交接目录、scene、ZIP 或旧任务兼容路径。
