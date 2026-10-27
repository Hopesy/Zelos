// Original Zelos task briefs, organized using the researched WorkBuddy scene taxonomy.
// The catalog is served by the API so display and execution use the same scene IDs.
export type SceneMode = "office" | "code" | "design";
export interface SceneTemplate {
  id: string;
  title: string;
  prompt: string;
}
export interface TaskScene {
  id: string;
  mode: SceneMode;
  name: string;
  icon: string;
  skills: string[];
  requiredSkills?: string[];
  connectors?: string[];
  guidance: string;
  templates: SceneTemplate[];
}
export interface SceneSelection {
  id: string;
  templateId?: string;
}
export interface SceneContext {
  qualityPolicy?: 'zelos.terminal-quality.v1';
  /** Complete drawing recognition includes the v1.1 cable/core topology contract. */
  connectivityRequired?: boolean;
  id: string;
  name: string;
  icon: string;
  templateId?: string;
  templateTitle?: string;
  skills: string[];
  requiredSkills?: string[];
  connectors?: string[];
  resources?: import('./resource-request.js').ResourceChoice[];
  excludedResources?: string[];
  guidance: string;
}
const officeDelivery =
  "先核对输入材料与数据来源；缺少必要材料时向我说明。保留原文件，生成可编辑的成果，核对内容与版式后说明交付文件。";
const codeDelivery =
  "先检查现有目录与项目约定，说明实现范围，再完成代码和必要验证。保留无关改动，交付可运行的项目、启动方法与验证结果。";
const designDelivery =
  "明确目标受众与内容层级，建立一致的色彩、字体和间距。完成可交互的实现，检查桌面与手机布局、键盘操作及减少动态效果设置，并交付源文件和预览。";
function scene(
  id: string,
  mode: SceneMode,
  name: string,
  icon: string,
  skills: string[],
  guidance: string,
  briefs: [string, string, string][],
): TaskScene {
  return {
    id,
    mode,
    name,
    icon,
    skills,
    guidance,
    templates: briefs.map(([key, title, brief]) => ({
      id: key,
      title,
      prompt: `${brief}\n\n${mode === "office" ? officeDelivery : mode === "code" ? codeDelivery : designDelivery}`,
    })),
  };
}
export const taskScenes: TaskScene[] = [
  {
    ...scene(
      'drawings', 'office', '图纸识别', 'ScanText', ['terminal-strip'],
      '完整识别时自主分拣待识别原图，使用 spawn_agents(mode=parallel) 派发独立子任务；默认并行执行 4 个，其余自动排队接续。主任务持续处理协作消息、核验逐图成果并汇总交付。' +
      '逐图完成 recognition-audit.json：查看每个 crop tile，按明确端点登记连接片组，全部成员保持一致；设备端子、外部线号、功能说明统一字段。宿主使用实际图片查看回执核对视觉覆盖。标准 deliverables/<主任务ID>/manifest.json 在 finish_task 后由宿主自动发布，结项回复使用 finish_task 返回的新状态。' +
      '完整识别还要逐图提取电缆、芯线、端子锚点、远端屏柜/去向和连接边，使用 connection-view-manifest.json、raw/topology-responses/ 和 terminal-result.json 的 connection_network 保存结果；Excel 必须沿用 XDTerminal 原版的端子表 A-I、连接字段 J-N，以及电缆清单、连接拓扑附页。结项前读取 get_task_state，用宿主记录分别报告执行状态、交付核验状态、人工复核状态和识别范围。核验失败时逐图列出实际错误与下一步，环境限制以可复现错误为依据。finish_task.summary 保持简短，详细结果写入项目报告。识别率须附独立样本、分母、字段及证据，尚未评分时写待评估。端子表与电缆/芯线拓扑分别说明覆盖情况。' +
      '先完成整项目 PDF、CAD 和图片的全量预检，按需放大、检索原生文字并保存文件覆盖及来源关系。完整识别多份原图时，先用 register_project_sources 登记原件及参考材料，再按宿主返回的 sourceId 用 spawn_agents 异步派发，不等待用户另写多 Agent 提示词。一个原始端子排 PDF/DWG 对应一个独立任务，同一文件多页不拆散；workspace=isolated，inputFiles/inputFileIds 只指定该完整原件及已登记的参考索引。仅筛选请求不进入逐行识别。主任务处理子任务业务澄清和交付，用 list_agent_messages 找回未答问题；无新事项时结束本轮进入协调等待，权限问题交给用户。模型超时按宿主策略从原会话续跑，保留已有成果，不重复派发。子任务先运行 verify_delivery，主任务再逐图调用宿主 verify_project_delivery 核对 JSON、Excel、证据、原图及全部页，CAD 提供转换 manifest；最后将登记集合与通过核验或有依据排除的集合对账。未识别、失败或恢复中的图纸不能记为完成；交付校验通过仍需人工核对准确性。',
      [
        ['recognize', '完整识别', '请处理我提供的项目图纸：清点 PDF、DWG、DXF 和图片，筛选并归类端子排图，导出对应图片并识别端子排。此模式必须同时识别电缆、芯线、端子到电缆的直接连接、远端屏柜/去向和连接拓扑；按 terminal-strip v1.1 流程生成 connection-view-manifest.json、raw/topology-responses/、connection_network，以及与 XDTerminal 原版一致的端子表 A-I、连接字段 J-N、电缆清单和连接拓扑工作表。标题太小、边界不清或存在跨页关联时，主动放大、查看局部和检索原生文字。交付经过校验的 JSON、Excel、证据图片，以及文件覆盖清单和待复核项；无法确认的内容保留 null、候选值和 needs_review，并执行 verify_delivery --require-connectivity。'],
        ['screen', '筛选图纸', '请检查我提供的整批项目图纸，找出并归类端子排图，导出对应页面和区域图片。按来源文件、图号、柜体及端子排建立索引，必要时放大标题、检索原生文字并核对跨页关系。这次只做筛选和归类，不做逐行端子识别；列出所有文件的处理状态、失败原因和需要人工确认的项。'],
        ['review', '复核结果', '请根据我提供的原始图纸和已有识别结果，逐项核对端子排范围、顺序、编号、连接关系及证据坐标。对模糊或冲突处主动放大、检索原生文字并查看相关页面；保留原结果，另存修正后的 JSON、Excel 和证据图片，说明修正依据，并明确标出仍无法确认的项。'],
      ],
    ),
    requiredSkills: ['terminal-strip'],
    connectors: ['PDF 文档', 'CAD 图纸'],
  },
  {
    ...scene(
      'digitize-drawings', 'office', '数字化图纸', 'ScanText', ['digitize-drawing'],
      '使用 digitize-drawing 技能复用 XDTrace 固定识别绘制与 Recad 核验工具。先运行环境预检，核对原件、符号库快照和字体。完整数字化由 Zelos Agent 查看原图、选择符号、编制识别参数并持续修正；生成可编辑 DXF、MCDESIGN 2.0 单 JSON、PDF/PNG、原图对照及待复核项。' +
      '完整数字化的全部原件（含单张原图）先用 register_project_sources 登记，按 sourceId 使用 spawn_agents(mode=parallel,workspace=isolated) 派发，默认并行 4 个，其余自动排队。同一原始 PDF/DWG 的全部页与视图归属同一子任务；PDF 逐页处理，CAD 当前工具支持 Model，其他布局或未覆盖视图保留待处理依据。主任务处理问题、失败恢复和交付，避免重复派发。' +
      '使用宿主 run_skill 完成 inspect/prepare；逐页完成识别 prepare、build、submit 后调用 run_skill(skill=digitize-drawing,command=pipeline) 保存可信核验回执，查看整图与功能区域原尺寸局部对照，保存绑定当前 DXF 哈希的 acceptance.json。逐图输出 digitization-result.json；子任务本地验证后结项，主任务调用 verify_project_delivery，再由宿主生成 deliverables/<主任务ID>/manifest.json。验收聚焦回路符号、导线连接、端子编号、设备型号及功能文字，纯图框、边框分区、标题栏装饰和品牌标志记录 regionScopes 免验依据；checkedRegions 包含全部区域，功能区域保留实际查看回执。执行、CAD 核验、图片验收和人工复核分别报告。识别准确率记录样本、分母与证据；实际测试记录所有人工介入。筛选模板只做清点、分类与环境检查。',
      [
        ['digitize', '完整数字化', '请将项目中的电气图纸完整数字化：清点图片、PDF、DWG 和 DXF，保留每份原件及全部页/视图的来源关系，自动组织子任务处理。使用 XDTrace 符号库和固定绘制工具识别文字、符号、引脚、导线与连接，生成可编辑 DXF 和 MCDESIGN 2.0 单 JSON，执行 Recad 独立核验与原图视觉验收，修正发现的问题。交付逐图成果、PDF/PNG 对照、覆盖清单、核验记录和待复核项，并汇总项目结果。'],
        ['screen', '筛选与准备', '请清点项目中的图片、PDF、DWG 和 DXF，检查页数、图纸类型、清晰度及来源关系，整理数字化输入清单。检查 XDTrace 工具链、受控 Python、符号库和字体，以及技能内置 Recad 的实际状态，列出可处理范围、失败原因和需要补充的输入，保存预检报告。此次完成筛选与准备即可。'],
        ['review', '复核成果', '请根据原始图纸复核已有数字化成果，逐项核对文字、符号外观与引脚、导线端点、连接关系和整体布局。检查 DXF、MCDESIGN 单 JSON、CAD 核验记录及原图对照是否绑定同一版本；查看全部局部证据，修正识别参数并重新绘制和核验。保留历史版本，交付修正成果、修正依据和仍待复核项。'],
      ],
    ),
    requiredSkills: ['digitize-drawing'],
    connectors: ['PDF 文档', 'CAD 图纸'],
  },
  scene(
    "documents",
    "office",
    "文档处理",
    "FileText",
    ["documents", "spreadsheets", "presentations", "pdf"],
    "按用户需要处理 Word、PDF、Excel 与演示文稿，优先使用现有文档工具与相关技能；检查页码、表格、目录和格式。",
    [
      [
        "financial-report",
        "财报分析全流程",
        "请围绕【公司名称及报告期】的公开财报，提取主要财务指标并标注页码和来源。制作带公式的 Excel 分析模型、用于汇报的演示文稿，以及带目录的 Word 分析报告，核对三份成果的数据一致性。",
      ],
      [
        "markdown-pdf",
        "MD 转 PDF 文档",
        "请把我上传的 Markdown 文档转换为适合分享的 PDF。设置标题、作者和日期封面，添加目录、页码，处理代码高亮、表格跨页和中文字体；保持内容完整。",
      ],
      [
        "competitors",
        "竞品对比分析",
        "请分析我提供的竞品资料，统一功能、价格、目标用户和使用体验的比较口径。输出 Excel 对比矩阵和 Word 分析报告，分别列出证据、差异、优势不足及建议行动。",
      ],
      [
        "weekly-report",
        "项目周报转 Word",
        "请根据我上传的项目周报表格制作 Word 状态报告，包含进度概览、本周成果、下周计划、里程碑、风险阻塞和资源需求。保留责任人、日期与原始指标，并突出需要决策的事项。",
      ],
    ],
  ),
  scene(
    "finance",
    "office",
    "金融服务",
    "ChartNoAxesCombined",
    [
      "financial-analysis",
      "investment-banking",
      "equity-research",
      "private-equity",
      "wealth-management",
      "spreadsheets",
    ],
    "区分披露事实、预测和假设，注明数据日期、币种、单位和来源。使用已连接的数据服务；没有授权的数据源不得假装可用。估值展示公式、情景和敏感性，不保证收益。",
    [
      [
        "comparables",
        "可比公司分析",
        "请为【目标公司】建立可比公司分析。解释同业筛选依据，统一报告期与币种，对比增长、利润率、企业价值和适用的估值倍数，标注每项数据来源。输出可更新的 Excel 对比表和估值区间说明。",
      ],
      [
        "dcf",
        "DCF 估值模型",
        "请为【目标公司】建立可编辑的 DCF 估值模型，拆分收入、利润率、资本开支、营运资本和自由现金流。设置悲观、基准、乐观情景，展示 WACC 与永续增长率敏感性，说明关键假设和模型局限。",
      ],
      [
        "meta-earnings",
        "Meta 财报分析",
        "请分析 Meta 最新已公布季度财报，核对广告业务、Reality Labs、用户规模、资本开支和管理层指引。比较同比、环比及可核实的市场预期，引用官方披露，制作含图表的财报点评和关键指标表。",
      ],
      [
        "sale-materials",
        "并购出售材料",
        "请根据【公司的业务、财务和交易目标资料】准备出售材料：同业对标、估值测算、匿名简介、信息备忘录大纲和潜在买家筛选表。标明缺失数据，区分公开版与含敏感信息的内部版本，先生成草稿供我审核。",
      ],
      [
        "financial-plan",
        "个人理财规划",
        "请根据我提供的年龄、所在地区、收入支出、资产负债、家庭目标和风险承受能力，整理现金流与目标缺口。比较应急储备、教育、退休等安排，展示情景与假设；税务和法律事项列出需要专业核实的问题。",
      ],
    ],
  ),
  scene(
    "data",
    "office",
    "数据分析及可视化",
    "ChartNoAxesCombined",
    ["spreadsheets", "visualize", "data"],
    "先确认字段、粒度与统计口径，处理缺失和重复，给出可复现计算及可视化；相关关系与因果结论分别表述。",
    [
      [
        "retail",
        "电商用户价值分析",
        "请分析【订单数据】，先完成字段字典与数据质量检查，再计算销售额、订单数、客单价、复购和退款指标。制作趋势图、用户分群与 cohort 表，输出可复现分析文件和有证据支持的运营建议。",
      ],
      [
        "employment",
        "就业景气分析",
        "请分析【地区及时间范围】的就业与收入数据。核对统计口径，计算同比与趋势，比较区域分化并标注异常。输出带来源的分析报告、数据表和交互图表，说明覆盖范围与局限。",
      ],
      [
        "poverty",
        "县级贫困分析",
        "请用公开的县级贫困统计数据分析地区差异，标注年度、样本和置信区间。结合可获得的就业与收入指标识别异常地区，制作分布图、比较表和指标看板，明确哪些解释仍需验证。",
      ],
      [
        "gdp-hdi",
        "GDP 与 HDI 分析",
        "请获取可核验的各国人均 GDP 与 HDI 数据，统一年份并说明缺失值处理。制作按地区着色、按人口缩放的散点图和时间趋势，计算不同收入组的相关性，解释数据能够支持的结论。",
      ],
      [
        "population",
        "全球人口结构分析",
        "请研究全球及主要国家人口年龄结构的长期变化，区分历史统计和预测。制作人口金字塔、老龄化趋势和生育率比较图，标注数据源、预测假设与关键转折点，提供可交互的展示页面。",
      ],
    ],
  ),
  scene(
    "workbench",
    "office",
    "个人工作台",
    "LayoutGrid",
    ["visualize"],
    "围绕日常使用流程搭建可保存数据的工作台，说明数据保存位置，提供清晰的空状态、编辑和导出入口。",
    [
      [
        "life",
        "生活工作台",
        "请制作一个个人生活工作台，整合待办、日程、习惯和备忘。支持添加、编辑、完成、筛选与数据导出，保存数据并在刷新后恢复，采用清爽的卡片布局。",
      ],
      [
        "learning-playground",
        "宝宝学习乐园",
        "请设计适合【孩子年龄】的学习乐园，包含识字、数字和探索小游戏。使用友好的图形、简单操作与温和反馈，记录学习进度，提供家长可调整的内容和使用时长设置。",
      ],
      [
        "ledger",
        "打工人小账本",
        "请制作个人收支账本，支持分类记账、月度预算、周期账单和 CSV 导入导出。提供收支趋势与分类占比，校验金额与日期，支持本地保存并说明备份方式。",
      ],
      [
        "goals",
        "学习目标管理台",
        "请制作学习目标管理台，把目标拆成计划、任务和复习节点。支持进度更新、截止提醒、笔记和周复盘，提供清晰的今日任务视图与数据导出。",
      ],
      [
        "fitness",
        "运动打卡台",
        "请制作运动记录工作台，管理训练计划、每日打卡和强度备注。展示频次和进步趋势，支持自定义项目、历史编辑及数据导出，采用有活力且易读的视觉风格。",
      ],
    ],
  ),
  scene(
    "slides",
    "office",
    "幻灯片",
    "Presentation",
    ["presentations"],
    "演示文稿突出每页核心结论，叙事和图表匹配受众；交付真正可编辑的演示文件并检查渲染。",
    [
      [
        "ai-history",
        "AI 发展历程 PPT",
        "请制作一份人工智能发展历程演示文稿，梳理主要阶段、代表事件和技术变化。使用时间轴、关键人物与方法对照，引用可靠来源，设计统一的科技感版式并准备演讲备注。",
      ],
      [
        "ai-trends",
        "AI 趋势 PPT",
        "请制作面向管理层的近期 AI 趋势演示，覆盖智能体、多模态、端侧应用、AI 编程及算力。比较进展、商业价值和不确定性，注明信息日期，每页用一个结论和相应证据展开。",
      ],
      [
        "annual-review",
        "年终总结 PPT",
        "请根据【年度工作资料】制作年终总结演示，包含目标、关键项目、量化成果、经验复盘和下一年计划。缺少的数据保留清楚的待填项，用里程碑、数字卡片和路线图呈现。",
      ],
      [
        "journey-west",
        "西游记介绍 PPT",
        "请制作一份《西游记》文化介绍演示，介绍创作背景、故事线、主要人物和文化影响。使用东方绘卷风格、取经路线与人物关系图，核对引文出处，兼顾知识性与故事性。",
      ],
      [
        "popmart",
        "泡泡玛特 PPT",
        "请制作泡泡玛特品牌与商业模式分析演示，研究核心 IP、用户、产品、渠道和海外发展。引用可核验公开资料，以 IP 矩阵、渠道地图和业务图表呈现，采用有潮玩感但清晰克制的版式。",
      ],
    ],
  ),
  scene(
    "research",
    "office",
    "深度研究",
    "Search",
    ["deep-research", "documents"],
    "优先原始与官方来源，比较证据并列出引用；注明检索日期，区分事实、推断、未确认事项。",
    [
      [
        "ai-models",
        "顶尖 AI 模型对比",
        "请研究当前主要 AI 模型，对比编码、多模态、推理、上下文、成本和部署方式。以官方资料和可复现评测为依据，标注版本与日期，按使用场景给出选择理由，避免把单项排名当作综合结论。",
      ],
      [
        "coding-business",
        "AI 编程商业模式",
        "请研究 AI 编程产品近年的商业模式演变，比较订阅、按量计费、企业部署和平台分发。整理关键事件、定价逻辑、成本驱动与竞争格局，输出带引用的研究报告。",
      ],
      [
        "cheetahs",
        "猎豹保护研究",
        "请研究非洲猎豹的种群现状、栖息地变化和主要生存威胁，对比保护措施及其效果。优先使用保护组织与学术资料，标注统计年份、地理范围和数据不确定性。",
      ],
      [
        "gold",
        "国际金价研究",
        "请研究近十年国际金价变化，建立带来源的时间序列与重大事件时间线，分析利率、通胀、美元、央行购买和地缘事件。区分历史证据与未来情景，避免确定性价格或收益承诺。",
      ],
    ],
  ),
  scene(
    "video",
    "office",
    "视频生成",
    "Video",
    ["remotion-video-generator"],
    "先确认分镜、时长和画幅，检查当前视频工具或代码渲染环境。工具不可用时明确说明，不能用脚本或静态网页冒充已导出视频。",
    [
      [
        "model-ranking",
        "大模型榜单视频",
        "请根据【榜单来源与日期】制作 20 秒的大模型榜单视频，采用竖屏画幅、平滑排名动画和数字变化。展示数据来源，设计片头、条目节奏与片尾，交付可编辑项目及实际渲染的视频。",
      ],
      [
        "agent-intro",
        "Agent 介绍视频",
        "请制作一条面向普通用户的 AI Agent 介绍视频，用一个真实工作流程解释从描述需求到调用工具再到交付成果的过程。先给出简短分镜，统一字幕、配色和转场，导出视频并核对时长。",
      ],
      [
        "ai-news",
        "AI 新闻速递视频",
        "请选取本周可核实的 5 条 AI 新闻制作横屏速递视频。每条新闻显示标题、来源与日期，用时间线串联，设计易读字幕、清晰节奏和克制动效，交付源项目及视频文件。",
      ],
      [
        "languages",
        "编程语言趋势视频",
        "请基于【公开排行数据源】制作编程语言多年变化的动态条形图视频。统一各年的数据口径，展示年份、数值和来源，处理缺失与并列排名，保证转场连续并输出渲染结果。",
      ],
    ],
  ),
  scene(
    "product",
    "office",
    "产品管理",
    "Briefcase",
    ["product-management", "documents", "spreadsheets"],
    "把用户问题、证据、目标与方案区分，定义范围、优先级、验收标准及依赖；不要捏造访谈或业务指标。",
    [
      [
        "prd",
        "撰写 PRD",
        "请为【产品及功能需求】撰写 PRD，包含用户问题、目标与非目标、关键流程、需求列表、异常情况、数据指标和验收标准。区分 MVP 与后续版本，标明假设、依赖和待决事项。",
      ],
      [
        "roadmap",
        "路线图优先级",
        "请根据【需求清单、业务目标及团队容量】重排产品路线图。明确评估标准，比较影响、信心、成本与依赖，给出本期范围、延后项及理由，并生成面向团队的沟通说明。",
      ],
      [
        "competitor-report",
        "竞品分析报告",
        "请为【产品领域】选择有代表性的竞品，比较定位、核心流程、功能、定价和用户反馈。输出有来源的对比矩阵，识别尚未满足的需求，并提出可验证的差异化方向。",
      ],
      [
        "okr",
        "季度产品 OKR",
        "请根据【当前业务指标与季度目标】编写产品 OKR。每个目标配可度量的关键结果、基线、目标值、负责人和关键行动，说明资源约束、依赖、风险及季度复盘方法。",
      ],
    ],
  ),
  scene(
    "development",
    "code",
    "日常开发",
    "Code2",
    [],
    "遵循现有架构与约定，以实际代码和测试证明实现结果。",
    [
      [
        "feature",
        "新增功能开发",
        "请在当前项目中实现【功能需求】。先找到相关模块和数据流，明确输入、输出和异常行为，再完成实现与必要验证。",
      ],
      [
        "refactor",
        "代码重构优化",
        "请检查【模块或文件】并进行有针对性的重构，减少重复、改善边界和可读性，保持对外行为兼容，并验证关键流程。",
      ],
      [
        "bug",
        "修复 Bug",
        "请定位并修复【问题现象及复现步骤】。先复现并分析原因，实施尽量小的修复，再验证问题与相邻流程。",
      ],
      [
        "performance",
        "性能优化",
        "请分析【操作或接口】的性能问题，先采集基线并找出瓶颈，再进行优化，提供前后对比、测量方法和仍存在的限制。",
      ],
      [
        "tests",
        "补充单元测试",
        "请为【核心模块】补充有价值的单元测试，覆盖正常流程、边界和失败情况。采用现有测试工具，避免只重复实现逻辑，并运行相关测试。",
      ],
      [
        "error",
        "排查报错修复",
        "请结合【错误日志】和当前代码排查故障。追踪触发条件与根因，修复后按原步骤验证，并说明结果及尚未确认的环境差异。",
      ],
    ],
  ),
  scene(
    "web-development",
    "code",
    "网站开发",
    "Globe",
    ["frontend-design"],
    "交付完整网站实现，重视内容、布局、交互、可访问性与实际运行验证。",
    [
      [
        "company",
        "企业官网开发",
        "请为【企业及主营业务】开发企业官网，包含品牌介绍、产品服务、案例和联系入口。内容结构清楚，移动端可用，表单要有验证与明确的提交状态。",
      ],
      [
        "admin",
        "后台管理系统",
        "请开发【业务领域】后台管理系统，提供概览、列表搜索筛选、详情、新建编辑以及加载和错误状态。使用明确的数据结构，示例数据需要标注，确保核心操作可用。",
      ],
      [
        "blog",
        "个人博客网站",
        "请开发个人博客，包含文章列表、分类标签、搜索、文章详情和作者介绍，关注长文阅读体验、代码展示、深色模式及移动端布局。",
      ],
      [
        "commerce",
        "电商首页开发",
        "请为【品牌或商品类型】制作电商首页，包含分类、精选商品、商品详情入口和购物车交互。统一视觉风格并设计空状态，不把演示支付描述为真实交易。",
      ],
    ],
  ),
  scene(
    "mini-app",
    "code",
    "小程序",
    "Smartphone",
    [],
    "按目标平台的小程序规范实现，缺少账号或发布凭据时交付源码和本地验证步骤。",
    [
      [
        "event",
        "活动报名小程序",
        "请开发活动报名小程序，包含活动介绍、场次选择、报名表、名额状态与报名记录，处理重复提交、表单校验和取消流程。",
      ],
      [
        "group-buy",
        "社区团购小程序",
        "请开发社区团购小程序，提供商品分类、规格数量、购物车、提货点与订单记录。区分演示数据和真实支付服务，设计库存不足及售罄状态。",
      ],
      [
        "booking",
        "门店预约小程序",
        "请开发门店预约小程序，包含服务项目、门店员工、可预约时段、预约确认和历史记录，处理时段冲突、改期与取消。",
      ],
      [
        "ordering",
        "餐饮点单小程序",
        "请开发餐饮点单小程序，支持菜单分类、规格口味、加购、订单汇总和取餐状态，处理售罄、重复下单和金额校验。",
      ],
    ],
  ),
  scene(
    "agents",
    "code",
    "Agent 应用",
    "Bot",
    ["openai-docs", "agent-sdk-dev"],
    "明确工具权限、上下文来源和错误处理，密钥使用环境配置，验证工具调用与可恢复流程。",
    [
      [
        "knowledge",
        "知识问答 Agent",
        "请开发基于【知识资料】的问答 Agent，实现文档导入、检索、引用来源和多轮问答。没有证据时明确说明，提供检索效果检查与可运行示例。",
      ],
      [
        "support",
        "智能客服 Agent",
        "请开发客服 Agent，支持常见问题检索、订单信息工具接口和转人工流程。给出权限边界、敏感信息处理、失败回退以及典型对话的验证用例。",
      ],
      [
        "information",
        "个人信息管家 Agent",
        "请开发个人信息管家 Agent，围绕我授权的数据源实现收集、检索、摘要与提醒。明确每个连接的配置步骤，支持取消任务、错误恢复和数据导出。",
      ],
      [
        "analyst",
        "数据分析 Agent",
        "请开发可读取表格、检查数据质量、生成分析代码和图表的数据分析 Agent。保存可复现步骤，核对输出文件，并为工具失败和不完整数据提供处理路径。",
      ],
    ],
  ),
  scene(
    "skills",
    "code",
    "Skill 开发",
    "WandSparkles",
    ["skill-creator"],
    "创建清晰的技能说明、触发范围、输入输出与必要支持文件，验证技能结构和使用方式。",
    [
      [
        "create",
        "创建 Skill",
        "请把【我的重复工作流程】整理为可复用 Skill，定义触发条件、准备材料、操作步骤、验收方式和边界，并提供必要示例。",
      ],
      [
        "files",
        "文件处理 Skill",
        "请制作批量处理【文件类型】的 Skill，支持预览处理计划、输入校验、冲突处理和失败记录。默认另存结果，给出运行示例与验证方法。",
      ],
      [
        "codegen",
        "代码生成 Skill",
        "请制作根据【规范与模板】生成代码的 Skill，明确项目约定、可配置参数、生成目录和检查步骤，提供一个最小示例证明可用。",
      ],
      [
        "automation",
        "自动化 Skill",
        "请把【自动化任务】封装为 Skill，拆分准备、执行、检查和恢复步骤，明确外部服务依赖、配置项和需确认的操作。",
      ],
    ],
  ),
  scene(
    "delivery",
    "code",
    "CI/CD",
    "GitBranch",
    [],
    "根据现有仓库和部署平台生成可审核的流水线配置，凭据用密钥引用，发布前验证构建。",
    [
      [
        "github",
        "GitHub 流水线",
        "请为当前项目配置 GitHub Actions，完成依赖安装、检查、测试和构建，合理使用缓存并区分分支触发条件。说明所需仓库密钥，交付可审阅的工作流文件。",
      ],
      [
        "docker",
        "Docker 镜像构建",
        "请为当前项目编写 Dockerfile 和构建流程，考虑多阶段构建、依赖缓存、运行用户、健康检查与环境配置。实际构建验证后给出启动方法。",
      ],
      [
        "kubernetes",
        "K8s 部署配置",
        "请为【应用及环境要求】生成 Kubernetes 部署配置，包含 Service、配置、资源请求、探针与滚动更新策略。说明密钥注入、回滚和验证方式，先完成配置校验。",
      ],
    ],
  ),
  scene(
    "technical-docs",
    "code",
    "文档",
    "BookOpen",
    ["documents"],
    "从实际代码与行为生成文档，避免臆造 API、参数或架构，示例应可验证。",
    [
      [
        "api",
        "API 文档生成",
        "请根据当前项目的接口实现生成 API 文档，说明鉴权、参数、响应、分页、错误码和调用示例，核对示例与实际代码一致。",
      ],
      [
        "readme",
        "完善 README",
        "请检查当前项目并完善 README，包含用途、前置条件、安装配置、启动、测试、构建与常见问题。实际验证关键命令，标注可选依赖。",
      ],
      [
        "architecture",
        "架构设计文档",
        "请梳理当前项目架构，说明模块职责、关键数据流、接口边界、存储、部署和主要设计取舍，提供易读的架构图与开发入口索引。",
      ],
    ],
  ),
  scene(
    "web-design",
    "design",
    "网站设计",
    "Globe",
    ["frontend-design", "visualize"],
    "以可运行网页实现视觉设计，保持内容可读与动效性能，优先使用已有素材和代码原生图形。",
    [
      [
        "cyberpunk",
        "赛博朋克作品集",
        "请设计并实现赛博朋克风格个人作品集，展示【个人介绍与作品】。用深色背景、霓虹强调和精细排版建立氛围，加入有层次的滚动与悬停动效，避免影响阅读。",
      ],
      [
        "sneakers",
        "球鞋文化网站",
        "请设计球鞋文化网站，围绕【品牌或收藏主题】展示故事、精选鞋款和专题。采用强烈的编辑排版、大幅图片与有节奏的动效，完成可操作的导航和筛选。",
      ],
      [
        "brutalist",
        "粗野主义网站",
        "请实现一个粗野主义风格网站，以醒目的字体、明确网格、强对比色块和大胆构图呈现【主题内容】，加入响应迅速的交互，保持信息层次与可访问性。",
      ],
    ],
  ),
  scene(
    "app-design",
    "design",
    "移动端 App",
    "Smartphone",
    ["frontend-design"],
    "以移动端核心流程为中心，设计触摸目标、导航、表单和多种状态，交付可操作原型。",
    [
      [
        "fitness",
        "健身 App 设计",
        "请设计健身 App 的可交互原型，包含训练计划、动作详情、计时和训练记录。采用清楚的状态反馈，兼顾运动时的易读性与单手操作。",
      ],
      [
        "community",
        "内容社区发现页",
        "请设计内容社区发现页，包含主题分类、内容卡片、搜索筛选和详情浏览，考虑长标题、空状态、加载状态及返回后的浏览位置。",
      ],
      [
        "y2k",
        "Y2K 社交 App",
        "请设计 Y2K 风格社交 App 原型，包含信息流、个人主页和发布流程。用有辨识度的色彩与图形营造风格，同时保证文字对比度和操作清晰。",
      ],
    ],
  ),
  scene(
    "design-system",
    "design",
    "设计系统",
    "LayoutGrid",
    ["frontend-design"],
    "用可复用组件与设计变量表达规范，覆盖交互状态、主题和可访问性。",
    [
      [
        "complete",
        "完整设计系统",
        "请为【产品定位】建立设计系统，定义色彩、字体、间距、圆角、阴影与动效，并实现按钮、输入框、选择器、对话框和导航等基础组件及展示页。",
      ],
      [
        "admin-kit",
        "后台组件库规范",
        "请制定后台管理产品的组件规范并实现示例，重点覆盖表格、筛选、分页、表单验证、批量操作与权限状态，保证密集信息仍清晰可读。",
      ],
      [
        "tokens",
        "Token 体系搭建",
        "请为当前界面建立设计 Token 体系，区分基础值、语义值和组件变量，提供明暗主题与示例组件，说明命名、使用方式及迁移步骤。",
      ],
    ],
  ),
  scene(
    "web-app",
    "design",
    "Web App",
    "PanelsTopLeft",
    ["frontend-design", "visualize"],
    "优先实现关键业务流程，统一信息架构、数据状态与交互反馈。",
    [
      [
        "projects",
        "项目管理 Web App",
        "请设计项目管理 Web App，支持项目概览、看板、任务详情、成员筛选和进度展示。完成新增、编辑与状态流转交互，并明确示例数据的范围。",
      ],
      [
        "resume",
        "简历制作 Web App",
        "请设计简历制作 Web App，提供结构化内容编辑、版式选择、实时预览和导出，处理分页、长文本与空字段，让生成结果保持可读。",
      ],
      [
        "analytics",
        "数据分析平台",
        "请设计数据分析平台，包含数据集列表、筛选、指标卡片、图表和明细表。提供可切换的数据视角，验证筛选结果与图表数值一致。",
      ],
    ],
  ),
  scene(
    "slide-design",
    "design",
    "PPT 设计",
    "Presentation",
    ["presentations"],
    "将演示叙事和视觉风格结合，保持文字、图表可编辑并渲染检查每页。",
    [
      [
        "wuxia",
        "武侠游戏发布会",
        "请为【武侠游戏】设计发布会演示文稿，以江湖世界观、角色、玩法与上线计划组织叙事，采用水墨与强节奏版式，交付可编辑文件。",
      ],
      [
        "pixel",
        "像素风介绍 PPT",
        "请为【主题】设计像素风演示文稿，使用像素图形、明确网格和游戏式进度提示，保持正文易读、图表准确，避免装饰压过内容。",
      ],
      [
        "thesis",
        "论文答辩 PPT",
        "请根据【论文材料】设计答辩演示，突出问题、方法、实验、结果与贡献，统一图表标注和引用，准备适合【答辩时长】的叙事与演讲备注。",
      ],
      [
        "nft",
        "NFT 路演 PPT",
        "请为【数字藏品项目资料】设计路演演示，清楚说明用途、用户、技术、商业模式和风险。区分已完成成果与规划，避免收益保证，制作有数字艺术感的可编辑文件。",
      ],
      [
        "restaurant",
        "日料招商 PPT",
        "请根据【餐饮品牌资料】设计招商演示，包含定位、产品、门店体验、运营支持和合作流程。财务测算需注明假设，采用克制的日式视觉语言。",
      ],
      [
        "hardware",
        "AI 硬件发布 PPT",
        "请为【AI 硬件产品】设计发布演示，串联用户问题、产品体验、技术特点、使用场景和上市信息。区分实测指标与目标值，使用有质感的产品展示版式。",
      ],
    ],
  ),
  scene(
    "prototypes",
    "design",
    "交互原型",
    "MousePointer2",
    ["frontend-design", "visualize"],
    "原型需要可操作，覆盖关键路径和异常状态，明确模拟数据与真实连接的区别。",
    [
      [
        "tasks",
        "任务管理原型",
        "请制作任务管理交互原型，支持创建、编辑、拖动排序、筛选与完成状态，提供详情面板、空状态和可撤销反馈。",
      ],
      [
        "health",
        "健康数据看板",
        "请制作健康数据看板原型，展示活动、睡眠等我提供的数据，支持日期范围与指标切换。清楚标记示例数据，不根据示例数值作医疗诊断。",
      ],
      [
        "screen",
        "数据大屏原型",
        "请设计【业务主题】的数据大屏，包含核心指标、趋势、排名与地域视图。使图表数据一致、刷新状态明确，支持不同屏幕比例并控制动效强度。",
      ],
    ],
  ),
  scene(
    "branding",
    "design",
    "品牌设计",
    "Palette",
    ["imagegen", "frontend-design"],
    "定义品牌定位和视觉原则，提供可复用标识、配色与应用规范；仅使用实际可用的图像工具。",
    [
      [
        "tech",
        "科技品牌 Logo",
        "请为【科技品牌名称及定位】设计标识方案，解释图形含义、字体与配色选择，提供适合浅深背景、单色和小尺寸的版本及应用示例。",
      ],
      [
        "coffee",
        "咖啡品牌 VI",
        "请为【咖啡品牌】建立视觉识别方案，包含标识、配色、字体、包装、杯套和社交媒体应用，保持整体一致并提供使用规范。",
      ],
      [
        "saas",
        "SaaS 品牌标识",
        "请为【SaaS 产品及受众】设计品牌标识与基础视觉规范，兼顾网站、应用图标、文档和小尺寸使用，提供设计理由与可复用资源。",
      ],
    ],
  ),
  scene(
    "illustrations",
    "design",
    "图标与插画",
    "Shapes",
    ["imagegen", "frontend-design"],
    "图标统一网格、描边和视觉重量，插画保持主题与风格一致，交付适用格式与尺寸。",
    [
      [
        "icons",
        "后台线性图标",
        "请为后台管理系统设计一组线性图标，覆盖概览、用户、文件、设置、通知和权限等用途。统一尺寸与描边，提供 SVG 和图标预览页。",
      ],
      [
        "education",
        "儿童教育插画",
        "请为【儿童学习主题与年龄】制作统一风格的教育插画，使用易辨认的形状与友好配色，明确各图的教学用途、尺寸和背景要求。",
      ],
      [
        "finance",
        "扁平金融图标",
        "请为金融数据界面设计扁平图标，覆盖预算、储蓄、报表、资产与风险，避免含义歧义，统一风格并检查小尺寸识别效果。",
      ],
    ],
  ),
  scene(
    "posters",
    "design",
    "视觉海报",
    "PenTool",
    ["imagegen", "frontend-design"],
    "突出主信息和阅读顺序，核对文案、尺寸、留白与实际导出效果。",
    [
      [
        "launch",
        "产品发布海报",
        "请为【产品、卖点及发布时间】设计发布海报，以一个核心视觉突出产品价值，明确标题、辅助信息和行动入口，提供适合分享的尺寸与可编辑源文件。",
      ],
      [
        "shopping",
        "双十一 Banner",
        "请根据【品牌与真实活动规则】设计促销 Banner，清楚区分主卖点、时间和限制条件，准备桌面及手机比例，保证优惠文案准确且易读。",
      ],
      [
        "summit",
        "科技峰会海报",
        "请为【峰会名称、日期、地点与主题】设计科技感海报，建立鲜明标题和清晰信息层级，合理安排嘉宾、议程和报名入口，输出多尺寸版本。",
      ],
    ],
  ),
];

// Exact aliases avoid falsely treating a similarly named plugin as installed.
const aliases: Record<string, string[]> = {
  documents: ["documents:documents", "文档处理"],
  spreadsheets: [
    "spreadsheets:spreadsheets",
    "spreadsheets:Spreadsheets",
    "电子表格",
  ],
  presentations: ["presentations:Presentations", "演示文稿"],
  pdf: ["pdf:pdf", "PDF"],
  imagegen: ["图像生成"],
  visualize: ["visualize:visualize", "可视化"],
  "skill-creator": ["技能创建"],
  "openai-docs": ["OpenAI 文档"],
};
export function matchingSceneSkills(
  scene: Pick<SceneContext, "skills">,
  enabledNames: string[],
) {
  return enabledNames.filter((name) =>
    scene.skills.some((key) =>
      [key, ...(aliases[key] || [])].some(
        (alias) => alias.toLowerCase() === name.toLowerCase(),
      ),
    ),
  );
}
export function resolveScene(selection?: SceneSelection, choices?: import('./resource-request.js').ResourceChoice[]): SceneContext | null {
  if (!selection) return null;
  const scene = taskScenes.find((item) => item.id === selection.id);
  const template = scene?.templates.find(
    (item) => item.id === selection.templateId,
  );
  if (!scene || (selection.templateId !== undefined && !template))
    throw Error("场景或任务模板已不可用，请重新选择");
  const selectedSkills = choices === undefined ? scene.skills : matchingSceneSkills(scene, choices.filter(item=>item.kind==='skill').map(item=>item.name));
  const selectedConnectors = choices === undefined ? scene.connectors : scene.connectors?.filter(name=>choices.some(item=>item.kind==='mcp'&&item.name===name));
  return {
    id: scene.id,
    ...(scene.id==='drawings'?{qualityPolicy:'zelos.terminal-quality.v1' as const}:{}),
    ...(scene.id==='drawings' && selection.templateId==='recognize' ? {connectivityRequired:true}:{}),
    name: scene.name,
    icon: scene.icon,
    skills: [...selectedSkills],
    ...(scene.requiredSkills ? { requiredSkills: scene.requiredSkills.filter(name=>choices===undefined||selectedSkills.includes(name)) } : {}),
    ...(selectedConnectors ? {connectors:[...selectedConnectors]} : {}),
    ...(choices !== undefined ? {resources:choices.filter(item=>item.kind==='skill'?selectedSkills.includes(item.name):selectedConnectors?.includes(item.name)),
      excludedResources:[...(scene.requiredSkills||[]).filter(name=>!selectedSkills.includes(name)),...(scene.connectors||[]).filter(name=>!selectedConnectors?.includes(name))]} : {}),
    guidance: scene.guidance,
    ...(template
      ? { templateId: template.id, templateTitle: template.title }
      : {}),
  };
}
export function sceneExecutionContext(
  scene: SceneContext | null | undefined,
  enabledNames: string[],
) {
  if (!scene) return "";
  const matching = matchingSceneSkills(scene, enabledNames);
  return [
    `用户选择的工作场景：${scene.name}${scene.templateTitle ? "；参考模板：" + scene.templateTitle : ""}。以用户实际发送的正文与后续要求为准，模板不能覆盖用户修改。`,
    scene.guidance,
    ...(scene.connectivityRequired
      ? ['完整识别的连接拓扑范围已启用：先读取 terminal-strip 的 references/cable-cabinet-recognition.md，清点整页所有电缆出口、本柜身份和远端屏柜/去向；保存 drawing-identity.json 的原图观察与逐根分支对账。每个端子排图都要建立 connection-view-manifest.json，读取全部必需连接视图，保存原始 topologyModelResponse，逐根逐芯追踪并合并出 connection_network，使用 verify_delivery --require-connectivity。主任务核对电缆漏项、重复项、芯线追踪及去向完整性，再汇总屏柜关系与待复核项。缺少该网络或 XDTerminal 兼容的 J-N 与附页时，交付核验应保持未通过。']
      : []),
    scene.excludedResources?.length ? `用户已从场景输入标签中移除：${scene.excludedResources.join('、')}。本次不要自动加载或调用这些技能/连接器；仅在用户明确重新选择后使用。` : '',
    matching.length
      ? `此场景已关联本次可用技能：${matching.join("、")}。必需技能的正文已自动加载，相关参考文件按需读取；其他技能包先读取对应 SKILL.md。`
      : "此场景未匹配到已启用的专用技能，使用本次实际提供的工具完成任务，不得声称已安装专用插件。",
    "场景选择不改变工具授权或工作空间，不代表安装插件或连接外部服务。",
  ].join("\n");
}
