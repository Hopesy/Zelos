export interface WorkScene {
  id: string;
  name: string;
  icon: string;
  color: string;
  description: string;
  deliverables: string[];
  instructions: string;
  examples: string[];
}
export const workScenes: WorkScene[] = [
  {
    id: "development",
    name: "代码开发",
    icon: "Code2",
    color: "#497cab",
    description: "从需求到实现，完成代码编写、问题排查和代码审查。",
    deliverables: ["功能代码", "问题修复", "代码评审"],
    instructions:
      "先理解需求与现有项目，沿用项目约定实现改动，验证结果并说明未解决的问题。",
    examples: [
      "帮我检查这个项目，找出需要修复的问题。",
      "根据我的需求实现一个功能，并验证它能正常运行。",
    ],
  },
  {
    id: "product",
    name: "产品设计",
    icon: "Palette",
    color: "#9a70a4",
    description: "梳理用户需求，设计清晰的产品流程与交互方案。",
    deliverables: ["需求文档", "页面流程", "交互原型"],
    instructions:
      "从用户目标和使用场景出发，梳理信息结构、操作流程与关键状态，形成可实施的设计方案。",
    examples: [
      "帮我把这个产品想法整理成需求和页面流程。",
      "评审当前界面，提出具体的交互改进方案。",
    ],
  },
  {
    id: "analysis",
    name: "数据分析",
    icon: "ChartNoAxesCombined",
    color: "#4a8a78",
    description: "整理表格和业务数据，发现趋势并输出可读的结论。",
    deliverables: ["数据图表", "趋势分析", "分析报告"],
    instructions:
      "先核对数据来源、口径和缺失值，再计算与分析。区分数据事实和推断，为结论提供可复核的依据。",
    examples: [
      "分析我提供的表格，找出趋势、异常和改进机会。",
      "把这些数据整理成清晰的图表和分析报告。",
    ],
  },
  {
    id: "writing",
    name: "内容创作",
    icon: "PenTool",
    color: "#ba8651",
    description: "将想法整理成文章、文案或脚本，打磨结构与表达。",
    deliverables: ["文章初稿", "品牌文案", "视频脚本"],
    instructions:
      "确认受众、用途和语气，围绕核心观点组织内容。保留用户提供的事实，避免虚构引用和经历。",
    examples: [
      "根据这些素材，写一篇结构清楚、表达自然的文章。",
      "帮我修改这份文案，使重点更突出。",
    ],
  },
  {
    id: "research",
    name: "研究整理",
    icon: "Search",
    color: "#737db4",
    description: "阅读资料、比较方案，把分散的信息整理成研究结果。",
    deliverables: ["研究简报", "方案对比", "来源清单"],
    instructions:
      "明确研究问题，优先使用可追溯的资料，比较不同来源并注明依据、时效和仍需确认的部分。",
    examples: [
      "比较这些方案的优缺点，整理成一份决策参考。",
      "阅读这些资料，提炼关键结论与待解决的问题。",
    ],
  },
  {
    id: "office",
    name: "办公协作",
    icon: "Files",
    color: "#8d8972",
    description: "整理会议、工作计划和汇报材料，让日常工作更有条理。",
    deliverables: ["会议纪要", "行动清单", "工作汇报"],
    instructions:
      "根据已有材料提取事实和行动项，明确负责人、时间与交付物；未知信息标记为待确认。",
    examples: [
      "整理这份会议记录，提取决策、行动项和待确认事项。",
      "把本周工作整理成进展、问题和下一步计划。",
    ],
  },
];
