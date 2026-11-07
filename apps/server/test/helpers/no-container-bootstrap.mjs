// Local protocol tests use production persistence and HTTP. Container startup
// and recovery are outside these fixtures; each execution test supplies its runner.
import {SandboxService} from '../../dist/sandbox.js';
import {WorkspacesService} from '../../dist/workspaces.js';
import {PluginPackages} from '../../dist/plugin-packages.js';
import {McpService} from '../../dist/mcp.js';
for(const Type of [SandboxService,WorkspacesService,PluginPackages])Type.prototype.onApplicationBootstrap=async()=>{};
McpService.prototype.recoverContainers=async()=>{};
