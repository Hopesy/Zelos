import { Inject, Injectable } from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { Config } from "./config.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { WorkspacesService } from "./workspaces.js";
import { taskWorkspaceRoot } from "./workspace-catalog.js";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
import { workspacePath } from "./workspace.js";
import { compileWorkspaceResources, readWorkspaceResources, resourceSource } from "./workspace-resources.js";
import { SkillPackagesService } from './skill-packages.js';
import { syncLocalSkills } from './local-skills.js';

@Injectable()
export class AgentResources {
  constructor(@Inject(Config) private config: Config, @Inject(Database) private db: Database, @Inject(DeviceExecution) private devices: DeviceExecution, @Inject(WorkspacesService) private workspaces: WorkspacesService,
    @Inject(SkillPackagesService) private packages: SkillPackagesService) {}
  async prepare(task: { id: string; owner_id: string; workspace_id?: string | null }, runId: string, signal: AbortSignal, strict = false, plugins?:{bundles?:import('./workspace-skill-snapshot.js').DiscoveredSkill[];prompts?:any[];diagnostics?:any[]}, snapshot?:Awaited<ReturnType<AgentResources['snapshot']>>) {
    const resources = snapshot || await this.snapshot(task, runId, signal);
    const errors = resources.metadata.diagnostics.filter(item => item.severity !== 'warning');
    if (strict && errors.length) throw Error(errors.map(item => `${item.path}：${item.message}`).join('；'));
    for(const prompt of plugins?.prompts||[]){
      if(!resources.prompts.some(value=>value.name===prompt.name)){
        resources.prompts.push(prompt);resources.metadata.prompts.push({...prompt,content:undefined,source:'user',characters:prompt.content.length,hash:createHash('sha256').update(prompt.content).digest('hex')});
      }
    }
    const skillSnapshot = await this.packages.forTask(task.owner_id, taskWorkspaceRoot(this.config.dataDir, task), runId, [...resources.discoveredSkills,...(plugins?.bundles||[])]);
    const localSkills = resources.metadata.target === 'desktop' ? await syncLocalSkills(skillSnapshot, this.devices, task, runId, signal) : null;
    const skills = await this.db.rows("SELECT name,instructions FROM skills WHERE owner_id=$1 AND enabled=true AND package_files='[]'::jsonb ORDER BY name", [task.owner_id]);
    signal.throwIfAborted();
    const skillVersion = createHash('sha256').update(JSON.stringify([skillSnapshot.bundles.map(({ name, checksum }) => ({ name, checksum })), skills])).digest('hex');
    return { resources, skillSnapshot, localSkills, nativeSkills: localSkills ?? skillSnapshot, skills,
      metadata: { ...resources.metadata, diagnostics: [...resources.metadata.diagnostics, ...skillSnapshot.diagnostics], skillVersion, skills: [
        ...skillSnapshot.bundles.map(bundle => ({ name: bundle.name, description: skillSnapshot.skills.find(skill => skill.name === bundle.name)?.description, checksum: bundle.checksum, files: bundle.files.length, native: true, path: bundle.sourcePath, source: bundle.sourcePath ? resourceSource(bundle.sourcePath) : 'user' })),
        ...skills.map(skill => ({ name: skill.name, native: false })),
      ] },
    };
  }
  async snapshot(task: { id: string; owner_id: string; workspace_id?: string | null }, runId: string, signal?: AbortSignal) {
    const workspace = await requireActiveWorkspace(this.db, task.owner_id, task.workspace_id);
    const desktop = workspace?.execution_target === "desktop";
    const raw = desktop
      ? await this.devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, workspaceId: task.workspace_id!, runId, tool: "workspace_resources", args: {}, deadline: Date.now() + 30000 }, signal)
      : await this.workspaces.withFrozenFiles(task, () => readWorkspaceResources(path => workspacePath(taskWorkspaceRoot(this.config.dataDir, task), path), signal, this.config.localRuntime ? this.config.home : undefined));
    return compileWorkspaceResources(raw, desktop ? "desktop" : "cloud");
  }
}
