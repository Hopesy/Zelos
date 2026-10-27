import { z } from 'zod';
export const resourceChoicesSchema = z.array(z.object({
  kind: z.enum(['skill', 'mcp']), id: z.string().min(1).max(200), name: z.string().min(1).max(200),
}).strict()).max(30);
export type ResourceChoice = z.infer<typeof resourceChoicesSchema>[number];
export function resourceRequest(prompt: string, choices: ResourceChoice[] = []) {
  if (!choices.length) return prompt;
  const skills = choices.filter(item => item.kind === 'skill').map(item => item.name);
  const connectors = choices.filter(item => item.kind === 'mcp').map(item => item.name);
  return `${prompt}\n\n以下指定仅对本条消息生效，后续消息不继承。\n${[
    skills.length ? `本次使用技能：${skills.join('、')}。请先阅读对应技能的完整说明。` : '',
    connectors.length ? `本次使用 MCP：${connectors.join('、')}。请通过这些连接器的工具处理任务。` : '',
  ].filter(Boolean).join('\n')}`;
}
