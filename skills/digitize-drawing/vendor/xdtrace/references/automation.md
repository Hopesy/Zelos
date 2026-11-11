# 全程自动执行

用户提供图片后连续完成识别、建模、核验、修正和交付，用户不承担人工标注、填写节点、写脚本或操作 CAD。

当前流程、输出格式和失败状态以 [SKILL.md](../SKILL.md)、[MCDESIGN 单 JSON 交换](mcdesign-exchange.md) 和 assets/execution_policy.json 为准。不生成旧 Codex 交接目录，不做旧任务兼容。

有适用库定义时使用 BLOCK/INSERT；无适用定义时保留原生图元和命名 GROUP。未匹配对象可以有观察端子。先复核图像、库和上下文，无法解决时保留证据和影响，完成独立部分并记录 incomplete；环境缺失记录 blocked_environment。不得把格式检查、图形相似度或部分连接通过提升为整图成功。
