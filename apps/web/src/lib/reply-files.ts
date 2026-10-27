import type { InjectionKey } from 'vue';
export const replyFilesKey: InjectionKey<{ available: (path: string) => boolean; open: (path: string) => void }> = Symbol('reply-files');
