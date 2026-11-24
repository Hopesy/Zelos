export interface GeneralPreferences { lockRun: 'off' | 'background' | 'screen'; proxyMode: 'system' | 'direct' | 'manual'; proxyUrl: string; autoStart: boolean; supportsAutoStart: boolean }
export {};
export interface OfficeEngineStatus { phase: string; received: number; total: number; ready: boolean; version: string; downloadBytes: number; error?: string }
export interface ExecutionStatus { online: boolean; phase?: string; error?: string; ownerId?: string; deviceId?: string; workspaceIds?: string[]; workspaces?: {id:string;name:string;path:string;directoryState?: 'available' | 'missing' | 'unknown'}[]; lastConnected?: string | null; activeCalls?: number }
export interface ConnectionRecovery { phase: 'idle' | 'connecting' | 'waiting' | 'connected' | 'blocked'; attempt: number; error: string; nextRetryAt: number | null }
export interface ConnectionStatus { mode: 'embedded' | 'cloud'; origin: string; configuredMode: 'embedded' | 'cloud'; configuredUrl: string; locked: boolean; environmentUrl: string; pendingRestart: boolean; startupError?: string; recovery?: ConnectionRecovery }
export interface ConnectionInput { mode: 'embedded' | 'cloud'; url?: string }
export interface DesktopRuntimeStatus { desktop: {version?:string;buildId?:string;builtAt?:string;channel?:string}; service: {ok:boolean;error?:string;latencyMs?:number;version?:string;build?:{buildId?:string;builtAt?:string;version?:string}}; execution: ExecutionStatus; activity:{active?:number;scheduled?:number;unknown?:boolean};browser?:{pages:{busy:boolean;mode:string}[];workingSetMiB:number;limits:{total:number}};mode:'embedded'|'cloud';origin:string;processes:{type:string;workingSetMiB:number}[] }
export interface BrowserPage {pageId:string;taskId:string;workspaceId:string;profile:string;url:string;title:string;mode:'human'|'agent';version:number;busy:boolean;crashed?:boolean;lease?:string;downloads:{id:string;name:string;status:string;bytes:number}[]}
export interface DesktopBrowser {list:(input:{taskId:string})=>Promise<BrowserPage[]>;open:(input:{taskId:string;profile?:string})=>Promise<BrowserPage>;display:(input:{taskId:string;pageId:string;token:string;bounds:{x:number;y:number;width:number;height:number}})=>Promise<BrowserPage|undefined>;hide:(input:{taskId:string;pageId:string;token:string})=>Promise<void>;takeover:(input:{taskId:string;pageId:string;version:number})=>Promise<BrowserPage>;release:(input:{taskId:string;pageId:string;lease:string})=>Promise<BrowserPage>;navigate:(input:{taskId:string;pageId:string;lease:string;action:'navigate'|'back'|'forward'|'reload';url?:string})=>Promise<BrowserPage>;close:(input:{taskId:string;pageId:string;version:number})=>Promise<{closed:boolean}>;onChanged:(callback:(value:{ownerId:string;page:BrowserPage;reveal?:boolean;closed?:boolean})=>void)=>()=>void}
declare global {
  interface Window {
    zelosExit?: { choose: (choice: 'quit' | 'background' | 'cancel') => void };
    zelosDesktop?: Readonly<{ platform: string; local: boolean; fileAction: (id: string, action: "open" | "reveal" | "save") => Promise<{ ok: boolean; cancelled?: boolean }>;
      browser?:Readonly<DesktopBrowser>;
      capabilities?:Readonly<{status:()=>Promise<{active:boolean;progress?:{phase:string;bytes?:number;total?:number};items:{name:string;sha256:string;platform:string;arch:string;bytes:number;ready:boolean}[]}>;import:()=>Promise<{ready?:boolean;cancelled?:boolean;name?:string}>;cancel:()=>Promise<{cancelled:boolean}>;onChanged:(callback:(value:{phase:string;bytes?:number;total?:number}|undefined)=>void)=>()=>void}>;
      models?: Readonly<{ sync: (preferLocal?: boolean) => Promise<{ configured: boolean; changedDuringSync?: boolean }> }>;
      runtime?: Readonly<{status:() => Promise<DesktopRuntimeStatus>;diagnostics:() => Promise<{saved?:boolean;cancelled?:boolean}>;update:() => Promise<{installing?:boolean;cancelled?:boolean}>}>;
      cancelFileAction?: () => Promise<void>;
      onFileProgress?: (callback: (value: {id:string;name?:string;received?:number;total?:number;done?:boolean}) => void) => () => void;
      general?: Readonly<{ status: () => Promise<GeneralPreferences>; save: (value: Partial<GeneralPreferences>) => Promise<GeneralPreferences> }>;
      openLink?: (url: string, mode: string) => Promise<void>;
      setTheme?: (theme: string) => Promise<void>;
      setModalOpen?: (open: boolean, scope?: 'window' | 'content') => Promise<void>;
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
