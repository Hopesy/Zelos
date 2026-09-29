export {};
export interface OfficeEngineStatus { phase: string; received: number; total: number; ready: boolean; version: string; downloadBytes: number; error?: string }
export interface ExecutionStatus { online: boolean; phase?: string; error?: string; deviceId?: string; workspaceIds?: string[]; workspaces?: {id:string;name:string;path:string}[]; lastConnected?: string | null; activeCalls?: number }
export interface ConnectionStatus { mode: 'embedded' | 'cloud'; origin: string; configuredMode: 'embedded' | 'cloud'; configuredUrl: string; locked: boolean; environmentUrl: string; pendingRestart: boolean; startupError?: string }
export interface ConnectionInput { mode: 'embedded' | 'cloud'; url?: string }
declare global {
  interface Window {
    zelosDesktop?: Readonly<{ platform: string; local: boolean; fileAction: (id: string, action: "open" | "reveal" | "save") => Promise<{ ok: boolean; cancelled?: boolean }>;
      office?: Readonly<{ status: () => Promise<OfficeEngineStatus>; install: () => Promise<OfficeEngineStatus>; cancel: () => Promise<{ cancelled: boolean; message?: string }> }>;
      connection?: Readonly<{ status: () => Promise<ConnectionStatus>; test: (input: ConnectionInput) => Promise<{ ok: boolean; origin: string; latencyMs: number; version: string }>; save: (input: ConnectionInput) => Promise<ConnectionStatus & { saved?: boolean; cancelled?: boolean }>; restart: () => Promise<{ cancelled?: boolean; restarting?: boolean }> }>;
      execution?: Readonly<{
        connect: () => Promise<ExecutionStatus>;
        reconnect?: () => Promise<ExecutionStatus>;
        status: () => Promise<ExecutionStatus>;
        chooseWorkspace: () => Promise<import("./stores/zelos").Workspace | null>;
        revokeWorkspace: (id: string) => Promise<void>;
        disconnect: () => Promise<void>;
      }>;
    }>;
  }
}
