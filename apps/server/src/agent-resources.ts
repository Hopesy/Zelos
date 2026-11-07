import { storage } from './storage.js';
import { mkdir } from 'node:fs/promises';
import { Inject, Injectable } from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { relative, posix, join } from 'node:path';
import { Config } from "./config.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { WorkspacesService } from "./workspaces.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
import { workspacePath } from "./workspace.js";
import { compileWorkspaceResources, readWorkspaceResources, resourceSource } from "./workspace-resources.js";
import { SkillPackagesService } from './skill-packages.js';
import { syncLocalSkills, skillPrompt } from './local-skills.js';
import { sceneExecutionContext, type SceneContext } from './task-scenes.js';
import { isolatedSubtask, type SubtaskScope } from './subtask-workspace.js';
import { ServiceResources } from './service-resources.js';

@Injectable()
export class AgentResources {
  constructor(@Inject(Config) private config: Config, @Inject(Database) private db: Database, @Inject(DeviceExecution) private devices: DeviceExecution, @Inject(WorkspacesService) private workspaces: WorkspacesService,
    @Inject(SkillPackagesService) private packages: SkillPackagesService,@Inject(ServiceResources) private serviceResources:ServiceResources) {}
  async prepare(task: { id: string; owner_id: string; workspace_id?: string | null; scene_context?: SceneContext | null }, runId: string, signal: AbortSignal, strict = false, plugins?:{bundles?:import('./workspace-skill-snapshot.js').DiscoveredSkill[];prompts?:any[];diagnostics?:any[]}, snapshot?:Awaited<ReturnType<AgentResources['snapshot']>>) {
    const resources = snapshot || await this.snapshot(task, runId, signal);
    const bound=await this.serviceResources.task(task.owner_id,task.id);
    if(bound)await this.serviceResources.assertAuthorized(task.owner_id,task.id);
    const errors = resources.metadata.diagnostics.filter(item => item.severity !== 'warning');
    if (strict && errors.length) throw Error(errors.map(item => `${item.path}：${item.message}`).join('；'));
    for(const prompt of plugins?.prompts||[]){
      if(!resources.prompts.some(value=>value.name===prompt.name)){
        resources.prompts.push(prompt);resources.metadata.prompts.push({...prompt,content:undefined,source:'user',characters:prompt.content.length,hash:createHash('sha256').update(prompt.content).digest('hex')});
      }
    }
    const root = taskWorkspaceRoot(this.config.dataDir, task), required = task.scene_context?.requiredSkills || [];
    const roleSkills:string[]=(task as any).subtask_spec?.agentDefinition?.skills||[];
    const choices = (task as any).agent_state?.resourceChoices || [];
    const command = /^\/skill:([a-z0-9-]+)(?=\s|$)/.exec((task as any).prompt || '')?.[1];
    const selected = [...(task.scene_context?.skills || []), ...roleSkills, ...choices.filter((value:any)=>value.kind==='skill').map((value:any)=>value.name), ...(command?[command]:[])];
    const skillSnapshot = await this.packages.forTask(task.owner_id, root, runId, [...resources.discoveredSkills,...(bound?[]:plugins?.bundles||[])], required, selected, !task.scene_context?.provider,!!bound);
    const localSkills = resources.metadata.target === 'desktop' ? await syncLocalSkills(skillSnapshot, this.devices, task, runId, signal) : null;
    const skills = bound?[]:(await this.db.rows("SELECT name,instructions FROM skills WHERE owner_id=$1 AND enabled=true AND package_files='[]'::jsonb AND package_path IS NULL ORDER BY name", [task.owner_id])).filter(skill => !required.includes(skill.name));
    const nativeSkills = localSkills ?? skillSnapshot;
    const sceneBlocks = [...new Set([...required,...roleSkills])].map(name => {
      const skill = nativeSkills.skills.find(value => value.name === name);
      const bundle = skillSnapshot.bundles.find(value => value.name === name);
      const file = bundle?.files.find(value => value.path === (bundle.entryPath || 'SKILL.md'));
      if (!skill || !file) throw Error(`场景必需技能 ${name} 未就绪`);
      const filePath = localSkills ? skill.filePath : relative(root, skill.filePath).replaceAll('\\', '/');
      return skillPrompt({ ...skill, filePath, baseDir: localSkills ? skill.baseDir : posix.dirname(filePath) }, Buffer.from(file.data, 'base64').toString('utf8'));
    });
    const scenePrompt = [sceneExecutionContext(task.scene_context, [...skills, ...nativeSkills.skills].map(skill => skill.name)), ...sceneBlocks].filter(Boolean).join('\n\n');
    signal.throwIfAborted();
    const skillVersion = createHash('sha256').update(JSON.stringify([skillSnapshot.bundles.map(({ name, checksum }) => ({ name, checksum })), skills])).digest('hex');
    return { resources, skillSnapshot, localSkills, nativeSkills, skills, scenePrompt,
      metadata: { ...resources.metadata, serviceResources:bound?.metadata, diagnostics: [...resources.metadata.diagnostics, ...skillSnapshot.diagnostics], skillVersion, skills: [
        ...skillSnapshot.bundles.map(bundle => ({ name: bundle.name, description: skillSnapshot.skills.find(skill => skill.name === bundle.name)?.description, checksum: bundle.checksum, files: bundle.files.length, native: true, path: bundle.sourcePath, source: bundle.builtin ? 'builtin' : bundle.sourcePath ? resourceSource(bundle.sourcePath) : 'user' })),
        ...skills.map(skill => ({ name: skill.name, native: false })),
      ] },
    };
  }
  async snapshot(task: SubtaskScope & { id: string; owner_id: string; workspace_id?: string | null }, runId: string, signal?: AbortSignal) {
    const bound=await this.serviceResources.task(task.owner_id,task.id);
    if(bound){signal?.throwIfAborted();await this.serviceResources.assertAuthorized(task.owner_id,task.id);return compileWorkspaceResources(bound.resources,'cloud');}
    const workspace = await requireActiveWorkspace(this.db, task.owner_id, task.workspace_id);
    const desktop = workspace?.execution_target === "desktop";
    const userHome = storage.unified(this.config.dataDir) ? storage.account(this.config.dataDir,task.owner_id) : this.config.localRuntime ? this.config.home : undefined;
    if(userHome)await mkdir(userHome,{recursive:true,mode:0o700});
    const raw = desktop
      ? await this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, workspaceId: task.workspace_id!, runId, tool: "workspace_resources", args: {}, deadline: Date.now() + 30000 }, signal)
      : await this.workspaces.withFrozenFiles(task, () => readWorkspaceResources(path => workspacePath(taskWorkspaceRoot(this.config.dataDir, isolatedSubtask(task)?{...task,id:task.parent_task_id!,subtask_spec:null}:task), path), signal, userHome, undefined, storage.readLayout(this.config.dataDir)?.scope === 'accounts' ? join(userHome!,'.compatibility','.agents') : undefined));
    if(desktop&&!(raw as any)?.executionSettings)throw Error('本机执行器版本较旧，无法加载 hooks、env 和权限配置，请重启更新后的桌面端');
    return compileWorkspaceResources(raw, desktop ? "desktop" : "cloud");
  }
}
