export {};
declare global {
  interface Window {
    zelosDesktop?: Readonly<{ platform: string; local: boolean; fileAction: (id: string, action: "open" | "reveal" | "save") => Promise<{ ok: boolean; cancelled?: boolean }> }>;
  }
}
