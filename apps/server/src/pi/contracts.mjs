// One inventory shared by runtime adapters and the SDK upgrade gate.
// Prefer public exports; each entry below needs an upstream API before removal.
export const PI_COMPATIBILITY_VERSION = '1.4.0';
const functions = (...names) => Object.fromEntries(names.map(name => [name, 'function']));
export const piInternalContracts = Object.freeze(Object.fromEntries(Object.entries({
  extensions: { path: 'core/extensions/loader.js', exports: functions('loadExtensions'), reason: 'Load approved extensions in an isolated worker.' },
  httpDispatcher: { path: 'core/http-dispatcher.js', exports: functions('configureHttpDispatcher'), reason: 'Apply enterprise worker proxy idle timeouts.' },
  outputGuard: { path: 'core/output-guard.js', exports: functions('takeOverStdout'), reason: 'Reserve worker stdout for the RPC protocol.' },
  promptTemplates: { path: 'core/prompt-templates.js', exports: functions('loadPromptTemplates', 'expandPromptTemplate'), reason: 'Retain native prompt parsing in scoped resource loading.' },
  cacheStats: { path: 'core/cache-stats.js', exports: { ...functions('computeCacheWaste', 'detectCacheMiss'), CACHE_TTL_MS: 'number' }, reason: 'Project native cache diagnostics.' },
  mcpServers: { path: 'core/mcp-servers.js', exports: functions('getMcpToolExposure', 'validateMcpServerConfig'), reason: 'Use native ordered MCP exposure rules.' },
  compaction: { path: 'core/compaction/compaction.js', exports: functions('prepareCompaction', 'estimateProjectedContextTokens'), reason: 'Preview native compaction and projected context usage.' },
  toolPaths: { path: 'core/tools/path-utils.js', exports: functions('resolveToCwd'), reason: 'Resolve tool paths with native execution-OS semantics.' },
  imageMime: { path: 'utils/mime.js', exports: functions('detectSupportedImageMimeType'), reason: 'Detect image buffers read through the scoped filesystem.' },
  toolManager: { path: 'utils/tools-manager.js', exports: functions('ensureTool'), reason: 'Locate the native fd binary for Windows glob adaptation.' },
  resourcePaths: { path: 'utils/paths.js', exports: functions('resolvePath'), reason: 'Resolve configured resources with explicit user-home scope.' },
  shell: { path: 'core/tools/bash.js', exports: functions('createLocalShellOperations'), reason: 'Use stdin transport for long Windows Git Bash commands.' },
  modelScope: { path: 'core/model-resolver.js', exports: functions('resolveModelScopeFromModels'), reason: 'Retain native model-pattern and thinking-level resolution.' },
  modelsStore: { path: 'core/models-store.js', exports: functions('FileModelsStore', 'InMemoryCodingAgentModelsStore'), reason: 'Use native stores with explicit account-scoped persistence.' },
  providerComposer: { path: 'core/provider-composer.js', exports: functions('composeModelProvider', 'validateExtensionProvider'), reason: 'Compose extension providers inside the plugin worker.' },
  modelConfig: { path: 'core/model-config.js', exports: functions('ModelConfig'), reason: 'Supply an explicit empty config to worker providers.' },
  llamaClient: { path: 'extensions/llama/client.js', exports: functions('LlamaClient', 'normalizeLlamaServerUrl'), reason: 'Reuse the native llama service client.' },
  huggingFace: { path: 'extensions/llama/huggingface.js', exports: functions('HuggingFaceClient'), reason: 'Reuse native model download discovery.' },
  llamaProvider: { path: 'extensions/llama/provider.js', exports: functions('createLlamaProvider'), reason: 'Reuse the native llama provider.' },
}).map(([id, contract]) => [id, Object.freeze({ ...contract, exports: Object.freeze(contract.exports) })])));

export const piMemberContracts = Object.freeze({
  pendingInputs: Object.freeze({ _pendingNextTurnMessages: 'array' }),
  maintenance: Object.freeze({ _refreshFinalizedContext: 'function' }),
  nestedTools: Object.freeze({ _executeNestedToolCall: 'function' }),
  pluginEntries: Object.freeze({ _appendEntry: 'function', _buildIndex: 'function' }),
});

export function assertPiVersion(actual) {
  if (actual !== PI_COMPATIBILITY_VERSION) throw Error(`Pi 兼容层需要重新验证：${actual} / ${PI_COMPATIBILITY_VERSION}`);
}

export function assertPiShape(label, value, members) {
  for (const [name, type] of Object.entries(members)) {
    const member = value?.[name];
    if (type === 'array' ? !Array.isArray(member) : typeof member !== type || (type === 'number' && !Number.isFinite(member))) {
      throw Error(`Pi 适配接口已变化：${label}:${name} (需要 ${type})`);
    }
  }
}

export function assertPiMembers(id, value) {
  if (!Object.hasOwn(piMemberContracts, id)) throw Error(`未知 Pi 成员合同：${id}`);
  assertPiShape(id, value, piMemberContracts[id]);
}
