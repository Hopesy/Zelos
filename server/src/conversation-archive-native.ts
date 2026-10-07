import { BadRequestException } from '@nestjs/common';
import { createAgentSession, createExtensionRuntime, createAgentSessionRuntime, CURRENT_SESSION_VERSION, migrateSessionEntries,
  SessionManager, SettingsManager, type FileEntry, type ResourceLoader, type AgentSessionRuntime } from '@earendil-works/pi-coding-agent';
import { createModelRuntime } from './model-runtime.js';
import type { ModelConfig } from './models.js';
import { redactDiagnosticText } from './agent-observation.js';

export function exportArchiveEntries(entries: FileEntry[], secrets: string[], html: boolean) {
  const clean = (value: any): any => {
    if (typeof value === 'string') return redactDiagnosticText(value, secrets);
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(clean);
    // Native signatures and encoded media must survive a JSONL round trip.
    if (value.type === 'image') return { ...value };
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
      if (/signature/i.test(key)) return html ? [] : [[key, item]];
      if (html && value.type === 'thinking' && value.redacted && key === 'thinking') return [[key, '']];
      if (key === 'blob' && typeof value.uri === 'string') return [[key, item]];
      return [[key, /^(?:api[_-]?key|password|authorization|secret|access[_-]?token|cookie)$/i.test(key) ? '[REDACTED]' : clean(item)]];
    }));
  };
  const copied: FileEntry[] = clean(entries);
  if (!html) return copied;
  // Pi HTML indexes calls globally. Scope repeated provider IDs to their entry
  // in this export-only copy, so different turns/branches retain their results.
  const calls = new Map<string, Map<string, string>>(), byId = new Map(copied.filter(entry => entry.type !== 'session').map(entry => [entry.id, entry]));
  for (const entry of copied) if (entry.type === 'message' && entry.message.role === 'assistant') {
    const ids = new Map<string, string>();
    entry.message.content.forEach((part, index) => { if (part.type === 'toolCall') { const key = `export-${entry.id}-${index}`; ids.set(part.id, key); part.id = key; } });
    calls.set(entry.id, ids);
  }
  for (const entry of copied) if (entry.type === 'message' && entry.message.role === 'toolResult') {
    let parent = entry.parentId ? byId.get(entry.parentId) : undefined;
    while (parent) { const call = calls.get(parent.id)?.get(entry.message.toolCallId); if (call) { entry.message.toolCallId = call; break; } parent = parent.parentId ? byId.get(parent.parentId) : undefined; }
  }
  return copied;
}

const resources: ResourceLoader = {
  getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
  getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
  getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
  getSystemPrompt: () => '', getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [],
  getAppendSystemPromptSources: () => [], extendResources: () => {}, reload: async () => {},
};

/** An archive operation cannot discover plugins, read the imported cwd, call a
 * provider or execute a tool. The normal host reacquires these on the next turn. */
export async function archiveRuntime(directory: string, model: ModelConfig, manager = SessionManager.create(directory, directory)): Promise<AgentSessionRuntime> {
  const configured: ModelConfig = { ...model, model: model.model || 'archive', accountProvider: undefined,
    apiKey: '', modelCatalogPath: undefined, credentials: {
      read: async () => undefined, list: async () => [], delete: async () => {},
      modify: async (_provider, change) => change(undefined),
    } };
  // Import may hold the owner transaction; account availability checks use a
  // separate database connection. Archives never need model authentication.
  const modelRuntime = await createModelRuntime(configured, directory, configured.options?.maxOutputTokens || 4096,undefined,false);
  const settingsManager = SettingsManager.inMemory({ cacheWarming: 'off', compaction: { enabled: false } });
  return createAgentSessionRuntime(async options => {
    const services = { cwd: options.cwd, agentDir: directory, modelRuntime, settingsManager, resourceLoader: resources, diagnostics: [] };
    const result = await createAgentSession({ ...services, sessionManager: options.sessionManager, model: modelRuntime.getModel('zelos', configured.model)!,
      thinkingLevel: 'off', noTools: 'all', tools: [] });
    return { ...result, services, diagnostics: [] };
  }, { cwd: directory, agentDir: directory, sessionManager: manager });
}

/** Reject malformed lines before Pi's permissive parser can silently omit them.
 * Parent references must point backward, as in Pi's append-only transcript. */
export function parseArchive(bytes: Buffer | FileEntry[]): FileEntry[] {
  try {
    const entries = Array.isArray(bytes) ? bytes : (()=>{
      const result:any[]=[];let offset=0;
      while(offset<bytes.length){const newline=bytes.indexOf(10,offset),end=newline<0?bytes.length:newline;const line=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(offset,end)).replace(/^\uFEFF/,'');if(line.trim())result.push(JSON.parse(line));offset=end+1;}
      return result;
    })();
    const header = entries[0];
    if (!header || header.type !== 'session' || !Number.isInteger(header.version ?? 1) || (header.version ?? 1) < 1 || header.version > CURRENT_SESSION_VERSION || typeof header.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(header.id)) throw Error('会话头或版本无效');
    if (entries.slice(1).some(entry => !entry || typeof entry !== 'object' || entry.type === 'session')) throw Error('会话只能有一个文件头');
    migrateSessionEntries(entries);
    const ids = new Set<string>();
    const text = (value: unknown) => typeof value === 'string';
    const content = (value: any) => typeof value === 'string' || Array.isArray(value) && value.every(part => part && typeof part === 'object' && (
      part.type === 'text' ? text(part.text) : part.type === 'thinking' ? text(part.thinking) || part.redacted === true
      : part.type === 'image' ? text(part.data) && text(part.mimeType) && /^[A-Za-z0-9+/]*={0,2}$/.test(part.data)
      : part.type === 'toolCall' ? text(part.id) && text(part.name) && part.arguments !== null && typeof part.arguments === 'object' : false));
    const validMessage = (message: any) => message && typeof message === 'object' && Number.isFinite(message.timestamp) && (
      message.role === 'bashExecution' ? text(message.command) && text(message.output)
      : ['branchSummary', 'compactionSummary'].includes(message.role) ? text(message.summary)
      : ['user', 'assistant', 'system', 'toolResult', 'custom'].includes(message.role) && content(message.content)
        && (message.role !== 'assistant' || Array.isArray(message.content) && ['stop', 'length', 'toolUse', 'error', 'aborted'].includes(message.stopReason) && message.usage && typeof message.usage === 'object')
        && (message.role !== 'toolResult' || text(message.toolCallId) && text(message.toolName)));
    for (const entry of entries.slice(1)) {
      if (!text(entry.id) || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.id) || ids.has(entry.id) || entry.parentId !== null && !ids.has(entry.parentId) || !Number.isFinite(Date.parse(entry.timestamp))) throw Error('节点标识、时间或祖先关系无效');
      const valid = entry.type === 'message' ? validMessage(entry.message)
        : ['compaction', 'branch_summary'].includes(entry.type) ? text(entry.summary)
        : entry.type === 'model_change' ? text(entry.modelId) && text(entry.provider)
        : entry.type === 'thinking_level_change' ? text(entry.thinkingLevel)
        : entry.type === 'custom_message' ? text(entry.customType) && typeof entry.display === 'boolean' && content(entry.content)
        : entry.type === 'custom' ? text(entry.customType)
        : entry.type === 'label' ? text(entry.targetId) && (entry.label === undefined || text(entry.label))
        : entry.type === 'session_info' ? entry.name === undefined || text(entry.name)
        : entry.type === 'usage' ? text(entry.kind) && text(entry.provider) && text(entry.model) && entry.usage && typeof entry.usage === 'object'
        : entry.type === 'context_edit' ? ids.has(entry.targetId) && (entry.replacement === null || content(entry.replacement?.content)) : false;
      if (!valid) throw Error(`节点内容无效：${entry.type}`);
      if (entry.type === 'compaction' && !ids.has(entry.firstKeptEntryId)) throw Error('压缩记录缺少保留起点');
      ids.add(entry.id);
    }
    return entries;
  } catch (error) { throw new BadRequestException(`无法导入 Pi 会话：${(error as Error).message.slice(0, 180)}`); }
}
