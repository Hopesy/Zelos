import source from "./chatgpt-source.json";
export const catalogDate = source.syncedAt;
export interface SkillCatalogItem {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  category: string;
  sourceName: string;
}
// Metadata from the skills available in the user's ChatGPT session. Skill files
// and host-specific tools are imported separately; directory entries are not installations.
export const skillCatalog: SkillCatalogItem[] = [
  {
    id: "documents",
    name: "文档处理",
    sourceName: "documents:documents",
    icon: "FileText",
    color: "#5885b1",
    category: "办公",
    description: "创建、编辑和审阅 Word 文档，检查排版并输出可交付的文件。",
  },
  {
    id: "spreadsheets",
    name: "电子表格",
    sourceName: "spreadsheets:spreadsheets",
    icon: "Table",
    color: "#559578",
    category: "办公",
    description: "处理 Excel 和 CSV，编写公式、分析数据并制作图表。",
  },
  {
    id: "presentations",
    name: "演示文稿",
    sourceName: "presentations:Presentations",
    icon: "Presentation",
    color: "#b68058",
    category: "办公",
    description: "从内容大纲到幻灯片，创建、修改和检查演示文稿。",
  },
  {
    id: "pdf",
    name: "PDF",
    sourceName: "pdf:pdf",
    icon: "Files",
    color: "#b86b68",
    category: "办公",
    description: "读取和创建 PDF，提取内容并检查页面渲染效果。",
  },
  {
    id: "imagegen",
    name: "图像生成",
    sourceName: "imagegen",
    icon: "Image",
    color: "#a076af",
    category: "创作",
    description: "根据描述生成图像，编辑参考图片，制作插画与视觉素材。",
  },
  {
    id: "visualize",
    name: "可视化",
    sourceName: "visualize:visualize",
    icon: "ChartNoAxesCombined",
    color: "#5a9a9a",
    category: "创作",
    description: "用图表、示意图和交互页面展示信息、比较方案与解释过程。",
  },
  {
    id: "skill-creator",
    name: "技能创建",
    sourceName: "skill-creator",
    icon: "WandSparkles",
    color: "#ad9751",
    category: "开发",
    description: "把常用工作流程整理成技能，编写指令并组织参考资料。",
  },
  {
    id: "openai-docs",
    name: "OpenAI 文档",
    sourceName: "openai-docs",
    icon: "BookOpen",
    color: "#708197",
    category: "开发",
    description: "查询 OpenAI 官方文档，支持模型、API 和应用集成开发。",
  },
  {
    id: "computer-use",
    name: "计算机操作",
    sourceName: "computer-use:computer-use",
    icon: "Monitor",
    color: "#7a81ad",
    category: "效率",
    description: "通过界面执行桌面操作，需要相应的计算机控制工具支持。",
  },
];
export interface ConnectorCatalogItem {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  category: string;
  endpoint?: string;
  docs: string;
  setup: string;
}
const details: Record<string, Omit<ConnectorCatalogItem, "id" | "name">> = {
  GitHub: {
    description: "查看代码仓库、议题与合并请求，协助代码审查和开发工作。",
    icon: "GitBranch",
    color: "#7c7c7c",
    category: "开发",
    endpoint: "https://api.githubcopilot.com/mcp/",
    docs: "https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/mcp",
    setup: "填写自己的 GitHub 访问令牌请求头，保存后测试连接。",
  },
  "Google Drive": {
    description: "在云端文档、表格和演示文稿中查找资料、整理工作内容。",
    icon: "Folder",
    color: "#698e76",
    category: "办公",
    docs: "https://chatgpt.com/plugins",
    setup:
      "ChatGPT 内的连接授权不能直接迁移。使用支持 MCP 的服务地址，在 Zelos 中单独配置。",
  },
  Notion: {
    description: "围绕知识库进行资料整理、研究归纳和项目计划。",
    icon: "BookOpen",
    color: "#777777",
    category: "办公",
    docs: "https://chatgpt.com/plugins",
    setup:
      "需要适用于 Zelos 的 MCP 地址和授权信息；当前不支持直接复用 ChatGPT 的 OAuth 连接。",
  },
  Slack: {
    description: "查找团队讨论、整理沟通内容，跟进协作事项。",
    icon: "MessagesSquare",
    color: "#9a6a90",
    category: "协作",
    docs: "https://chatgpt.com/plugins",
    setup: "请使用你有权访问的 Slack MCP 服务，在 Zelos 中配置连接与凭据。",
  },
  Linear: {
    description: "查找和管理问题、项目及计划，整理需求和工作进展。",
    icon: "CheckSquare",
    color: "#7878ba",
    category: "协作",
    docs: "https://chatgpt.com/plugins",
    setup: "请使用适用于你的工作空间的 MCP 服务地址与授权信息。",
  },
  Context7: {
    description: "检索软件库的最新文档与代码示例，让开发有据可查。",
    icon: "Code2",
    color: "#609880",
    category: "开发",
    endpoint: "https://mcp.context7.com/mcp",
    docs: "https://context7.com/docs/resources/all-clients",
    setup: "已提供官方 MCP 地址。如需 API Key，请按服务文档填写请求头。",
  },
  "Hugging Face": {
    description: "探索模型、数据集、Spaces 和研究资料。",
    icon: "Bot",
    color: "#b79353",
    category: "开发",
    endpoint: "https://hf.co/mcp",
    docs: "https://huggingface.co/docs/chat-ui/configuration/mcp-tools",
    setup: "已提供官方 MCP 地址。需要账号权限的操作应使用你自己的访问令牌。",
  },
  "OpenAI Developers": {
    description: "检索 OpenAI 开发文档，查阅 API 和应用构建指南。",
    icon: "BookOpen",
    color: "#688a81",
    category: "开发",
    endpoint: "https://developers.openai.com/mcp",
    docs: "https://developers.openai.com/learn/docs-mcp",
    setup: "连接官方文档 MCP 服务，测试通过后可启用文档检索工具。",
  },
};
export const connectorCatalog: ConnectorCatalogItem[] = source.connectors.map(
  (item) => ({
    id: item.id,
    name: item.displayName,
    ...details[item.displayName]!,
  }),
);
export function matchesCatalog(query: string, ...values: string[]) {
  return values.join(" ").toLowerCase().includes(query.trim().toLowerCase());
}
