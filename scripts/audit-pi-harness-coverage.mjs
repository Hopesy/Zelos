// Human-reviewed coverage map over the mechanically extracted Pi 1.0.2 surface.
// This is an audit index, not a test score. "mapped" includes source-reviewed
// desktop equivalents; behavior tests and known gaps live in the report.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {createHash} from 'node:crypto';
const directory = new URL('../web/qa/pi-harness-full-2026-10-06/', import.meta.url);
const inventory = JSON.parse(await readFile(new URL('inventory.json',directory),'utf8'));
const coverage = {};
function group(surface,status,reference,names) {
  const value=coverage[surface]||={};
  for(const name of names.split(/\s+/).filter(Boolean)) {
    if(value[name])throw Error(`Duplicate ${surface}.${name}`);
    value[name]={status,reference};
  }
}
const mapped=(s,r,n)=>group(s,'mapped',r,n),partial=(s,r,n)=>group(s,'partial',r,n),missing=(s,r,n)=>group(s,'missing',r,n),different=(s,r,n)=>group(s,'product-boundary',r,n);
mapped('ExtensionAPI','plugin-worker/plugin-bridge; existing parity regressions','registerCommand appendEntry setSessionName getSessionName setLabel getActiveTools getAllTools setActiveTools getCommands getThinkingLevel setThinkingLevel');
partial('ExtensionAPI','A1–A5, B1–B5, C1–C3, D1–D3, E1–E4','on registerTool registerFlag getFlag registerMessageRenderer registerMarkdownTransformer registerEntryRenderer registerToolRenderer sendMessage sendUserMessage exec getSettings setModel getMcpServers events');
missing('ExtensionAPI','B2/B3/C3','registerProvider unregisterProvider registerMcpServer unregisterMcpServer registerVirtualModel unregisterVirtualModel');
different('ExtensionAPI','D2: desktop keybinding contract not implemented','registerShortcut');
mapped('ExtensionUIContext','agent-extension-ui and editor host; existing portable UI tests','select confirm input notify setStatus setWorkingMessage pasteToEditor setEditorText getEditorText editor');
partial('ExtensionUIContext','D2: text-only widgets, no browser renderer protocol','setWidget');
missing('ExtensionUIContext','D1/D2: worker rejection, missing methods or host no-ops','addAutocompleteProvider setWorkingVisible setWorkingIndicator setHiddenThinkingLabel setTitle getToolsExpanded setToolsExpanded');
different('ExtensionUIContext','D2: terminal factories and terminal themes need desktop counterparts','onTerminalInput setFooter setHeader custom setEditorComponent getEditorComponent theme getAllThemes getTheme setTheme');
mapped('ExtensionContext','plugin-session-state and plugin bridge; lifetime caveats A1/A5','cwd sessionManager model thinkingLevel abort hasPendingMessages getContextUsage compact getSystemPrompt');
partial('ExtensionContext','A1/A5/B1/D2/F1: snapshot and host capability differences','ui hasUI modelRegistry scopedModels isIdle signal shutdown');
different('ExtensionContext','host identifies itself as rpc; project trust replaced by Zelos authorization','mode isProjectTrusted');
missing('ExtensionToolContext','A3: worker ctx.tools is absent','tools');
mapped('ExtensionToolContext','nested tool pipeline + cancellation regressions','executeTool');
mapped('ExtensionCommandContext','extension-session-actions, maintenance and reload regressions','getSystemPromptOptions waitForIdle newSession fork navigateTree switchSession reload');
mapped('ReplacedSessionContext','replacement callback regression; general background caveat A1','sendMessage sendUserMessage');
mapped('ReadonlySessionManager','native SessionManager mirror; long-session caveat A6','getCwd getSessionDir getSessionId getSessionFile getLeafId getLeafEntry getEntry getLabel getBranch buildContextEntries buildSessionProjection getHeader getEntries getTree getSessionName');
mapped('ToolDefinition','bridge manifest and native preparation hooks','name label description promptSnippet promptGuidelines parameters constrainedSampling prepareArguments outputSchema exposure namespace annotations defaultActive prepareLoadout');
partial('ToolDefinition','A2/C1/C2/D2','executionMode execute renderShell renderCall renderResult');
mapped('ModelRegistry','chat catalog snapshot only; F1 available/configured mismatch','getAvailable find');
missing('ModelRegistry','B1–B3/F2: host model broker/provider adapter required','refresh getError getAll findOfType hasConfiguredAuth getProviderAuthStatus getProvider stream streamSimple complete getModelsOfType getAvailableOfType getModelOfType classify generateImages getProviderDisplayName isUsingOAuth registerProvider unregisterProvider registerVirtualModel unregisterVirtualModel getRegisteredProviderConfig getRegisteredNativeProvider getRegisteredProviderIds');
different('ModelRegistry','B1/F3: account-owned auth must stay on host; no raw credential export','getApiKeyAndHeaders getProviderAuth getApiKeyForProvider');
mapped('AgentSession','native engine and existing session/input/navigation/export regressions','agent sessionManager settingsManager modelRuntime subscribe dispose refreshContext state model thinkingLevel isStreaming isIdle systemPrompt retryAttempt getActiveToolNames getCallableToolNames getAllTools getToolDefinition setActiveToolsByName isCompacting messages steeringMode followUpMode sessionFile sessionId sessionName promptTemplates prompt steer followUp clearQueue pendingMessageCount getSteeringMessages getFollowUpMessages resourceLoader abort waitForIdle setThinkingLevel cycleThinkingLevel getAvailableThinkingLevels supportsThinking setSteeringMode setFollowUpMode compact abortCompaction abortBranchSummary setAutoCompactionEnabled autoCompactionEnabled bindExtensions reload abortRetry isRetrying autoRetryEnabled setAutoRetryEnabled executeBash recordBashResult abortBash isBashRunning hasPendingBashMessages setSessionName navigateTree getUserMessagesForForking getContextUsage exportToHtml exportToJsonl getLastAssistantText createReplacedSessionContext hasExtensionHandlers extensionRunner');
partial('AgentSession','A1/F1/G1: adapter or UI gaps; native SDK methods themselves exist','sendCustomMessage sendUserMessage setModel cycleModel getSessionStats cacheWarmingStatus');
mapped('AgentSession','cache warming config/ledger implemented; status UI G1 pending','setCacheWarmingMode');
missing('AgentSession','B3/F1: host routes and scoped-model configuration absent','routedModel scopedModels setScopedModels');
different('AgentSession','Pi-specific reporting service outside Zelos scope','summarizeForBugReport');
mapped('Settings','desktop settings, conversation state and resource loader','defaultProvider defaultModel defaultThinkingLevel steeringMode followUpMode skills prompts cacheWarming');
partial('Settings','C2/D3/E2/F4: only a subset mapped','compaction branchSummary retry images packages extensions codemode markdown');
missing('Settings','C2/E3/F1/F4/G1: no persisted advanced counterpart','modelThinkingLevels transport showCacheMissNotices shellPath shellCommandPrefix npmCommand enabledModels defaultTools thinkingBudgets httpProxy httpIdleTimeoutMs websocketConnectTimeoutMs');
different('Settings','desktop UI, account storage, authorization, release and telemetry policy','lastChangelogVersion theme hideThinkingBlock externalEditor quietStartup defaultProjectTrust collapseChangelog enableInstallTelemetry enableAnalytics trackingId deviceId themes enableSkillCommands terminal doubleEscapeAction treeFilterMode editorPaddingX outputPad autocompleteMaxVisible showHardwareCursor warnings sessionDir tuiMode fullscreenExitOutput fullscreenScrollbar fullscreenCopyOnSelect fullscreenWheelScrollLines');
mapped('CompactionSettings','native compaction toggle','enabled');missing('CompactionSettings','F4: hardcoded or not mapped','reserveTokens keepRecentTokens modelOverrides');
missing('BranchSummarySettings','F4: use SDK defaults; UI separately chooses summary','reserveTokens');different('BranchSummarySettings','desktop navigation confirmation behavior','skipPrompt');
mapped('RetrySettings','agent policy','enabled maxRetries');partial('RetrySettings','F4: host fixed values','baseDelayMs maxAgentDelayMs provider');
partial('ProviderRetrySettings','F4: fixed timeout/backoff and retries=0','timeoutMs maxRetries maxRetryDelayMs');
different('ImageSettings','D3: fixed resize and model vision toggle','autoResize blockImages');
missing('ThinkingBudgetsSettings','F4: thought effort exists; numeric budgets have no config','minimal low medium high');
missing('CodemodeSettings','C6: always on; inline budget default','mode inlineBudget');
partial('extensionEvents','A1/A3/A5/C3: lifecycle/snapshot/registry semantics need alignment','session_start session_shutdown mcp_servers_change agent_before_settle turn_end');
different('extensionEvents','host authorization replaces native trust resolver','project_trust');
missing('extensionEvents','B4: filtered from worker bridge','before_provider_request before_provider_headers');
mapped('extensionEvents','native runner plus bridge; source-mapped, not every event newly E2E-tested','resources_discover session_info_changed session_before_switch session_before_fork session_before_compact session_compact session_compact_failed session_before_tree session_tree context context_with_system cache_warming_decision after_provider_response provider_stream_event before_agent_start agent_start agent_end agent_settled ui_prompt_start ui_prompt_end turn_start message_start message_update message_end tool_execution_start tool_execution_update tool_execution_end model_select thinking_level_select tool_call tool_result user_bash input');
mapped('builtInCommands','desktop command or equivalent UI action; exact spelling not required','settings model tree thinking export import copy name fork clone login logout new compact resume reload quit');
partial('builtInCommands','G1: stats exist but cache diagnostics incomplete','session');
missing('builtInCommands','F1','scoped-models');
different('builtInCommands','desktop product boundary; do not reintroduce removed pages','share bug changelog hotkeys trust');
partial('builtInExtensions','C3–C6: native extensions with custom transport/execution adapter','mcp codemode');
mapped('builtInExtensions','native tool search','tool-search');missing('builtInExtensions','F5','llama.cpp');
const expected={...inventory.surfaces,extensionEvents:inventory.extensionEvents,builtInCommands:inventory.builtInCommands,builtInExtensions:inventory.builtInExtensions};
// Reconcile the original index with implemented consumers. A source mapping
// is not a passing test; current run evidence is recorded separately below.
const reviewed={
 ExtensionAPI:['on registerTool registerFlag getFlag registerMessageRenderer registerMarkdownTransformer registerEntryRenderer registerToolRenderer sendMessage sendUserMessage exec getSettings setModel getMcpServers events registerProvider unregisterProvider registerMcpServer unregisterMcpServer registerVirtualModel unregisterVirtualModel registerShortcut','server/src/plugin-bridge.ts; server/test/harness-event-contract.test.mjs; server/test/harness-audit-regressions.test.mjs'],
 ExtensionUIContext:['setWidget addAutocompleteProvider setWorkingVisible setWorkingIndicator setHiddenThinkingLabel setTitle getToolsExpanded setToolsExpanded','server/src/agent-extension-ui.ts; server/src/extension-host.ts; web/tests/extension-presentation.test.mjs'],
 ExtensionToolContext:['tools','server/src/plugin-worker.mjs; server/test/pi-sdk-advanced.test.mjs'],
 ModelRegistry:['refresh getError getAll findOfType hasConfiguredAuth getProviderAuthStatus getProvider stream streamSimple complete getModelsOfType getAvailableOfType getModelOfType classify generateImages getProviderDisplayName isUsingOAuth registerProvider unregisterProvider registerVirtualModel unregisterVirtualModel getRegisteredProviderConfig getRegisteredNativeProvider getRegisteredProviderIds','server/src/plugin-models.ts; server/src/plugin-bridge.ts; server/test/harness-session-models.test.mjs; server/test/harness-maintenance-models.test.mjs'],
 extensionEvents:['before_provider_request before_provider_headers','server/src/plugin-bridge.ts; server/test/harness-event-contract.test.mjs; server/test/harness-provider-bridge.test.mjs'],
 builtInCommands:['scoped-models session','server/src/session-model.ts; server/src/harness-diagnostics.ts; server/test/harness-session-models.test.mjs'],
 builtInExtensions:['llama.cpp','server/src/llama-native.ts; server/test/harness-llama.test.mjs'],
};
for(const [surface,[names,reference]]of Object.entries(reviewed))for(const name of names.split(' ')){
 if(!coverage[surface]?.[name])throw Error(`Unknown reviewed declaration: ${surface}.${name}`);
 coverage[surface][name]={status:'mapped',reference,review:'docs/pi-harness-context-audit-2026-10-09.md'};
}
const reconciled={
 ExtensionContext:'server/src/plugin-worker.mjs; server/src/plugin-bridge.ts; server/test/pi-sdk-bridge-parity.test.mjs',
 ToolDefinition:'server/src/plugin-bridge.ts; server/src/plugin-sdk-preparation.ts; server/src/plugin-presentation-worker.mjs; server/test/harness-audit-regressions.test.mjs',
 AgentSession:'server/src/agent-sessions.ts; server/src/harness-diagnostics.ts; server/src/session-model.ts; server/test/harness-session-models.test.mjs',
 Settings:'server/src/harness-settings.ts; server/src/harness-live-settings.ts; server/src/agent-policy.ts; server/test/harness-audit-regressions.test.mjs',
 CompactionSettings:'server/src/agent-context.ts; server/src/agent-policy.ts; server/test/agent-context.test.mjs',
 BranchSummarySettings:'server/src/harness-settings.ts; server/src/summary-preparation.ts; server/test/conversation-tree.test.mjs',
 RetrySettings:'server/src/harness-settings.ts; server/src/agent-policy.ts; server/test/agent.test.mjs',
 ProviderRetrySettings:'server/src/harness-settings.ts; server/src/agent-policy.ts; server/test/agent.test.mjs',
 ThinkingBudgetsSettings:'server/src/harness-settings.ts; server/src/agent.ts',
 CodemodeSettings:'server/src/harness-settings.ts; server/src/agent-native-extensions.ts; server/test/agent-codemode.test.mjs',
 extensionEvents:'server/src/plugin-bridge.ts; server/src/agent-sessions.ts; server/test/harness-event-contract.test.mjs',
 builtInExtensions:'server/src/agent-native-extensions.ts; server/test/harness-dynamic-mcp.test.mjs; server/test/agent-codemode.test.mjs',
};
for(const [surface,reference]of Object.entries(reconciled))for(const [name,value]of Object.entries(coverage[surface]))if(['missing','partial'].includes(value.status)){
 coverage[surface][name]={status:'mapped',reference,review:'docs/pi-harness-context-audit-2026-10-09.md'};
}
coverage.ThinkingBudgetsSettings.minimal={status:'product-boundary',reference:'User-selected effort controls begin at low; numeric low/medium/high budgets are supported by harness-settings.ts.'};
for(const name of ['autoResize','blockImages'])coverage.ImageSettings[name]={status:'mapped',reference:'server/src/agent-attachments.ts; server/src/harness-settings.ts; server/test/agent-input-attachments.test.mjs'};
coverage.AgentSession.setCacheWarmingMode={status:'mapped',reference:'server/src/agent-sessions.ts; server/src/harness-diagnostics.ts; server/test/agent-sessions.test.mjs'};
const sourceSignatures={};
for(const reference of Object.values(coverage).flatMap(surface=>Object.values(surface).map(value=>value.reference)))for(const path of reference.split('; ').filter(path=>/^(server|web)\/.+\.(ts|mjs)$/.test(path))){
 sourceSignatures[path]=createHash('sha256').update(await readFile(new URL('../'+path,import.meta.url))).digest('hex');
}
for(const [surface,names] of Object.entries(expected)) {
  const missing=names.filter(name=>!coverage[surface]?.[name]),extra=Object.keys(coverage[surface]||{}).filter(name=>!names.includes(name));
  if(missing.length||extra.length)throw Error(`${surface}: unclassified=${missing} unknown=${extra}`);
}
const result={basis:inventory.sdkVersion,reviewedAt:'2026-10-09',meaning:'Every inventoried declaration has an explicit source disposition. This file is not a test score; current fixes and actual execution evidence are in the linked review.',review:'docs/pi-harness-context-audit-2026-10-09.md',sdkSourceSignatures:inventory.sources,sourceSignatures,coverage};
const output=new URL('coverage.json',directory);await writeFile(output,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({surfaces:Object.keys(expected).length,classifiedDeclarations:Object.values(expected).reduce((sum,names)=>sum+names.length,0),unclassified:0,output:fileURLToPath(output)},null,2));
