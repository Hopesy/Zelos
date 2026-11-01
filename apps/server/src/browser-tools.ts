import { Type } from 'typebox';
import { z } from 'zod';

export const browserActions = ['list','open','navigate','observe','screenshot','click','fill','key','scroll','evaluate','console','upload','downloads','save_download','close'] as const;
export const browserReadActions = new Set(['list','observe','screenshot','console','downloads']);
export function browserPermission(args: any) { return browserReadActions.has(args?.action) ? 'observe' : ['upload','save_download'].includes(args?.action) ? 'files' : args?.action === 'evaluate' ? 'script' : 'interact'; }
export const browserArguments = z.object({
  action: z.enum(browserActions), pageId: z.uuid().optional(), profile: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional(),
  url: z.string().max(8192).optional(), target: z.string().regex(/^e\d{1,4}$/).optional(), observation: z.uuid().optional(),
  text: z.string().max(20000).optional(), expression: z.string().max(20000).optional(),
  key: z.enum(['Enter','Tab','Escape','Backspace','ArrowDown','ArrowUp']).optional(), delta: z.number().min(-8000).max(8000).optional(),
  path: z.string().min(1).max(240).optional(), downloadId: z.uuid().optional(),
}).strict().superRefine((value, ctx) => {
  const required: Record<string,string[]> = { navigate:['url'], click:['target','observation'], fill:['target','text','observation'], key:['key','observation'], scroll:['delta','observation'], evaluate:['expression','observation'], upload:['target','path','observation'], save_download:['downloadId'] };
  for (const key of required[value.action] || []) if ((value as any)[key] === undefined) ctx.addIssue({ code:'custom', message:`${value.action} 需要 ${key}`, path:[key] });
});
export const browserToolDefinition = {
  name:'browser', label:'使用任务浏览器',
  description:'操作本任务持有的桌面 Chromium 页面。先 list 或 open({url})，再 observe 取得元素 eN 和 observation；click/fill/key/scroll/upload/evaluate 使用该次观察。页面在侧栏隐藏、切换任务或界面刷新后保留。每次动作后重新观察。用户接管期间等待交还。优先文本观察，按需 screenshot；下载先 downloads，再 save_download 登记到任务成果。profile 指定账号内独立登录资料。页面配额满时 list 并关闭已完成页面。超时先核对状态。',
  parameters: Type.Object({ action:Type.Union(browserActions.map(value=>Type.Literal(value))), pageId:Type.Optional(Type.String({format:'uuid'})),
    profile:Type.Optional(Type.String({pattern:'^[a-zA-Z0-9_-]{1,64}$'})), url:Type.Optional(Type.String({maxLength:8192})),
    target:Type.Optional(Type.String()), observation:Type.Optional(Type.String({format:'uuid'})), text:Type.Optional(Type.String({maxLength:20000})),
    expression:Type.Optional(Type.String({maxLength:20000})), key:Type.Optional(Type.Union(['Enter','Tab','Escape','Backspace','ArrowDown','ArrowUp'].map(value=>Type.Literal(value)))),
    delta:Type.Optional(Type.Number({minimum:-8000,maximum:8000})), path:Type.Optional(Type.String({maxLength:240})), downloadId:Type.Optional(Type.String({format:'uuid'})),
  }, {additionalProperties:false}),
};
export type BrowserExecute = (request: { taskId:string;workspaceId:string;runId:string;args:Record<string,any> }, signal:AbortSignal) => Promise<any>;
