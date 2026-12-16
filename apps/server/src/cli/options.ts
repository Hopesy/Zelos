import { parseArgs } from 'node:util';
import { z } from 'zod';
import { modelOptionsSchema } from '../agent-policy.js';

export const help = `Zelos CLI — 在本机项目中运行 Agent

用法：zelos exec [选项] [提示词 | -]
      zelos acp --stdio [--home <目录>] [--config <JSON> --profile <名称>]
      zelos resume <会话 ID> [选项] [后续提示词 | -]
      zelos status <会话 ID> [--json]
      zelos init
      zelos configure --provider <协议> --base-url <地址> --model <模型> --api-key-stdin
      zelos configure --sync
      zelos configuration --model <模型> [--provider <协议>]
      zelos configure --server <服务地址> | --show
      zelos login --email <邮箱> --password-stdin
      zelos storage inspect | status | prepare | migrate | backup | gc [--home <目录>] [--dry-run]
      zelos storage status --account <账号ID> [--home <目录>]
      zelos storage gc --online [--home <目录>] [--dry-run] [--max-entries 256]
        inspect: [--kind home|development] [--max-entries 200000] [--max-depth 64] [--timeout-ms 15000]
      zelos storage prepare --from <能力清单.capability.json> [--home <目录>]

  -C, --cwd <目录>                 工作目录（默认当前目录）
  --skill <目录或 SKILL.md>        加载现有技能，可重复
  -i, --image <文件>               附加图片，可重复
  --config <JSON> --profile <名称>  供应商配置文件及配置名称
  --observation-schema <JSON>      直接观察附图并返回结构化结果，复用 A2A 观察模式
  --model <ID> --child-model <ID>  主、子 Agent 模型
  --thinking <low|medium|high|xhigh|max>
  --max-output-tokens <256–65536>  当前会话的单次模型输出容量
  --permission-mode <default|full|plan>  默认 default
  --json                          输出 JSONL 事件
  --output-format <text|jsonl|stream-json>
  -o, --output-last-message <文件> 保存最终文本
  --answer <内容>                 resume 时回答挂起的问题
  --question-id <ID>              同时有多个问题时指定答复对象
  --lock-wait <秒>                resume/status 等待会话锁，默认立即返回
  --resolve-receipt <事件 ID>      resume 时提交人工核对结论
  --outcome <applied|partially_applied|not_applied> --note <核对依据>
  --timeout <秒>                  到期取消任务（默认持续运行）
  --home <目录>                   Agent 数据目录（默认共享 ~/.zelos）
  --no-user-resources             仅加载项目及显式指定资源
  -h, --help                      显示帮助

省略提示词时从标准输入读取。会话 ID 通过 stderr 或 JSONL 返回。
退出码：0 完成，1 执行失败，2 参数/配置错误，3 等待输入，124 超时，130 中断。
`;

export function parseOptions(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    stdio: { type: 'boolean' }, cwd: { type: 'string', short: 'C' }, skill: { type: 'string', multiple: true }, image: { type: 'string', multiple: true, short: 'i' },
    config: { type: 'string' }, profile: { type: 'string' }, model: { type: 'string' }, 'child-model': { type: 'string' }, thinking: { type: 'string' },
    'max-output-tokens': { type: 'string' },
    'observation-schema': {type:'string'},
    'permission-mode': { type: 'string' }, json: { type: 'boolean' }, 'output-format': { type: 'string' },
    'output-last-message': { type: 'string', short: 'o' }, answer: { type: 'string' }, timeout: { type: 'string' },
    'question-id': {type:'string'}, 'lock-wait': {type:'string'},
    'resolve-receipt': { type: 'string' }, outcome: { type: 'string' }, note: { type: 'string' },
    home: { type: 'string' }, 'no-user-resources': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  const command = positionals.shift() || 'exec';
  if (values.help) return { ...values, command: 'help' as const, json: false, prompt: '' };
  if (!['exec', 'resume', 'status', 'acp'].includes(command)) throw Error('请选择 exec、resume、status 或 acp；使用 --help 查看用法');
  if (command === 'acp') {
    const supported = ['stdio','home','config','profile','model','child-model','thinking','max-output-tokens','skill','no-user-resources','permission-mode'];
    const unknown = Object.keys(values).find(name => !supported.includes(name));
    if (!values.stdio || positionals.length || unknown) throw Error('用法：zelos acp --stdio，工作目录和提示词由 ACP 客户端提供' + (unknown ? '，请移除 --' + unknown : ''));
  } else if (values.stdio) throw Error('--stdio 用于 acp');
  const session = command === 'resume' || command === 'status' ? z.uuid().parse(positionals.shift()) : undefined;
  if (positionals.length > 1) throw Error('请用引号包围提示词，或通过标准输入传入');
  if (values.answer !== undefined && !session) throw Error('--answer 用于 resume');
  if (values['question-id'] !== undefined) {
    if (command !== 'resume' || values.answer === undefined) throw Error('--question-id 需要配合 resume --answer');
    z.uuid().parse(values['question-id']);
  }
  if (values['lock-wait'] !== undefined && !session) throw Error('--lock-wait 用于 resume 或 status');
  if (values['resolve-receipt'] !== undefined || values.outcome !== undefined || values.note !== undefined) {
    if (command !== 'resume') throw Error('操作核对选项用于 resume');
    z.string().regex(/^[1-9][0-9]{0,18}$/).parse(values['resolve-receipt']);
    z.enum(['applied', 'partially_applied', 'not_applied']).parse(values.outcome);
    z.string().trim().min(1).max(1200).parse(values.note);
  }
  if (values.image?.length && command !== 'exec' && !positionals[0]) throw Error('恢复时附加图片需要同时提供后续提示词');
  if (command === 'status' && (positionals.length || Object.keys(values).some(key => !['home', 'json', 'output-format', 'no-user-resources','lock-wait'].includes(key)))) throw Error('status 接受会话 ID、--home、--lock-wait 和输出格式');
  const format = z.enum(['text', 'jsonl', 'stream-json']).optional().parse(values['output-format']);
  if (values.json && format === 'text') throw Error('--json 与 --output-format text 冲突');
  return { ...values, command: command as 'exec' | 'resume' | 'status' | 'acp', session, prompt: positionals[0],
    json: values.json || format === 'jsonl' || format === 'stream-json',
    permission: z.enum(['default', 'full', 'plan']).optional().parse(values['permission-mode']),
    thinking: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional().parse(values.thinking),
    maxOutputTokens: values['max-output-tokens'] === undefined ? undefined : z.coerce.number().int().min(256).max(65536).parse(values['max-output-tokens']),
    timeoutSeconds: values.timeout === undefined ? undefined : z.coerce.number().int().min(1).max(604800).parse(values.timeout),
    lockWaitSeconds: values['lock-wait'] === undefined ? 0 : z.coerce.number().int().min(0).max(300).parse(values['lock-wait']),
  };
}
export type Options = Exclude<ReturnType<typeof parseOptions>, { command: 'help' }>;

export const profileSchema = z.object({
  provider: z.enum(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']),
  baseUrl: z.url(), model: z.string().min(1), modelIds: z.array(z.string().min(1)).optional(),
  apiKeyEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(), apiKeyFile: z.string().min(1).optional(), childModel: z.string().min(1).optional(),
  credentials: z.literal('native').optional(),
  vision: z.boolean().optional(),
  options: modelOptionsSchema.optional(),
  headers: z.record(z.string(), z.string()).optional(),
}).strict().refine(value => [value.apiKeyEnv,value.apiKeyFile,value.credentials].filter(Boolean).length===1, '请选择 apiKeyEnv、apiKeyFile 或 credentials: native 其中一项');
export const configSchema = z.object({ defaultProfile: z.string().optional(), profiles: z.record(z.string(), profileSchema) }).strict();
export const nativeConfigurationSchema=z.object({
  version:z.literal(1),source:z.string(),profile:z.string(),digest:z.string().regex(/^[a-f0-9]{64}$/),
  value:profileSchema,
}).strict();
export type NativeConfiguration=z.infer<typeof nativeConfigurationSchema>;
export const sessionSchema = z.object({
  version: z.literal(1), id: z.uuid(), ownerId: z.uuid(), deviceId: z.uuid(), workspaceId: z.uuid(), taskId: z.uuid().optional(),
  cwd: z.string(), skills: z.array(z.string()), userResources: z.boolean(), config: z.string().optional(), profile: z.string().optional(),
  modelOverride: z.string().optional(), childModelOverride: z.string().optional(),
  nativeConfiguration: nativeConfigurationSchema.optional(),
  maxOutputTokensOverride: z.number().int().min(256).max(65536).optional(),
  cursor: z.number().int().nonnegative().default(0), created: z.string(),
}).strict();
export type CliSession = z.infer<typeof sessionSchema>;
