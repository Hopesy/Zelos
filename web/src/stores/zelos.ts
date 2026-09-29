import { DEFAULT_CONTEXT_WINDOW } from "@/lib/model-options";
import { defineStore } from "pinia";
import { brand } from "../config/brand.ts";
import { api, post, patch, remove, ApiError } from "../lib/api.ts";
import { experts, skills } from "../data/market.ts";
import { workspaceIssue, canUseWorkspace } from "../lib/workspaces.ts";

export interface Task {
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
  status: string;
  output: string;
  error?: string;
  project_id?: string;
  schedule_id?: string;
  source?: string;
  model?: string;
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
export type PermissionMode = "default" | "full";
export interface Workspace { id: string; name: string; is_default?: boolean; created: string; updated?: string; version?: number; execution_target?: "cloud" | "desktop"; device_id?: string | null; online?: boolean; archived_at?: string | null; deleted_at?: string | null; task_count?: number; active_tasks?: number; active_jobs?: number; schedule_count?: number; enabled_schedules?: number }
export interface PlanItem {
  id: string;
  title: string;
  status: "待开始" | "进行中" | "已完成";
  owner: string;
}
export interface Project {
  version?: number;
  team_id?: string | null;
  role?: "owner" | "admin" | "member" | "viewer";
  teamId?: string | null;
  id: string;
  title: string;
  description: string;
  instructions: string;
  plan: PlanItem[];
  notes: { id: string; text: string; created: string; author?: string }[];
  created: string;
}
export interface StoredFile {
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
  starred: boolean;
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
  nickname: "用户",
  role: "",
  autoStart: false,
  autoSkills: false,
  memory: true,
  memorySuggestions: true,
  sandbox: true,
  backup: true,
  maxMode: false,
  agent: { autoCompact: true, retries: 2, maxTurns: 30, maxTools: 60, maxTokens: 200000 },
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
    connectionError: "",
    settingsSync: "" as "" | "saving" | "saved" | "error",
    modelConfig: {
      provider: "openai-completions",
      model: "",
      baseUrl: "https://api.openai.com/v1",
      configured: false,
      hasApiKey: false,
      headerNames: [] as string[],
      options: { contextWindow: DEFAULT_CONTEXT_WINDOW, outputLimit: 'auto', maxOutputTokens: 4096, reasoning: false, vision: false, thinkingLevel: "off" },
    },
    loginOpen: false,
    logoutOpen: false,
    accountPanel: null as
      null | "fuel" | "invite" | "growth" | "help" | "updates",
    sidebar: true,
    mobileNavOpen: false,
    visitedProject: false,
    tasks: [] as Task[],
    projects: [] as Project[],
    workspaces: [] as Workspace[],
    composerWorkspaceId: "",
    composerDraftKey: 0,
    schedules: [] as Schedule[],
    files: [] as StoredFile[],
    userSkills: [] as Skill[],
    installed: [] as string[],
    connected: [] as string[],
    favorites: [] as string[],
    settingsOpen: false,
    settingsTab: "general",
    searchOpen: false,
    toast: "",
    toastTimer: 0 as ReturnType<typeof setTimeout> | number,
  }),
  actions: {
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
      this.user = user;
      this.authenticated = true;
      try { this.composerWorkspaceId = localStorage.getItem("zelos-workspace-" + user.id) || ""; } catch { this.composerWorkspaceId = ""; }
      this.settings = {
        ...structuredClone(defaults),
        theme: this.settings.theme,
        scene: this.settings.scene,
        ...user.settings,
        nickname: user.name,
      };
      this.favorites = user.settings.favorites || [];
      if (typeof window !== "undefined") void window.zelosDesktop?.execution?.connect().catch(error => this.notify((error as Error).message));
    },
    clearAccount() {
      if (typeof window !== "undefined") void window.zelosDesktop?.execution?.disconnect().catch(() => {});
      this.authenticated = false;
      this.user = null;
      this.tasks = [];
      this.projects = [];
      this.workspaces = [];
      this.composerWorkspaceId = "";
      this.composerDraftKey++;
      this.schedules = [];
      this.files = [];
      this.userSkills = [];
      this.installed = [];
      this.connected = [];
      this.favorites = [];
      this.settings = {
        ...structuredClone(defaults),
        theme: this.settings.theme,
        scene: this.settings.scene,
      };
      this.modelConfig = {
        provider: "openai-completions",
        model: "",
        baseUrl: "https://api.openai.com/v1",
        configured: false,
        hasApiKey: false,
        headerNames: [] as string[],
        options: { contextWindow: DEFAULT_CONTEXT_WINDOW, outputLimit: 'auto', maxOutputTokens: 4096, reasoning: false, vision: false, thinkingLevel: "off" },
      };
    },
    async signIn(
      values: {
        email: string;
        password: string;
        name: string;
        inviteToken?: string;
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
      const userId = this.user?.id;
      const [tasks, projects, schedules, files, model, userSkills, workspaces] =
        await Promise.all([
          api<Task[]>("/tasks"),
          api<Project[]>("/projects"),
          api<Schedule[]>("/schedules"),
          api<StoredFile[]>("/files"),
          api("/models"),
          api<Skill[]>("/skills"),
          api<Workspace[]>("/workspaces"),
        ]);
      if (!this.authenticated || this.user?.id !== userId) return;
      this.tasks = tasks;
      this.projects = projects;
      this.setWorkspaces(workspaces);
      this.schedules = schedules;
      this.files = files;
      this.modelConfig = model;
      this.settings.model = model.model || "配置模型";
      this.userSkills = userSkills;
      this.installed = userSkills.filter((s) => s.enabled).map((s) => s.name);
      this.connectionError = "";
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
        }
      } catch (error) {
        this.settingsSync = "error";
        this.fail(error);
      }
    },
    async refreshTasks() {
      if (!this.authenticated) return;
      const userId = this.user?.id,
        tasks = await api<Task[]>("/tasks");
      if (!this.authenticated || this.user?.id !== userId) return;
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
    notify(message: string) {
      clearTimeout(this.toastTimer);
      this.toast = message;
      this.toastTimer = setTimeout(() => {
        this.toast = "";
      }, 4500);
    },
    fail(error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        this.clearAccount();
        this.requestLogin();
      }
      this.notify(error instanceof Error ? error.message : "操作失败，请重试");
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
      const i = this.tasks.findIndex((t) => t.id === task.id);
      if (i < 0) this.tasks.unshift(task);
      else this.tasks[i] = { ...this.tasks[i], ...task };
    },
    async createTask(
      prompt: string,
      projectId?: string,
      fileIds: string[] = [],
      options: { workspaceId?: string; permissionMode?: PermissionMode } = {},
    ) {
      const userId = this.user?.id;
      const workspaceId = options.workspaceId || this.workspaces.find(space => space.is_default)?.id;
      const workspace = this.workspaces.find(space => space.id === workspaceId);
      if (workspaceId && !workspace) throw new Error("所选工作空间不可用，请重新选择");
      const issue = workspaceIssue(workspace);
      if (issue) throw new Error(issue);
      const task = await post<Task>("/tasks", {
        prompt,
        projectId,
        fileIds,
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
    startNewChat(workspaceId: string) {
      if (!this.requireLogin()) return false;
      const workspace = this.workspaces.find(space => space.id === workspaceId);
      if (!workspace || !canUseWorkspace(workspace)) {
        this.notify("该工作空间不可用，请重新选择");
        return false;
      }
      this.setComposerWorkspace(workspaceId);
      this.composerDraftKey++;
      this.mobileNavOpen = false;
      return true;
    },
    setComposerWorkspace(id: string) {
      this.composerWorkspaceId = id;
      if (this.user) try { localStorage.setItem("zelos-workspace-" + this.user.id, id); } catch {}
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
          const template = [...experts, ...skills].find((s) => s.name === name);
          const skill = await post<Skill>("/skills", {
            name,
            instructions: instructions || template?.description || name,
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
  },
});
