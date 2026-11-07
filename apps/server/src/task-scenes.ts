import {readSceneLibrary} from './scene-contributions.mjs';
import {sceneDefinitions} from './scene-contributions.mjs';
import {createHash} from 'node:crypto';
// Original Zelos task briefs, organized using the researched WorkBuddy scene taxonomy.
// The catalog is served by the API so display and execution use the same scene IDs.
export type SceneMode = "office" | "code" | "design";
export interface SceneTemplate {
  id: string;
  title: string;
  prompt: string;
}
export interface TaskScene {
  projectDelivery?: Omit<import('./caller-delivery-contract.js').ResolvedDeliveryContract,'sources'>;
  deliveryTemplates?: string[];
  workflow?:import('./scene-workflow.js').SceneWorkflow;
  id: string;
  mode: SceneMode;
  name: string;
  icon: string;
  skills: string[];
  requiredSkills?: string[];
  connectors?: string[];
  guidance: string;
  templates: SceneTemplate[];
  qualityPolicy?: 'zelos.terminal-quality.v1';
  connectivityTemplates?: string[];
  provider?: { packageId:string; revision:string; sceneId:string; name:string; version?:string; checksum:string };
}
export interface SceneSelection {
  id: string;
  templateId?: string;
}
export interface SceneContext {
  projectDelivery?: TaskScene['projectDelivery'];
  workflow?:import('./scene-workflow.js').SceneWorkflow;
  provider?: TaskScene['provider'];
  definition?: TaskScene;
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
export const taskScenes: TaskScene[] = readSceneLibrary();

export async function availableTaskScenes(db:{rows:(sql:string,args:any[])=>Promise<any[]>},owner?:string):Promise<TaskScene[]> {
  if(!owner)return taskScenes;
  const packages=await db.rows("SELECT id,revision,source,metadata FROM pi_packages WHERE owner_id=$1 AND scope='account' AND enabled=true AND NOT COALESCE((metadata->>'restoreRequired')::boolean,false) ORDER BY created",[owner]);
  const contributed=packages.flatMap(pkg=>sceneDefinitions.parse(pkg.metadata?.contributions?.scenes||[]).map(scene=>({
    ...scene,id:`${pkg.id}:${scene.id}`,provider:{packageId:pkg.id,revision:pkg.revision,sceneId:scene.id,name:pkg.metadata.contributions.name||pkg.source,
      version:pkg.metadata.contributions.version,checksum:createHash('sha256').update(JSON.stringify(scene)).digest('hex')},
  })));
  return [...taskScenes,...contributed];
}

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
export function resolveScene(selection?: SceneSelection, choices?: import('./resource-request.js').ResourceChoice[],catalog:readonly TaskScene[]=taskScenes): SceneContext | null {
  if (!selection) return null;
  const scene = catalog.find((item) => item.id === selection.id);
  const template = scene?.templates.find(
    (item) => item.id === selection.templateId,
  );
  if (!scene || (selection.templateId !== undefined && !template))
    throw Error("场景或任务模板已不可用，请重新选择");
  const selectedSkills = choices === undefined ? scene.skills : matchingSceneSkills(scene, choices.filter(item=>item.kind==='skill').map(item=>item.name));
  const selectedConnectors = choices === undefined ? scene.connectors : scene.connectors?.filter(name=>choices.some(item=>item.kind==='mcp'&&item.name===name));
  return {
    id: scene.id,
    definition: structuredClone(scene),
    ...(scene.projectDelivery&&(!scene.deliveryTemplates||scene.deliveryTemplates.includes(selection.templateId||''))?{projectDelivery:structuredClone(scene.projectDelivery)}:{}),
    ...(scene.workflow?{workflow:scene.workflow}:{}),
    ...(scene.provider?{provider:{...scene.provider}}:{}),
    ...(scene.qualityPolicy?{qualityPolicy:scene.qualityPolicy}:{}),
    ...(selection.templateId&&scene.connectivityTemplates?.includes(selection.templateId)?{connectivityRequired:true}:{}),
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
      ? ['完整识别的连接拓扑范围已启用：按本场景 Skill 和固定交付合同清点整页电缆出口、本柜身份、远端屏柜及去向，逐根逐芯追踪并保存原图证据。主任务核对电缆漏项、重复项、芯线追踪与去向完整性，汇总屏柜关系及待复核项。']
      : []),
    scene.excludedResources?.length ? `用户已从场景输入标签中移除：${scene.excludedResources.join('、')}。本次不要自动加载或调用这些技能/连接器；仅在用户明确重新选择后使用。` : '',
    matching.length
      ? `此场景已关联本次可用技能：${matching.join("、")}。必需技能的正文已自动加载，相关参考文件按需读取；其他技能包先读取对应 SKILL.md。`
      : "此场景未匹配到已启用的专用技能，使用本次实际提供的工具完成任务，不得声称已安装专用插件。",
    "场景选择不改变工具授权或工作空间，不代表安装插件或连接外部服务。",
  ].join("\n");
}
