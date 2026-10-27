export interface GeneralPreferences { lockRun: 'off' | 'background' | 'screen'; proxyMode: 'system' | 'direct' | 'manual'; proxyUrl: string; autoStart: boolean; supportsAutoStart: boolean }
export {};
export interface OfficeEngineStatus { phase: string; received: number; total: number; ready: boolean; version: string; downloadBytes: number; error?: string }
export interface ExecutionStatus { online: boolean; phase?: string; error?: string; ownerId?: string; deviceId?: string; workspaceIds?: string[]; workspaces?: {id:string;name:string;path:string;directoryState?: 'available' | 'missing' | 'unknown'}[]; lastConnected?: string | null; activeCalls?: number }
export interface ConnectionRecovery { phase: 'idle' | 'connecting' | 'waiting' | 'connected' | 'blocked'; attempt: number; error: string; nextRetryAt: number | null }
export interface ConnectionStatus { mode: 'embedded' | 'cloud'; origin: string; configuredMode: 'embedded' | 'cloud'; configuredUrl: string; locked: boolean; environmentUrl: string; pendingRestart: boolean; startupError?: string; recovery?: ConnectionRecovery }
export interface ConnectionInput { mode: 'embedded' | 'cloud'; url?: string }
declare global {
  interface Window {
    zelosDesktop?: Readonly<{ platform: string; local: boolean; fileAction: (id: string, action: "open" | "reveal" | "save") => Promise<{ ok: boolean; cancelled?: boolean }>;
      models?: Readonly<{ sync: (preferLocal?: boolean) => Promise<{ configured: boolean; changedDuringSync?: boolean }> }>;
      general?: Readonly<{ status: () => Promise<GeneralPreferences>; save: (value: Partial<GeneralPreferences>) => Promise<GeneralPreferences> }>;
      openLink?: (url: string, mode: string) => Promise<void>;
      setTheme?: (theme: string) => Promise<void>;
      setModalOpen?: (open: boolean) => Promise<void>;
      storage?: Readonly<{ status:() => Promise<{appBytes:number;approximate:boolean;diskTotal:number|null;diskAvailable:number|null;configurationDirectory:string;workspaceDirectory:string}>; open:() => Promise<void>; chooseDirectory:() => Promise<{cancelled:boolean;workspaceDirectory?:string}> }>;
      notifications?: Readonly<{ show:(input:{ownerId:string;notice:import('./lib/notification-delivery').Notice;ids?:string[]}) => Promise<{shown:boolean;reason?:string}>; reset:() => Promise<void>; sync:(input:{ownerId:string;ids:string[]}) => Promise<void>; onOpen:(callback:(value:{ownerId:string;notice:import('./lib/notification-delivery').Notice;count?:number}) => void) => () => void }>;
      resources?: Readonly<{ list: () => Promise<{ items: any[]; errors: { path: string; message: string }[]; skillsDir: string; pluginsDir: string }>; prepare: (id: string) => Promise<any>; installSkill: (id: string) => Promise<{ name: string; id: string; warning?: string }> }>;
      office?: Readonly<{ status: () => Promise<OfficeEngineStatus>; install: () => Promise<OfficeEngineStatus>; cancel: () => Promise<{ cancelled: boolean; message?: string }> }>;
      connection?: Readonly<{ status: () => Promise<ConnectionStatus>; test: (input: ConnectionInput) => Promise<{ ok: boolean; origin: string; latencyMs: number; version: string }>; save: (input: ConnectionInput) => Promise<ConnectionStatus & { saved?: boolean; cancelled?: boolean }>; restart: () => Promise<{ cancelled?: boolean; restarting?: boolean }>; retry: () => Promise<ConnectionRecovery> }>;
      execution?: Readonly<{
        connect: () => Promise<ExecutionStatus>;
        reconnect?: () => Promise<ExecutionStatus>;
        status: () => Promise<ExecutionStatus>;
        chooseWorkspace: (workspaceId?: string) => Promise<import("./stores/zelos").Workspace | null>;
        createWorkspace?: (name:string) => Promise<import('./stores/zelos').Workspace | null>;
        openWorkspace?: (id:string) => Promise<{ok:boolean}>;
        revokeWorkspace: (id: string) => Promise<void>;
        disconnect: () => Promise<void>;
      }>;
    }>;
  }
}
