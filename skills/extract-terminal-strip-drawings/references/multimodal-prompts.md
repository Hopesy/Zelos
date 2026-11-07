# 多模态提示词入口

提示词的唯一维护位置为 `prompts/`。应用的 `skill_prompts.py` 直接读取这些文件，Codex CLI 与模型 API 共用；独立运行 Skill 时也读取同一文件。此处不再保留第二份提示词。

| 阶段 | 资源 | 输出 |
| --- | --- | --- |
| 整页版式、页面类型、屏柜归属 | [layout.md](prompts/layout.md) | layout 1.0 |
| 自主申请局部查看与原生文字 | [inspection.md](prompts/inspection.md) | 附带 inspection_requests 的临时版式 |
| 端子行读取 | [tile.md](prompts/tile.md) | tileModelResponse 1.0 |
| 连接关系 | [topology.md](prompts/topology.md) | topologyModelResponse 1.1 |
| 图签与柜名补充核对 | [cabinet.md](prompts/cabinet.md) | cabinet_groups |

模板的 `$变量` 由调用方作为 JSON 数据一次性替换；不能把图纸文字再次作为模板执行。运行请求会附带对应 JSON Schema，不依赖模型自行读取本地文件。

图纸理解的临时响应可以要求查看；只有请求结束并通过校验后，程序才写入不含控制字段的 `layout.json`。切片、端子字段与连接拓扑的公开契约保持原样。冲突或无法辨认的字段保留候选和 needs_review，不使用期望答案补全。
