# 契约示例

## 目录

- [1. 合法 tile 响应](#1-合法-tile-响应)
- [2. 模糊端子号](#2-模糊端子号)
- [3. 页面混排与单 strip 方向](#3-页面混排与单-strip-方向)
- [4. 原页坐标回映](#4-原页坐标回映)
- [5. 合法可选空值](#5-合法可选空值)
- [6. 必须拒绝的字段](#6-必须拒绝的字段)
- [7. v1.1 可选语义字段](#7-v11-可选语义字段)
- [8. ZD v1.1 拓扑示例](#8-zd-v11-拓扑示例)

## 1. 合法 tile 响应

以下示例中的 bbox 均为当前 tile 内归一化坐标：

```json
{
  "schema_version": "1.0.0",
  "page": 1,
  "region_id": "p001-r001",
  "tile_id": "p001-r001-tile-001",
  "evidence": [
    {
      "evidence_id": "ev-name",
      "page": 1,
      "region_id": "p001-r001",
      "tile_id": "p001-r001-tile-001",
      "kind": "text_box",
      "coordinate_space": "tile_normalized",
      "bbox_norm": [0.03, 0.02, 0.14, 0.07],
      "raw_text": "1ZD",
      "confidence": 0.97,
      "source": "multimodal"
    },
    {
      "evidence_id": "ev-terminal-001",
      "page": 1,
      "region_id": "p001-r001",
      "tile_id": "p001-r001-tile-001",
      "kind": "text_box",
      "coordinate_space": "tile_normalized",
      "bbox_norm": [0.45, 0.18, 0.53, 0.23],
      "raw_text": "4n101",
      "confidence": 0.94,
      "source": "multimodal"
    },
    {
      "evidence_id": "ev-left-001",
      "page": 1,
      "region_id": "p001-r001",
      "tile_id": "p001-r001-tile-001",
      "kind": "text_box",
      "coordinate_space": "tile_normalized",
      "bbox_norm": [0.12, 0.17, 0.39, 0.24],
      "raw_text": "1-13K3:3",
      "confidence": 0.91,
      "source": "multimodal"
    }
  ],
  "strip_name": {
    "value": "1ZD",
    "confidence": 0.97,
    "evidence_ids": ["ev-name"],
    "candidates": [],
    "needs_review": false,
    "review_reasons": []
  },
  "rows": [
    {
      "row_id": "tile-row-001",
      "sequence_index": 1,
      "row_bbox_norm": [0.12, 0.17, 0.60, 0.24],
      "is_partial": false,
      "terminal_no": {
        "value": "4n101",
        "confidence": 0.94,
        "evidence_ids": ["ev-terminal-001"],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "left_line": {
        "value": "1-13K3:3",
        "confidence": 0.91,
        "evidence_ids": ["ev-left-001"],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "right_line": {
        "value": null,
        "confidence": null,
        "evidence_ids": [],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "jumper": {
        "value": null,
        "confidence": null,
        "evidence_ids": [],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "needs_review": false,
      "review_reasons": []
    }
  ]
}
```

`4n101` 不符合旧连接编号正则也不能被删除。

## 2. 模糊端子号

同一证据框可能支持多个字符解释。不要选择看起来更连续的编号：

```json
{
  "value": null,
  "confidence": null,
  "evidence_ids": ["ev-terminal-002"],
  "candidates": [
    {
      "value": "4n101",
      "confidence": 0.56,
      "evidence_ids": ["ev-terminal-002"]
    },
    {
      "value": "4m101",
      "confidence": 0.44,
      "evidence_ids": ["ev-terminal-002"]
    }
  ],
  "needs_review": true,
  "review_reasons": [
    "multiple_candidates",
    "low_confidence"
  ]
}
```

如果它是 `terminal_no`，所在 row 也必须 `needs_review=true`，并包含 `missing_required_field`；最终 review queue 指向该字段。

## 3. 页面混排与单 strip 方向

合法：

```json
{
  "page": 1,
  "layout_orientation": "mixed",
  "terminal_regions": [
    {
      "region_id": "p001-r001",
      "orientation": "horizontal"
    },
    {
      "region_id": "p001-r002",
      "orientation": "vertical"
    }
  ]
}
```

非法：

```json
{
  "region_id": "p001-r001",
  "orientation": "mixed"
}
```

如果一个区域看起来同时包含两个方向，应拆成两个 region；无法拆分时使用 `unknown`。

## 4. 原页坐标回映

tile 在原页上的 `page_bbox_norm` 为 `[0.20,0.10,0.60,0.50]`，tile 内证据为 `[0.25,0.25,0.50,0.50]`，回映结果：

```json
[0.30, 0.20, 0.40, 0.30]
```

计算过程：

```text
x0 = 0.20 + 0.25 * (0.60 - 0.20) = 0.30
y0 = 0.10 + 0.25 * (0.50 - 0.10) = 0.20
x1 = 0.20 + 0.50 * (0.60 - 0.20) = 0.40
y1 = 0.10 + 0.50 * (0.50 - 0.10) = 0.30
```

## 5. 合法可选空值

图中明确没有右侧连接线时：

```json
{
  "value": null,
  "confidence": null,
  "evidence_ids": [],
  "candidates": [],
  "needs_review": false,
  "review_reasons": []
}
```

这不会单独触发复核。相同结构用于缺失的 `terminal_no` 时不合法，必须改为复核状态并添加 `missing_required_field`。

## 6. 必须拒绝的字段

非空值没有证据：

```json
{
  "value": "2",
  "confidence": 0.99,
  "evidence_ids": [],
  "candidates": [],
  "needs_review": false,
  "review_reasons": []
}
```

即使 `2` 位于可见的 1 和 3 之间，也不能用顺序补齐。该对象必须在 Schema/业务校验阶段被拒绝。

## 7. v1.1 可选语义字段

下面两个对象分别放入 tile 响应顶层和 row。它们都使用普通 `fieldValue`；没有直接证据时应省略键，而不是输出空对象：

```json
{
  "purpose": {
    "value": "直流电源",
    "confidence": 0.99,
    "evidence_ids": ["ev-purpose"],
    "candidates": [],
    "needs_review": false,
    "review_reasons": []
  },
  "function_text": {
    "value": "保护电源+",
    "confidence": 0.98,
    "evidence_ids": ["ev-function-1"],
    "candidates": [],
    "needs_review": false,
    "review_reasons": []
  }
}
```

`tileModelResponse.schema_version` 仍为 `1.0.0`，所以旧响应不需要增加这两个字段。当前 `merge_and_validate.py` 会在语义字段实际存在时生成 v1.1 最终结果，也可在提供 connection manifest 与已校验拓扑响应时接收下述 v1.1 拓扑数据；`export_results.py` 会同步导出并回读相应工作表。

## 8. ZD v1.1 拓扑示例

该图的端子排名称为 `ZD`、用途为 `直流电源`。最新 endpoint 视图复核后的可见原文如下；“馈电/馈线”“I/II”和柜号均按像素保留，不能按编号规律改写：

| 可见连续走线标签 | 可见远端原文 | 直接分支与端子 |
| --- | --- | --- |
| `3E-703` | `至I段直流馈电柜2` | `+KM3` → 1；`-KM3` → 8 |
| `3E-705` | `至I段直流馈电柜2` | `+KM5` → 2；`-KM5` → 9 |
| `3E-701` | `至I段直流馈电柜2` | `+KM1` → 4；`-KM1` → 11 |
| `3E-702` | `至II段直流馈线柜2` | `+KM2` → 5；`-KM2` → 12 |

可见短接只有 2–3 和 9–10。功能文字分别包括：1 `保护电源+`、2 `测控电源+`、4 `操作电源1+`、5 `操作电源2+`、8 `保护电源-`、9 `测控电源-`、11 `操作电源1-`、12 `操作电源2-`；不得把相邻行功能复制给 3 或 10。

下面是 `3E-703` 的完整、可单独通过 `topologyModelResponse` Schema 的代表性响应。坐标仅用于说明契约，不是该原图的人工标注真值：

```json
{
  "schema_version": "1.1.0",
  "response_id": "zd-topology-703",
  "page": 1,
  "view_ids": ["zd-route-703", "zd-endpoint-703"],
  "coordinate_space": "page_normalized",
  "evidence": [
    {
      "evidence_id": "ev-route-703",
      "page": 1,
      "kind": "cable_route",
      "coordinate_space": "page_normalized",
      "bbox_norm": [0.30, 0.12, 0.42, 0.90],
      "polyline_norm": [[0.36, 0.12], [0.36, 0.90]],
      "raw_text": "3E-703",
      "confidence": 0.99,
      "source": "multimodal"
    },
    {
      "evidence_id": "ev-destination-703",
      "page": 1,
      "kind": "text_box",
      "coordinate_space": "page_normalized",
      "bbox_norm": [0.31, 0.90, 0.47, 0.94],
      "raw_text": "至I段直流馈电柜2",
      "confidence": 0.99,
      "source": "multimodal"
    },
    {
      "evidence_id": "ev-km3-plus",
      "page": 1,
      "kind": "conductor_path",
      "coordinate_space": "page_normalized",
      "bbox_norm": [0.36, 0.18, 0.55, 0.21],
      "polyline_norm": [[0.36, 0.195], [0.55, 0.195]],
      "raw_text": "+KM3",
      "confidence": 0.99,
      "source": "multimodal"
    },
    {
      "evidence_id": "ev-km3-minus",
      "page": 1,
      "kind": "conductor_path",
      "coordinate_space": "page_normalized",
      "bbox_norm": [0.36, 0.54, 0.55, 0.57],
      "polyline_norm": [[0.36, 0.555], [0.55, 0.555]],
      "raw_text": "-KM3",
      "confidence": 0.99,
      "source": "multimodal"
    }
  ],
  "cables": [
    {
      "cable_id": "zd-run-3e-703",
      "page": 1,
      "label": {
        "value": "3E-703",
        "confidence": 0.99,
        "evidence_ids": ["ev-route-703"],
        "candidates": [],
        "needs_review": true,
        "review_reasons": ["manual_review_required"]
      },
      "remote_destination": {
        "value": "至I段直流馈电柜2",
        "confidence": 0.99,
        "evidence_ids": ["ev-destination-703"],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "route_polylines_norm": [[[0.36, 0.12], [0.36, 0.90]]],
      "conductor_ids": ["zd-703-plus", "zd-703-minus"],
      "evidence_ids": ["ev-route-703", "ev-destination-703"],
      "confidence": 0.99,
      "needs_review": true,
      "review_reasons": ["manual_review_required"]
    }
  ],
  "conductors": [
    {
      "conductor_id": "zd-703-plus",
      "cable_id": "zd-run-3e-703",
      "label": {
        "value": "+KM3",
        "confidence": 0.99,
        "evidence_ids": ["ev-km3-plus"],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "evidence_ids": ["ev-km3-plus"],
      "confidence": 0.99,
      "needs_review": false,
      "review_reasons": []
    },
    {
      "conductor_id": "zd-703-minus",
      "cable_id": "zd-run-3e-703",
      "label": {
        "value": "-KM3",
        "confidence": 0.99,
        "evidence_ids": ["ev-km3-minus"],
        "candidates": [],
        "needs_review": false,
        "review_reasons": []
      },
      "evidence_ids": ["ev-km3-minus"],
      "confidence": 0.99,
      "needs_review": false,
      "review_reasons": []
    }
  ],
  "nodes": [
    {
      "node_id": "zd-terminal-1-left",
      "node_type": "terminal_port",
      "page": 1,
      "point_norm": [0.55, 0.195],
      "terminal_ref": {"strip_id": "strip-zd", "row_id": "zd-row-1", "side": "left"},
      "cable_id": "zd-run-3e-703",
      "conductor_id": "zd-703-plus",
      "confidence": 0.99,
      "evidence_ids": ["ev-km3-plus"],
      "needs_review": false,
      "review_reasons": []
    },
    {
      "node_id": "zd-tap-703-plus",
      "node_type": "cable_tap",
      "page": 1,
      "point_norm": [0.36, 0.195],
      "cable_id": "zd-run-3e-703",
      "conductor_id": "zd-703-plus",
      "confidence": 0.99,
      "evidence_ids": ["ev-km3-plus"],
      "needs_review": false,
      "review_reasons": []
    },
    {
      "node_id": "zd-terminal-8-left",
      "node_type": "terminal_port",
      "page": 1,
      "point_norm": [0.55, 0.555],
      "terminal_ref": {"strip_id": "strip-zd", "row_id": "zd-row-8", "side": "left"},
      "cable_id": "zd-run-3e-703",
      "conductor_id": "zd-703-minus",
      "confidence": 0.99,
      "evidence_ids": ["ev-km3-minus"],
      "needs_review": false,
      "review_reasons": []
    },
    {
      "node_id": "zd-tap-703-minus",
      "node_type": "cable_tap",
      "page": 1,
      "point_norm": [0.36, 0.555],
      "cable_id": "zd-run-3e-703",
      "conductor_id": "zd-703-minus",
      "confidence": 0.99,
      "evidence_ids": ["ev-km3-minus"],
      "needs_review": false,
      "review_reasons": []
    },
    {
      "node_id": "zd-remote-703",
      "node_type": "remote_endpoint",
      "page": 1,
      "point_norm": [0.36, 0.90],
      "cable_id": "zd-run-3e-703",
      "confidence": 0.99,
      "evidence_ids": ["ev-destination-703"],
      "needs_review": false,
      "review_reasons": []
    }
  ],
  "edges": [
    {
      "edge_id": "zd-edge-703-plus",
      "edge_type": "core_branch",
      "from_node_id": "zd-tap-703-plus",
      "to_node_id": "zd-terminal-1-left",
      "page": 1,
      "polyline_norm": [[0.36, 0.195], [0.55, 0.195]],
      "cable_id": "zd-run-3e-703",
      "conductor_id": "zd-703-plus",
      "evidence_ids": ["ev-km3-plus"],
      "confidence": 0.99,
      "needs_review": false,
      "review_reasons": []
    },
    {
      "edge_id": "zd-edge-703-minus",
      "edge_type": "core_branch",
      "from_node_id": "zd-tap-703-minus",
      "to_node_id": "zd-terminal-8-left",
      "page": 1,
      "polyline_norm": [[0.36, 0.555], [0.55, 0.555]],
      "cable_id": "zd-run-3e-703",
      "conductor_id": "zd-703-minus",
      "evidence_ids": ["ev-km3-minus"],
      "confidence": 0.99,
      "needs_review": false,
      "review_reasons": []
    }
  ]
}
```

`3E-70x` 在图上是清晰的连续走线标签，但局部没有明确字段标题证明它就是“电缆号”，因此示例保留文本并用 `manual_review_required` 表示分类待确认。粗竖向束路由没有变成 edge；只有 `±KM3` 分支成为 `core_branch`。其他横线与该竖线普通交叉且没有接点/引出折角时不连接，可按需要用不参与任何 edge 的 `no_junction_crossing` 留证。
