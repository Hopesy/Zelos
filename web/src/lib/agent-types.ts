export interface ExecutionState {
  runId?: string;
  startedAt?: number;
  phase: string;
  turns: number;
  tools: number;
  tokens: number;
  retryCount: number;
  compactions: number;
  policy: { maxTurns: number; maxTools: number; maxTokens: number };
  steps: { id: string; title: string; status: string; evidence?: string }[];
  outcome?: string;
  summary?: string;
  question?: { id: string; title: string; options: string[]; kind?: "permission"; tool?: string };
  checks?: { label: string; passed: boolean; evidence: string }[];
  verifiedFiles?: { id: string; name: string; size: number }[];
  context?: {
    tokens: number | null;
    contextWindow: number;
    percent: number | null;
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
}
export interface Diagnostic {
  text: string;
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
  executionTarget?: "desktop" | "cloud";
  awaitingApproval?: boolean;
  id: string;
  name: string;
  label: string;
  args?: Record<string, unknown>;
  input?: Diagnostic;
  progress?: Diagnostic;
  changes?: FileChange[];
  done?: { error?: boolean; durationMs?: number; output?: Diagnostic };
}
