**Codex 对话执行过程渲染：源码分析与 Zelos 改进方案**

分析日期：2026-10-13。本文主体来自静态源码追踪；随后已在“UI测试”项目完成指定 SVG 动画任务的真实桌面观察，详见 [UI 实测记录](codex-conversation-ui-test-20261013.md)。运行时分段、当前行波光、最终答案开始后的整轮折叠及逐层展开已获得实测支持；没有验证全部功能开关组合。分析与实测均未修改 Zelos 产品代码，也未执行 Zelos 回归测试。

实测补充：本次任务完成后显示“用时 10分钟 54秒”。整轮入口展开后恢复正文与各组摘要，多调用组还需展开到单条调用，单次普通调用可直接显示结果。收起父组或整轮再展开，会重置内部展开状态；本文关于稳定 key 的分析不能理解成跨父级卸载保留全部详情偏好的保证。最终答案、预览和文件变更卡片独立于整轮历史入口。

**核心结论：Codex 将消息内容、执行活动的展示状态、用户的展开选择分开管理。Zelos 已有足够的事件和工具详情，当前主要缺口是这一层展示投影。**

**1. 证据范围与版本**

- 开源目录：`C:/Users/zhouh/Desktop/Codez/codex-main`，用于核对消息协议、命令语义和 TUI 状态。该目录没有可用的 Git 元数据，不能据此确定上游提交版本。
- 桌面端：已安装的 `OpenAI.Codex_26.1007.2314.0_x64__2p2nqsd0c76g0/app/resources/app.asar`，用于核对真正的 Web UI 行为。父目录说明文件中记录的旧版安装路径已经失效。
- 桌面端目标模块没有找到随包提供的 source map。分析保留压缩符号，通过导入、导出映射追踪调用关系；本文的中文功能名是解释，不是声称恢复了原始组件名。
- 格式化研究副本位于 [源码索引](../.qa/codex-conversation-source-20261013/manifest.json)。格式化文件保留了归档成员名，部分大模块仅摘录相关声明。这些副本是静态研究材料，不作为可执行模块使用。
- 开源目录与已安装桌面端不是已确认的同一构建。桌面端行为以归档代码为依据；开源协议用来解释数据层，不将 TUI 实现直接当成桌面端实现。

**2. 渲染链：先投影，再分段，再决定如何显示**

相关逻辑分布在多个打包模块中，不能只看名字包含 conversation 的文件。

```mermaid
flowchart TD
    A[消息与工具生命周期事件] --> B[标准化 ThreadItem / 展示 item]
    B --> C[分离正文、活动、授权、提问和成果]
    C --> D[正文边界切分执行活动段]
    D --> E[分类 groupable / standalone / hidden]
    E --> F[构造稳定身份的执行组]
    F --> G[选择 thinking / active / summary]
    F --> H[聚合动作语义与数量]
    G --> I[限速更新当前标题并应用波光]
    H --> I
    F --> J[独立管理展开、懒加载和详情]
    C --> K[整轮历史折叠策略]
    I --> L[布局、滚动跟随与视口补偿]
    J --> L
    K --> L
```

有两条需要区分的路径：`generated-image-output-visibility` 中的 N/F 函数构造 transcript blocks；`split-items-into-render-groups` 与 `inline-followup-markdown` 则参与另一条整轮渲染路径。两者会根据会话类型、显示模式和功能开关被调用。这里提取的是可复用规则，没有将某一个分支当作所有模式的默认行为。

**3. 三个“结束”具有不同含义**

| 层次 | 源码中的含义 | 对界面的影响 |
| --- | --- | --- |
| 消息 / item 结束 | 某条文本或某次工具完成 | 更新当前项，后面仍可有工具、正文 |
| 执行活动段结束 | 该段后面出现正文等分界 | 该段可以显示历史摘要 |
| 整轮结束 | turn 进入终态 | 停止活动指示，处理最终输出和历史折叠 |

开源协议的 `ItemStartedNotification`、`ItemCompletedNotification` 都携带 thread、turn、item 的身份，并分别提供生命周期时间；文本、思考摘要、命令输出采用各自的增量事件。

`MessagePhase` 在当前本地开源目录中包含 `Commentary`、`PartialAnswer`、`FinalAnswer`，同时明确说明 phase 可以缺失，旧模型仍需要兼容逻辑。不能把任意 `message_end` 当作“最终回答结束”。

Zelos 的 `server/src/agent-transcript.ts:29` 中，`final` 就是 `event.type === "message_end"`；历史投影 `server/src/conversation-presentation.ts:83` 也为历史消息设置 `final: true`。它表示该条消息完整，不能作为整轮最终答案标记。当前 `ExecutionState.phase` 则是执行阶段，也不能与消息 phase 混用。

**4. 新正文怎样让前一组变成摘要**

桌面端 [generated-image-output-visibility.js](../.qa/codex-conversation-source-20261013/generated-image-output-visibility.js) 的 N 函数维护待提交的 activity 数组：

```ts
// 对已读取代码的等价说明，变量名为本文整理。
for (const item of items) {
  if (item.type === 'assistant-message') {
    flushActivity({ collapseWhenPossible: collapseBeforeAssistant });
    appendAssistant(item);
  } else if (item.type === 'user-message' || item.type === 'generated-image') {
    flushActivity({ collapseWhenPossible: false });
    appendSeparateContent(item);
  } else {
    pendingActivity.push(item);
  }
}
flushActivity({ collapseWhenPossible: false });
```

因此，正文是活动段的分界。末尾尚无后续正文的活动段保留活动资格。`collapseWhenPossible` 的值受调用参数影响；并非所有会话投影都强制在正文之前收起。

在 `local-conversation-turn.js:1300`，该标记会传给 `isActivitySliceClosed`。再到 `inline-followup-markdown.js:1069` 的 Xe 函数：

```ts
if (!(isLatestVisibleUnit && isTurnInProgress && !isActivitySliceClosed)) {
  return { kind: 'summary' };
}
if (isExploring) {
  const exploration = selectRecentExploration(unit);
  if (exploration) return { kind: 'active', item: exploration };
}
const unfinished = findLastUnfinishedItem(unit);
if (unfinished) {
  return unfinishedIsAutomaticReview
    ? { kind: 'thinking' }
    : { kind: 'active', item: unfinished };
}
return { kind: 'thinking' };
```

这里决定的是组标题展示状态，不会把真实工具状态改写成“成功”。探索分支还会保留最近读取、搜索、列目录操作的连续展示；没有运行中的探索项时，它也可能沿用最近的探索条目。

这解释了为什么“工具刚执行完，模型还在组织下一段文字”不会导致整个过程区消失。当前执行位置仍然存在，只是标题选择改变。

**5. 标题切换有节奏控制，波光是另一套机制**

在 [sites-end-resource.js](../.qa/codex-conversation-source-20261013/sites-end-resource.js) 中：

- WO 函数生成 `active:<item identity>`、`thinking`、`summary` 三类标题 key。
- NO 为活动标题设置 `deferred`，为历史摘要设置 `immediate`。
- w_ 记录当前标题开始显示的时间，`O_ = 1000`。
- 当 key 改变时，活动标题在前一个标题显示满约 1 秒后切换；短时间内的新状态会替换待显示目标。相同 key 的内容更新不需要等待。
- 进入 `summary` 时立即更新，并清理等待的标题切换。

所以这不是对所有文字增量统一做 1 秒防抖。它限制的是不同活动身份之间的切换频率，兼顾可读性和状态及时性。

波光代码位于 [app-initial.excerpts.js](../.qa/codex-conversation-source-20261013/app-initial.excerpts.js) 的 Q4s/$4s，以及 [cadenced-shimmer.css](../.qa/codex-conversation-source-20261013/cadenced-shimmer.css)：

| 参数 | 已安装桌面端的值 |
| --- | --- |
| 首次延迟 | 600 ms |
| 每次扫过 | 1000 ms |
| 两次启动的间隔 | 4000 ms |
| 时间函数 | `steps(48, end)` |
| 遮罩方向 | `translate(-50%)` → `translate(125%)` |
| 覆盖文字反向位移 | `translate(50%)` → `translate(-125%)` |
| 动画层 | 绝对定位，`pointer-events: none`，`aria-hidden: true` |
| 减少动态效果 | JS 和 CSS 均有判断 |

覆盖文字反向移动，使文字视觉位置不变，只让亮度窗口从左到右经过。计时 effect 的依赖为空，普通子文本更新不会每次重启 600 ms 计时；组件卸载时清理 timeout、interval 和动画 class。

Q4s 还受上下文开关控制。展开组详情时，NO 将该上下文设为 false：主标题可以表达当前活动，嵌套的多条记录不需要同时扫光。

**6. 思考标题从可展示摘要中提取**

桌面端的 pfo selector 从最新 turn 的 reasoning items 向前查找可用标题；Spi 使用 reasoning 的 `summary` 字段，交给 _pi 处理。

_pi 从后往前寻找有效的非空行，过滤注释 / 注释片段，再通过 Markdown 解析提取纯文本；单一粗体段落会进一步剥离包装。这是实际摘要的标题投影，没有额外调用模型生成“看起来很忙”的状态。

TUI 的 `chatwidget/streaming.rs` 也保留最近可用摘要，并对工具等待、上下文压缩、审批检查等状态设置优先级。TUI 的字符串解析与桌面端 Markdown 解析并不完全相同。

对 Zelos：应保留明确的“可展示标题 / 摘要”语义。当前 `thinking` 块没有独立 summary/title 字段，不应把所有模型的 thinking 内容直接假定为适合放到状态行的摘要。可先使用工具动作标题和“正在思考”，再按 provider 能力接入可展示摘要。

**7. 工具组按照动作语义聚合**

`agent-activity-item.js:1249` 的 dr 函数把项目分为 `groupable`、`standalone` 或不在此处渲染。普通 exec、patch、工具调用通常可分组；图片、正文、多种系统提示以及某些需要独立呈现的交互会打断组。等待授权、用户提问等还有专用出口，不能仅按“是不是工具调用”决定折叠。

注意：并非所有失败工具都自动独立显示。例如 exec/patch 的特殊独立展示谓词只匹配被拒绝且存在自动审核拒绝记录的情况。不能将这条规则扩大解释为“所有失败全部展开”。

`inline-followup-markdown.js` 的 Pe 会把连续 read/search/list_files 操作形成 exploration，期间 reasoning 不会把它们切碎。底层 Rust 的 `CommandExecutionPresentation` 也将 `command_actions` 作为面向客户端的字段提供，工具语义不完全依赖前端猜测命令字符串。

完成摘要由 `We → Oe → ke` 生成，动作数量由路径集合、动作计数和来源信息聚合。文件变更、文件探索、命令、网页搜索、工具来源等有明确类别。摘要顺序按类别生成，组内详情仍保留执行顺序；摘要图标与首个摘要类别匹配，不是随便取最后一个工具图标。

为避免重复计数，生成可视化或网页搜索等已被语义化的命令会从普通命令数量中扣除。文件路径在对应类别中使用 Set 去重。Zelos 可以借鉴这个思路，优先用原生 read/edit/write 工具和真实 file_change 信息映射，无需首版复制整套 shell 解析器。

在 Je 函数中，相邻同类 MCP 调用还能进一步合并，但要求成功、完成、来源和展示标签一致等条件；未完成、失败、有审核信息以及特殊交互不会不加区分地合并。

**8. 展开层数按内容复杂度变化**

`inline-followup-markdown.js:1058` 的 Ye 会把只有一个已结束 item 的摘要组转成 standalone，并保持原有 key。单次 patch 涉及多个文件，或包含可视化活动时，仍保留组结构。

因此，“全部固定两层”也不准确。更合适的规则是：

- 单条普通操作：直接操作行 → 详情。
- 多条操作：执行组摘要 → 操作列表 → 单条详情。
- 多文件编辑：保留文件层级。
- 有实际交互或成果卡片：独立展示，避免被普通活动折叠吞掉。

b_ 的展开状态为 `collapsed / opening / expanded / closing`，不是绑定 `isRunning` 的一个布尔表达式。关闭动画结束后才移除内容；连续点击可以从 closing 返回 expanded。普通展开过渡使用共享的 300 ms 参数，整轮折叠又有自己的较短退出过渡。

NO 把详情作为函数传给 b_，折叠时不调用它；组内列表有 `max-h-56` 和内部滚动。整轮历史区域还支持悬停或键盘聚焦时预载详情。这里应按各层分别理解，不能简单归纳成“所有折叠内容都 v-show”。

对 Zelos：当前 ToolGroup 用 v-show，隐藏行仍挂载；ToolExecutionRow 自己已经为重详情提供 mounted 门槛。新设计应继续延迟构建重输出，同时把用户展开选择放在可跨重分组保留的位置。

**9. 稳定身份与历史恢复**

Transcript key 优先使用 searchItemId、sourceItemId、id、callId 等；generated-image-output-visibility 的 I 还会根据已有 block 的 key 选择可复用身份。执行组 key 通常基于首个 item 的身份，单项组降级为 standalone 时保持 key。

local-conversation-thread-turn-entries 的 J/he 会利用 previousEntries 复用未变化的 entries，并保留估计高度、turnKey 和 transcript block。它不只是每收到 token 就从零生成一棵完全不同的 UI。

对 Zelos：`messageId + block.index`、`runId + toolCallId` 已经可用；应以这些身份构造组，不用显示文案、时间或可变的数组序号作为首选 key。尤其需要避免简洁/详细切换导致分组合并后，组件本地 expanded、tab、用户滚动位置全部丢失。

**10. 整轮历史折叠是第二套策略**

桌面端并非完全没有整轮折叠。`sites-end-resource.js:22204` 的 mk 主要判断：允许提前折叠，或最终答案已开始且本轮未取消；并且有可折叠活动。实际是否折叠进一步受用户保存的选择、forceExpanded、preventAutoCollapse 控制。

其上层还会分离 persistentUnits，使特定异步正文、交互、成果或用户追加消息继续显示。不同模式和开关可能保留全部活动，也可能聚焦最新 commentary。`split-items-into-render-groups` 中的 `latest` 分支甚至会过滤更早的 commentary，同时用 groupStartItems 保留必要的分组边界。

因此建议修正为：运行时，按用户要求保留正文与步骤的交替关系；完成后是否提供整轮历史折叠，是独立产品决定。不能把 Codex 某一种模式直接等同于我们的“简洁模式”。

**11. 滚动稳定性参与了完整体验**

`thread-scroll-layout.js` 根据内容高度、视口变化、用户是否离开底部等条件做跟随和补偿，并显式设置 `overflow-anchor:none`。`thread-response-space-controller.js` 管理回复下方的占位空间：新内容增长时消耗空间，用户交互停止自动定位，视口变化时重新约束高度。

这些逻辑不能简单归因于工具折叠组件，但它们共同避免回复一增长就把阅读位置推走。

Zelos 的 `conversation-scroll.ts` 已经识别上滚和点击展开以暂停跟随，也通过 ResizeObserver 合并更新。它的跟随动作仍是直接设置 scrollTop = scrollHeight。若增加执行段收束、详情展开和正文分段，应补充组标题或正文的阅读锚点，在布局变化前后维持其视口位置；不要只加高度动画。

**12. Zelos 当前差距：从现有代码可直接推导**

`splitReply` 只把末尾符合条件的助手文本分给 answer，其他都归 process。可以静态推导：

| 输入 parts | 当前投影 |
| --- | --- |
| 正文 A、工具 1、正文 B | A 和工具 1 被收进 process，B 在外面 |
| 正文 A、工具 1、正文 B、仅思考的新消息 | 末尾没有可见正文，所有内容进入 process |
| 同一消息先有文本、后增加 toolCall | 该消息从 answer 候选转入 process |

这是结构层问题，不是减少一个折叠动画就能解决。以上是函数行为推导，未声称已经做过界面复现。

ToolGroup 当前按 tool.name + tool.label 汇总，缺少动作语态、唯一文件数量和语义去重；其 completed 集合包含 !running 的项目，若直接新增“已完成”文案会误报中断。ResponseProgress 已有波光，但放在整轮状态上；MessageBlocks 的思考波光在简洁模式又会被隐藏；工具行仍主要使用旋转图标。

**13. 建议的最小数据模型与实施顺序**

以下是 Zelos 的建议设计，并非 Codex 原始类型定义：

```ts
type DisplaySegment =
  | { kind: 'prose'; id: string; messageId: string; blockIndex: number }
  | { kind: 'activity'; id: string; itemIds: string[]; closed: boolean }
  | { kind: 'interaction'; id: string; itemId: string }
  | { kind: 'artifact'; id: string; itemId: string };

type ActivityHeader =
  | { kind: 'thinking'; title: string }
  | { kind: 'active'; itemId: string; title: string; icon: string }
  | { kind: 'summary'; parts: ActionSummary[] }
  | { kind: 'waiting'; itemId: string; title: string };

// 展示偏好不写进真实执行状态。
type DisclosurePreference = 'auto' | 'expanded' | 'collapsed';
```

| 顺序 | 建议工作 | 主要位置 |
| --- | --- | --- |
| P0 | 用顺序 segments 替换整轮 process/answer 二分，正文稳定保留 | reply-content.ts、ConversationMessage.vue、ReplyContent.vue |
| P0 | 从组边界和真实工具状态选择当前标题；等待操作直接可见 | ToolGroup.vue、agent-tools.ts |
| P1 | 增加语义摘要、按路径计数、区分失败和中断、单项省略组层 | 独立 activity-presentation 模块、ToolGroup.vue |
| P1 | 标题身份切换最短停留、共用波光组件、关闭嵌套重复波光 | 新 ActivityLabel/ActivityHeader、ResponseProgress.vue |
| P1 | 用稳定 ID 保存用户展开和详情 tab；延迟挂载重输出 | 展示状态 store、ToolExecutionRow.vue |
| P2 | 分段布局变化的阅读锚点与滚动补偿 | conversation-scroll.ts |
| 按能力补充 | 显式消息 phase、可展示的摘要标题、结构化命令语义 | agent-transcript.ts、conversation-presentation.ts、MessageFrame |

首版不需要等待后端具备所有字段。现有 text/thinking/toolCall 顺序、runId、messageId、工具状态和文件变化已能完成主体体验。后续增加 phase 时，必须同步实时消息、历史重建和恢复路径；未知阶段继续保留，不能强行标为 final。

**14. 源码定位索引**

| 证据 | 文件 / 符号 |
| --- | --- |
| 正文切分活动段 | generated-image-output-visibility.js:50，N |
| transcript 稳定 key | 同文件:175，I/L |
| item 分类 | agent-activity-item.js:1249，dr |
| 组构造 | inline-followup-markdown.js:365，F |
| 探索归组 | 同文件:688，Pe |
| 完成摘要与统计 | 同文件:435，Oe/ke；:765，ze/Be/Ve |
| 单项去除组层 | 同文件:1058，Ye |
| 当前组状态 | 同文件:1069，Xe |
| 标题切换间隔 | sites-end-resource.js:1278，w_；:1350，1000 ms |
| 懒详情与禁用嵌套波光 | 同文件:20637，NO |
| 整轮折叠策略 | 同文件:22204，mk/hk |
| 整轮详情预载 / 动画 | 同文件:22450，vk/yk |
| 思考摘要标题 | app-initial.excerpts.js:5，_pi；:35，pfo；:126，Spi |
| 波光时序与结构 | 同文件:132，$4s；cadenced-shimmer.css |
| 命令语义 | codex-main/codex-rs/app-server-protocol/src/protocol/item_builders.rs:47 |
| 消息 phase 可选 | codex-main/codex-rs/protocol/src/models.rs:956；items.rs:151 |

这些规则共同支持用户要求的“正文 → 当前活动 → 历史摘要 → 下一段正文”节奏。实施时应分别处理原始内容、分段投影、状态标题和用户展开选择，避免把它们再次压进一个全局 running/open 布尔值。
