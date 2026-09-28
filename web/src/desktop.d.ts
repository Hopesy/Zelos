export {};
export interface OfficeEngineStatus { phase: string; received: number; total: number; ready: boolean; version: string; downloadBytes: number; error?: string }
declare global {
  interface Window {
    zelosDesktop?: Readonly<{ platform: string; local: boolean; fileAction: (id: string, action: "open" | "reveal" | "save") => Promise<{ ok: boolean; cancelled?: boolean }>;
      office?: Readonly<{ status: () => Promise<OfficeEngineStatus>; install: () => Promise<OfficeEngineStatus>; cancel: () => Promise<{ cancelled: boolean; message?: string }> }>;
      execution?: Readonly<{
        connect: () => Promise<{ online: boolean; deviceId?: string }>;
        status: () => Promise<{ online: boolean; deviceId?: string }>;
        chooseWorkspace: () => Promise<import("./stores/zelos").Workspace | null>;
        revokeWorkspace: (id: string) => Promise<void>;
        disconnect: () => Promise<void>;
      }>;
    }>;
  }
}
