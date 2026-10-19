export interface ExecutionState {
  runId?: string;
  startedAt?: number;
  phase: string;
  turns: number;
  tools: number;
  tokens: number;
  retryCount: number;
  compactions: number;
  recovery?: import('./agent-recovery').RecoveryState;
  projectRecovery?: { attempt: number; maxAttempts: number; status: string; retryAt?: number; error: string };
  contextOperation?: { id: string; kind?: 'tree'; status: string; error?: string };
  policy: { autoCompact?: boolean; retries?: number };
  steps: { id: string; title: string; status: string; evidence?: string }[];
  outcome?: string;
  summary?: string;
  goal?: string;
  request?: string;
  responseStopReason?: string;
  responseIncomplete?: boolean;
  question?: { id: string; title: string; options: string[]; kind?: "permission" | "extension"; tool?: string; scope?: string; callId?: string;
    input?: 'select' | 'confirm' | 'text' | 'editor'; placeholder?: string; prefill?: string; expiresAt?: number };
  checks?: { label: string; passed: boolean; evidence: string }[];
  verifiedFiles?: { id: string; name: string; size: number }[];
  context?: {
    tokens: number | null;
    contextWindow: number;
    percent: number | null;
    estimatedTokens?: number;
      estimated?: boolean;
      breakdown?: import('./context-usage').ContextUsage['breakdown'];
  };
}
export interface SkillResourceView {
  name: string;
  path: string;
  checksum: string;
  files: number;
  manualOnly: boolean;
}
export interface DocumentReviewView {
  source: string;
  sha256?: string;
  totalPages?: number;
  renderedPages?: number[];
  passed: boolean;
  visualInput?: boolean;
  files?: { id: string; name: string }[];
  error?: string;
  rendered?: boolean;
  viewports?: { name: string; width: number; height: number; overflow: boolean }[];
  errors?: string[];
  notice?: string;
}
export interface Diagnostic {
  text: string;
  tail?: boolean;
  truncated?: boolean;
  totalCharacters?: number;
}
export interface FileChange {
  path: string;
  kind: string;
  beforeBytes: number;
  afterBytes: number;
  binary?: boolean;
  truncated?: boolean;
  oldStart?: number;
  newStart?: number;
  lines: { kind: string; text: string }[];
}
export interface AgentToolView {
  result?: { url: string; parts: number; images: number; characters: number; hasStructured: boolean };
  parentToolCallId?: string;
  children?: AgentToolView[];
  runId?: string;
  messageId?: string;
  startedAt?: number;
  preparing?: boolean;
  branchBoundary?: boolean;
  executionTarget?: "desktop" | "cloud";
  awaitingApproval?: boolean;
  approval?: ExecutionState["question"];
  approvalAnswer?: string;
  id: string;
  name: string;
  label: string;
  mcp?: { server: string; tool: string };
  args?: Record<string, unknown>;
  input?: Diagnostic;
  progress?: Diagnostic;
  presentation?:{title?:string;text?:string;expanded?:string;shell?:string};
  changes?: FileChange[];
  done?: { error?: boolean; durationMs?: number; output?: Diagnostic; summary?: string;presentation?:{title?:string;text?:string;expanded?:string;shell?:string} };
}
