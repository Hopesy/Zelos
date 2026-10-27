# MCDESIGN 2.0 连接核验

连接数据直接使用 MCDESIGN 的 objects、terminals、wires、junctions、connectionDecisions 和 internalConnections。旧 joints/scene 交接链路已移除，不再生成第二套连接模型。

`mcdesign_topology.analyze(data, doc, entity_map)` 从实际 DXF 图元重算导线路径覆盖、站点和连接网络。按确认的 GraphPin/Terminal 映射归一化同一个物理端子；不同身份的同坐标端子不自动合并。交叉、分支、跳线和内部导通以明确声明及源图证据为准，未知时保持未决。

导出后先从单 JSON 新建 DXF，通过 `mcdesign_exchange.py replay` 检查；随后 `mcdesign_recad.cad_replay` 请求独立 Recad 服务读取最终 DXF，使用该读回图元再次计算几何和连接。分别保存 `topology.json`、`cad-topology.json`、`cad-geometry.json`。GROUP 只表示编辑分组，不表示电气连接。

源图连接符复核见 [连接符识别与覆盖核验](connection-symbols.md)。导线检查不能替代 CO、TLRU、TLRO、TOUL、TOUR 等库符号的逐处识别。总流程和命令见 [单 JSON 交换](mcdesign-exchange.md)。
