import { DEFAULT_CONTEXT_WINDOW, DEFAULT_THINKING_LEVEL } from "../lib/model-options.ts";
import { defineStore } from "pinia";
import { brand } from "../config/brand.ts";
import { api, post, patch, remove, ApiError } from "../lib/api.ts";
import { workspaceIssue, canUseWorkspace } from "../lib/workspaces.ts";
import type { ExecutionStatus } from '../desktop';
import type { SceneSelection, SceneContext } from '../lib/task-scenes';
const desktopConnections = new WeakMap<object, { epoch: number; promise: Promise<void> }>();

export interface Task {
  kind?: 'task' | 'assistant_main' | 'assistant_background';
  assistant_id?: string | null;
  parent_task_id?: string | null;
  coordination_id?: string | null;
  project_sources?: {schemaVersion:string;revision:number;sources:unknown[]} | null;
  conversation_view_id?: string | null;
  archived_at?: string | null;
  pinned_at?: string | null;
  scene_context?: SceneContext | null;
  workspace?: Workspace | null;
  workspace_id?: string | null;
  permission_mode?: PermissionMode;
  agent_state?: import("@/lib/agent-types").ExecutionState;
  owner_id?: string;
  readOnly?: boolean;
  id: string;
  title: string;
  prompt: string;
  created: string;
  updated?: string | null;
  status: string;
  output: string;
  error?: string;
  project_id?: string;
  schedule_id?: string;
  source?: string;
  model?: string;
  model_provider?:string|null;
  thinking_level?: string | null;
  file_ids?: string[];
}
export interface Schedule {
  workspace_id?: string | null;
  waiting_for_device?: boolean;
  last_error?: string;
  last_attempt?: string;
  id: string;
  name: string;
  prompt: string;
  frequency: string;
  enabled: boolean;
  timezone: string;
  next_run?: string;
  last_run?: string;
  cron?: string;
  project_id?: string;
  syncWechat?: boolean;
  syncBot?: boolean;
}
export type PermissionMode = "default" | "full" | "plan";
export interface Workspace { instructions?: string; pinned_at?: string | null; id: string; name: string; is_default?: boolean; created: string; updated?: string; version?: number; execution_target?: "cloud" | "desktop"; device_id?: string | null; online?: boolean; archived_at?: string | null; deleted_at?: string | null; task_count?: number; active_tasks?: number; active_jobs?: number; schedule_count?: number; enabled_schedules?: number }
export interface PlanItem {
  id: string;
  title: string;
  status: "待开始" | "进行中" | "已完成";
  owner: string;
}
export interface Project {
  version?: number;
  role?: "owner" | "admin" | "member" | "viewer";
  id: string;
  title: string;
  description: string;
  instructions: string;
  plan: PlanItem[];
  notes: { id: string; text: string; created: string; author?: string }[];
  created: string;
}
export interface StoredFile {
  task_title?: string | null;
  workspace_id?: string | null;
  device_id?: string | null;
  execution_workspace_id?: string | null;
  relative_path?: string | null;
  artifact_key?: string | null;
  content_hash?: string | null;
  version?: number;
  search_status?: string;
  search_error?: string;
  id: string;
  name: string;
  size: number;
  kind: string;
  created: string;
  project_id?: string;
  task_id?: string;
}
export interface User {
  id: string;
  email: string;
  name: string;
  settings: Record<string, any>;
}
export interface Skill {
  native?: boolean;
  id: string;
  name: string;
  instructions: string;
  kind: string;
  enabled: boolean;
}
const defaults = {
  theme: "light",
  model: "配置模型",
  scene: "code",
  language: "简体中文",
  fontSize: 14,
  customInstructions: "",
  replyStyle: "default",
  processDisplay: "concise",
  linkOpenMode: "auto",
  clientNotifications: true,
  notificationSound: "none",
  nickname: "用户",
  role: "",
  autoStart: false,
  autoSkills: false,
  memory: true,
  memorySuggestions: true,
  sandbox: true,
  backup: true,
  maxMode: false,
  agent: { autoCompact: true, retries: 2, projectRecoveries: 2, steeringMode:'one-at-a-time', followUpMode:'one-at-a-time' },
};

export const useZelos = defineStore("zelos", {
  state: () => ({
    settings: structuredClone(defaults),
    authenticated: false,
    user: null as User | null,
    ready: false,
    loading: false,
    setupRequired: false,
    registrationAllowed: false,
    emailVerificationRequired: false,
    emailRecoveryAvailable: false,
    connectionError: "",
    settingsSync: "" as "" | "saving" | "saved" | "error",
    modelConfig: {
      accountProvider: undefined as string | undefined,
      provider: "openai-completions",
      model: "",
      modelIds: [] as string[],
      baseUrl: "https://api.openai.com/v1",
      configured: false,
      hasApiKey: false,
      headerNames: [] as string[],
      options: { contextWindow: DEFAULT_CONTEXT_WINDOW, contextWindowMode: 'auto' as 'auto' | 'custom', outputLimit: 'auto', maxOutputTokens: 4096, reasoning: true, vision: true, thinkingLevel: DEFAULT_THINKING_LEVEL, modelPrices: {} as Record<string,{input:number;output:number;cacheRead:number;cacheWrite:number}|null>, cacheWarming: 'off', samplingParams: {} as Record<string,number>, samplingParamsByThinkingLevel: {} as Record<string,Record<string,number>>, harness: {} as Record<string,any> },
    },
    loginOpen: false,
    logoutOpen: false,
    accountPanel: null as null | "help" | "updates",
    sidebar: true,
    mobileNavOpen: false,
    visitedProject: false,
    tasks: [] as Task[],
    taskRevision: 0,
    projects: [] as Project[],
    workspaces: [] as Workspace[],
    composerWorkspaceId: "",
    cloudWorkspaceId: "",
    cloudDraftKey: 0,
    accountEpoch: 0,
    workspaceRequest: 0,
    executionStatus: null as ExecutionStatus | null,
    composerDraftKey: 0,
    composerRequest: null as { owner:string; taskId:string|null; text:string; files:string[] } | null,
    schedules: [] as Schedule[],
    files: [] as StoredFile[],
    userSkills: [] as Skill[],
    installed: [] as string[],
    favorites: [] as string[],
    sceneFavorites: [] as string[],
    sceneFavoriteSaving: false,
    settingsOpen: false,
    settingsTab: "general",
    searchOpen: false,
    searchType: "全部" as "全部" | "任务" | "空间" | "产物",
    toast: "",
    toastKind: 'success' as 'success' | 'info' | 'error',
    toastTimer: 0 as ReturnType<typeof setTimeout> | number,
  }),
  actions: {
    openSearch(type: "全部" | "任务" | "空间" | "产物" = "全部") {
      this.searchType = type;
      this.searchOpen = true;
      this.mobileNavOpen = false;
    },
    restore() {
      try {
        const value = JSON.parse(
          localStorage.getItem(brand.storageKey) ??
            localStorage.getItem(brand.legacyStorageKey) ??
            "null",
        );
        if (
          value &&
          (value.tasks?.length || value.projects?.length) &&
          !localStorage.getItem("zelos-prototype-backup-v1")
        )
          localStorage.setItem(
            "zelos-prototype-backup-v1",
            JSON.stringify(value),
          );
        if (
          [
            "light",
            "dark",
            "system",
            "forest",
            "qq",
            "music",
            "autumn",
            "water",
            "cloud",
            "color",
          ].includes(value?.settings?.theme)
        )
          this.settings.theme = value.settings.theme;
        if (["code", "office", "design"].includes(value?.settings?.scene))
          this.settings.scene = value.settings.scene;
      } catch {
        /* Ignore stale local display preferences. */
      }
    },
    persist() {
      try {
        localStorage.setItem(
          brand.storageKey,
          JSON.stringify({
            settings: {
              theme: this.settings.theme,
              scene: this.settings.scene,
            },
          }),
        );
      } catch {
        /* Storage may be disabled. */
      }
    },
    async bootstrap() {
      this.settings.theme = this.settings.theme === "dark" ? "dark" : "light";
      this.loading = true;
      this.connectionError = "";
      try {
        Object.assign(this, await api("/auth/status"));
        try {
          this.acceptUser(await api<User>("/auth/me"));
          await this.refresh();
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 401)) throw error;
          this.clearAccount();
        }
      } catch (error) {
        this.connectionError = (error as Error).message;
      } finally {
        this.ready = true;
        this.loading = false;
      }
    },
    acceptUser(user: User) {
      this.accountEpoch++;
      this.composerRequest = null;
      this.user = user;
      this.authenticated = true;
      this.composerWorkspaceId = '';
      this.cloudWorkspaceId = '';
      this.executionStatus = null;
      this.settings = {
        ...structuredClone(defaults),
        scene: this.settings.scene,
        ...user.settings,
        agent: {
          autoCompact: user.settings.agent?.autoCompact ?? defaults.agent.autoCompact,
          steeringMode: user.settings.agent?.steeringMode || defaults.agent.steeringMode,
          followUpMode: user.settings.agent?.followUpMode || defaults.agent.followUpMode,
          retries: user.settings.agent?.retries ?? defaults.agent.retries,
          projectRecoveries: user.settings.agent?.projectRecoveries ?? defaults.agent.projectRecoveries,
        },
        theme: user.settings.theme === "dark" ? "dark" : "light",
        nickname: user.name,
      };
      if (!['office', 'code', 'design'].includes(this.settings.scene)) this.settings.scene = 'office';
      this.favorites = user.settings.favorites || [];
      this.sceneFavorites = Array.isArray(user.settings.sceneFavorites) ? user.settings.sceneFavorites : [];
      this.sceneFavoriteSaving = false;
      void this.connectDesktop();
    },
    clearAccount() {
      this.accountEpoch++;
      this.composerRequest = null;
      this.executionStatus = null;
      if (typeof window !== "undefined") void window.zelosDesktop?.execution?.disconnect().catch(() => {});
      this.authenticated = false;
      this.user = null;
      this.tasks = [];
      this.projects = [];
      this.workspaces = [];
      this.composerWorkspaceId = "";
      this.cloudWorkspaceId = "";
      this.cloudDraftKey++;
      this.composerDraftKey++;
      this.schedules = [];
      this.files = [];
      this.userSkills = [];
      this.installed = [];
      this.favorites = [];
      this.sceneFavorites = [];
      this.sceneFavoriteSaving = false;
      this.settings = {
        ...structuredClone(defaults),
        theme: this.settings.theme,
        scene: this.settings.scene,
      };
      this.modelConfig = {
        accountProvider: undefined,
        provider: "openai-completions",
        model: "",
        modelIds: [] as string[],
        baseUrl: "https://api.openai.com/v1",
        configured: false,
        hasApiKey: false,
        headerNames: [] as string[],
        options: { contextWindow: DEFAULT_CONTEXT_WINDOW, contextWindowMode: 'auto' as 'auto' | 'custom', outputLimit: 'auto', maxOutputTokens: 4096, reasoning: true, vision: true, thinkingLevel: DEFAULT_THINKING_LEVEL, modelPrices: {} as Record<string,{input:number;output:number;cacheRead:number;cacheWrite:number}|null>, cacheWarming: 'off', samplingParams: {} as Record<string,number>, samplingParamsByThinkingLevel: {} as Record<string,Record<string,number>>, harness: {} as Record<string,any> },
      };
    },
    async signIn(
      values: {
        email: string;
        password: string;
        name: string;
        code?: string;
      },
      register = false,
    ) {
      const user = await post<User>(
        register ? "/auth/register" : "/auth/login",
        values,
      );
      this.acceptUser(user);
      this.setupRequired = false;
      this.loginOpen = false;
      await this.refresh();
      this.notify(register ? "账号已创建" : "已登录");
    },
    async signOut() {
      try {
        await post("/auth/logout");
        this.clearAccount();
        this.logoutOpen = false;
        this.loginOpen = false;
        this.accountPanel = null;
        this.settingsOpen = false;
        this.searchOpen = false;
        this.notify("已退出登录");
      } catch (error) {
        this.fail(error);
      }
    },
    async refresh() {
      if (!this.authenticated) return;
      const userId = this.user?.id, taskRevision = this.taskRevision;
      const syncModels = typeof window !== 'undefined' && window.zelosDesktop?.models?.sync;
      if (syncModels) {
        await syncModels().catch(error => this.fail(error));
        if (!this.authenticated || this.user?.id !== userId) return;
      }
      const [tasks, projects, schedules, files, model, userSkills] =
        await Promise.all([
          api<Task[]>("/tasks"),
          api<Project[]>("/projects"),
          api<Schedule[]>("/schedules"),
          api<StoredFile[]>("/files"),
          api("/models"),
          api<Skill[]>("/skills"),
          this.refreshWorkspaces(),
        ]);
      if (!this.authenticated || this.user?.id !== userId) return;
      if (taskRevision === this.taskRevision) this.tasks = tasks;
      this.projects = projects;
      this.schedules = schedules;
      this.files = files;
      this.acceptModelConfig(model);
      this.userSkills = userSkills;
      this.installed = userSkills.filter((s) => s.enabled).map((s) => s.name);
      this.connectionError = "";
    },
    acceptModelConfig(value: any) {
      const modelIds: string[] = value.modelIds ?? (value.model ? [value.model] : []);
      this.modelConfig = { ...value, modelIds };
      if (!modelIds.includes(this.settings.model))
        this.settings.model = value.model || "配置模型";
    },
    async saveSettings() {
      if (!this.authenticated || !this.ready) return;
      const userId = this.user?.id;
      this.settingsSync = "saving";
      try {
        const user = await patch<User>("/settings", {
          ...this.settings,
          favorites: this.favorites,
        });
        if (this.user?.id === userId) {
          this.user = user;
          this.settingsSync = "saved";
          if (typeof window !== 'undefined') await window.zelosDesktop?.models?.sync(false);
        }
      } catch (error) {
        this.settingsSync = "error";
        this.fail(error);
      }
    },
    async refreshTasks() {
      if (!this.authenticated) return;
      const taskRevision = this.taskRevision, userId = this.user?.id,
        tasks = await api<Task[]>("/tasks");
      if (!this.authenticated || this.user?.id !== userId || taskRevision !== this.taskRevision) return;
      const finished = tasks.some(
        (t) =>
          t.status === "completed" &&
          this.tasks.find((old) => old.id === t.id)?.status !== "completed",
      );
      this.tasks = tasks;
      if (finished) {
        const files = await api<StoredFile[]>("/files");
        if (this.user?.id === userId) this.files = files;
      }
    },
    async refreshWorkspaces() {
      if (!this.authenticated) return;
      const epoch = this.accountEpoch, request = ++this.workspaceRequest;
      const spaces = await api<Workspace[]>('/workspaces');
      if (this.authenticated && epoch === this.accountEpoch && request === this.workspaceRequest) this.setWorkspaces(spaces);
    },
    async changeWorkspace(id: string, action: 'rename' | 'pin' | 'archive' | 'trash' | 'restore', value?: string | boolean) {
      const epoch = this.accountEpoch, space = this.workspaces.find(item => item.id === id);
      if (!space) throw new Error('工作目录不存在，请刷新后重试');
      this.workspaceRequest++;
      const body = { version: space.version, ...(action === 'rename' ? { name: value } : action === 'pin' ? { pinned: value } : {}) };
      try {
        const updated = await api<Workspace>(`/workspaces/${id}${action === 'rename' || action === 'trash' ? '' : '/' + action}`, {
          method: action === 'rename' ? 'PATCH' : action === 'trash' ? 'DELETE' : 'POST', body: JSON.stringify(body),
        });
        if (epoch !== this.accountEpoch || !this.authenticated) throw new Error('账号已切换，请重试');
        this.workspaceRequest++;
        this.setWorkspaces(this.workspaces.map(item => item.id === id ? { ...item, ...updated } : item));
        return updated;
      } catch (error) {
        if (epoch === this.accountEpoch && this.authenticated) await this.refreshWorkspaces().catch(() => {});
        throw error;
      }
    },
    async syncDesktopStatus() {
      const desktop = typeof window !== 'undefined' && window.zelosDesktop?.execution;
      if (!desktop || !this.authenticated || desktopConnections.get(this)?.epoch === this.accountEpoch) return;
      const epoch = this.accountEpoch;
      try {
        const status = await desktop.status();
        if (epoch === this.accountEpoch && this.authenticated && (!status.ownerId || status.ownerId === this.user?.id)) this.executionStatus = status;
      } catch (error) {
        if (epoch === this.accountEpoch && this.authenticated) this.executionStatus = { ...this.executionStatus, online: false, phase: 'error', error: (error as Error).message };
      }
    },
    connectDesktop(retry = false): Promise<void> {
      const desktop = typeof window !== 'undefined' && window.zelosDesktop?.execution;
      if (!desktop || !this.authenticated) return Promise.resolve();
      const epoch = this.accountEpoch, previous = desktopConnections.get(this);
      if (previous?.epoch === epoch) return previous.promise;
      this.executionStatus = { ...this.executionStatus, online: false, phase: 'connecting', error: '' };
      const promise = (async () => {
        try {
          const status = await (retry && desktop.reconnect ? desktop.reconnect() : desktop.connect());
          if (epoch !== this.accountEpoch || !this.authenticated || (status.ownerId && status.ownerId !== this.user?.id)) return;
          this.executionStatus = status;
          await this.refreshWorkspaces().catch(() => {});
        } catch (error) {
          if (epoch === this.accountEpoch && this.authenticated) this.executionStatus = { ...this.executionStatus, online: false, phase: 'error', error: (error as Error).message };
        } finally { if (desktopConnections.get(this)?.epoch === epoch) desktopConnections.delete(this); }
      })();
      desktopConnections.set(this, { epoch, promise });
      return promise;
    },
    async chooseLocalWorkspace(id?: string, name?: string) {
      const desktop = typeof window !== 'undefined' && window.zelosDesktop?.execution;
      if (!desktop || !this.requireLogin()) return null;
      const epoch = this.accountEpoch;
      const workspace = name !== undefined ? await desktop.createWorkspace!(name) : await desktop.chooseWorkspace(id);
      if (epoch !== this.accountEpoch || !this.authenticated) return null;
      if (workspace) {
        this.workspaceRequest++;
        this.setWorkspaces([...this.workspaces.filter(space => space.id !== workspace.id), workspace]);
        await this.syncDesktopStatus();
      }
      return epoch === this.accountEpoch && this.authenticated ? workspace : null;
    },
    notify(message: string, kind: 'success' | 'info' | 'error' = 'success') {
      clearTimeout(this.toastTimer);
      this.toast = message;
      this.toastKind = kind;
      this.toastTimer = setTimeout(() => {
        this.toast = "";
      }, 4500);
    },
    fail(error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        this.clearAccount();
        this.requestLogin();
      }
      this.notify(error instanceof Error ? error.message : "操作失败，请重试", 'error');
    },
    requireLogin() {
      if (this.authenticated) return true;
      this.requestLogin();
      return false;
    },
    openSettings(tab = "general") {
      this.settingsTab = tab;
      this.settingsOpen = true;
    },
    requestLogin() {
      this.settingsOpen = false;
      this.accountPanel = null;
      this.logoutOpen = false;
      this.loginOpen = true;
    },
    requestLogout() {
      this.settingsOpen = false;
      this.accountPanel = null;
      this.logoutOpen = true;
    },
    upsertTask(task: Task) {
      if (task.assistant_id || task.parent_task_id) { this.tasks = this.tasks.filter(item=>item.id!==task.id); return; }
      const i = this.tasks.findIndex((t) => t.id === task.id);
      if (i < 0) this.tasks.unshift(task);
      else this.tasks[i] = { ...this.tasks[i], ...task };
    },
    async updateTask(id: string, value: { title?: string; archived?: boolean; pinned?: boolean }) {
      const epoch = this.accountEpoch;
      this.taskRevision++;
      const task = await patch<Task>(`/tasks/${id}`, value);
      if (!this.authenticated || epoch !== this.accountEpoch) throw new Error('账号已切换，请刷新任务列表');
      this.taskRevision++;
      this.upsertTask(task);
      return task;
    },
    async deleteTask(id: string) {
      const epoch = this.accountEpoch;
      this.taskRevision++;
      await remove(`/tasks/${id}`);
      if (!this.authenticated || epoch !== this.accountEpoch) throw new Error('账号已切换，请刷新任务列表');
      this.taskRevision++;
      this.tasks = this.tasks.filter(task => task.id !== id);
    },
    async createTask(
      prompt: string,
      projectId?: string,
      fileIds: string[] = [],
      options: { resourceChoices?: import('../lib/composer-resources').ResourceChoice[]; workspaceId?: string; executionTarget?: 'cloud'; permissionMode?: PermissionMode; scene?: SceneSelection; model?: string; thinkingLevel?: string } = {},
    ) {
      const userId = this.user?.id;
      const workspaceId = options.workspaceId || this.workspaces.find(space => space.is_default)?.id;
      const workspace = this.workspaces.find(space => space.id === workspaceId);
      if (workspaceId && !workspace) throw new Error("所选工作空间不可用，请重新选择");
      const issue = workspaceIssue(workspace, this.executionStatus);
      if (issue) throw new Error(issue);
      const task = await post<Task>("/tasks", {
        prompt,
        projectId,
        fileIds,
        model: this.modelConfig.modelIds.includes(this.settings.model) ? this.settings.model : this.modelConfig.model || undefined,
        ...options,
        workspaceId,
        idempotencyKey: crypto.randomUUID(),
      });
      if (this.user?.id !== userId)
        throw new Error("账号已切换，请在当前账号重新提交任务");
      this.upsertTask(task);
      return task.id;
    },
    requestNewTask() {
      if (!this.requireLogin()) return false;
      this.settingsOpen = false;
      this.searchOpen = false;
      this.setComposerWorkspace("");
      this.composerDraftKey++;
      this.mobileNavOpen = false;
      return true;
    },
    requestNewCloudTask() {
      if (!this.requireLogin()) return false;
      this.settingsOpen = false;
      this.searchOpen = false;
      this.cloudDraftKey++;
      this.mobileNavOpen = false;
      return true;
    },
    startNewChat(workspaceId: string) {
      if (!this.requireLogin()) return false;
      const workspace = this.workspaces.find(space => space.id === workspaceId);
      if (!workspace || !canUseWorkspace(workspace)) {
        this.notify("该工作空间不可用，请重新选择");
        return false;
      }
      if (workspace.execution_target === 'desktop') {
        this.setComposerWorkspace(workspaceId);
        this.composerDraftKey++;
      } else {
        this.cloudWorkspaceId = workspaceId;
        this.cloudDraftKey++;
      }
      this.mobileNavOpen = false;
      return true;
    },
    setComposerWorkspace(id: string) {
      this.composerWorkspaceId = id;
    },
    setWorkspaces(workspaces: Workspace[]) {
      this.workspaces = [...workspaces].sort((a,b) => Number(!!b.is_default) - Number(!!a.is_default));
      // Refreshing the catalog must not change an explicit selection or an empty draft.
    },
    async createProject(title: string, description: string) {
      const project = await post<Project>("/projects", { title, description });
      this.projects.unshift(project);
      return project;
    },
    async updateProject(id: string, values: Partial<Project>) {
      const project = await patch<Project>(`/projects/${id}`, {
        version: this.projects.find((p) => p.id === id)?.version,
        ...values,
      });
      this.projects = this.projects.map((p) => (p.id === id ? project : p));
      return project;
    },
    async upload(file: File, projectId?: string) {
      const userId = this.user?.id;
      const data = new FormData();
      data.append("file", file);
      const result = await api<StoredFile>(
        "/files" +
          (projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""),
        { method: "POST", body: data },
      );
      if (this.user?.id !== userId)
        throw new Error("账号已切换，已停止添加附件");
      this.files.unshift(result);
      return result;
    },
    async toggleInstall(name: string, instructions?: string, kind = "skill") {
      if (!this.requireLogin()) return;
      try {
        const old = this.userSkills.find((s) => s.name === name);
        if (old) {
          await remove(`/skills/${old.id}`);
          this.userSkills = this.userSkills.filter((s) => s.id !== old.id);
        } else {
          const skill = await post<Skill>("/skills", {
            name,
            instructions: instructions || name,
            kind,
          });
          this.userSkills.push(skill);
        }
        this.installed = this.userSkills
          .filter((s) => s.enabled)
          .map((s) => s.name);
        this.notify(old ? `已停用 ${name}` : `已启用提示词：${name}`);
      } catch (error) {
        this.fail(error);
      }
    },
    toggleFavorite(name: string) {
      this.favorites = this.favorites.includes(name)
        ? this.favorites.filter((x) => x !== name)
        : [...this.favorites, name];
    },
    async toggleSceneFavorite(id: string) {
      if (!this.requireLogin() || this.sceneFavoriteSaving) return;
      const epoch = this.accountEpoch;
      this.sceneFavoriteSaving = true;
      try {
        const result = await patch<{ favorites: string[] }>(`/task-scenes/${encodeURIComponent(id)}/favorite`, { favorite: !this.sceneFavorites.includes(id) });
        if (this.accountEpoch === epoch) this.sceneFavorites = result.favorites;
      } catch (error) { if (this.accountEpoch === epoch) this.fail(error); }
      finally { if (this.accountEpoch === epoch) this.sceneFavoriteSaving = false; }
    },
  },
});
