// Only host-owned read implementations are eligible. MCP annotations are
// untrusted hints and never grant permission or parallel execution by themselves.
const reads = new Set(['read', 'ls', 'find', 'grep', 'read_file', 'search_file', 'list_files', 'view_image',
  'web_search', 'fetch_content', 'get_search_content', 'get_media_job', 'get_task_state', 'get_project_delivery', 'wait_for_agents', 'list_agent_messages', 'mcp_list', 'mcp_describe', 'tool_search', 'read_harness_docs','list_background_tasks','get_background_task','list_assistant_work']);
export const isReadOnlyTool = (name: string) => reads.has(name);

/** Independent reads may overlap. A queued write waits for earlier reads and
 * excludes every later operation until it settles, including after failure. */
export class ToolScheduler {
  private barrier: Promise<unknown> = Promise.resolve();
  private readers = new Set<Promise<unknown>>();
  run<T>(readOnly: boolean, operation: () => Promise<T>): Promise<T> {
    const preceding = readOnly ? this.barrier : Promise.allSettled([this.barrier, ...this.readers]);
    const result = preceding.catch(() => {}).then(operation);
    if (readOnly) {
      this.readers.add(result);
      void result.then(() => this.readers.delete(result), () => this.readers.delete(result));
    } else this.barrier = result.catch(() => {});
    return result;
  }
}
