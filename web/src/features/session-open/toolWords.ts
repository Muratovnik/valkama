export type ToolKind = 'agent' | 'ask' | 'command' | 'edit' | 'other' | 'read' | 'search' | 'web'

const TOOLS: Record<Exclude<ToolKind, 'other'>, readonly string[]> = {
  edit: ['edit', 'write', 'multiedit', 'notebookedit', 'apply_patch', 'write_file'],
  command: ['bash', 'powershell', 'pwsh', 'sh', 'zsh', 'exec', 'exec_command', 'local_shell'],
  read: ['read', 'view', 'view_image', 'read_file', 'ls', 'list', 'list_dir'],
  search: ['grep', 'glob', 'search', 'websearch', 'web_search', 'toolsearch', 'codebase_search'],
  web: ['webfetch', 'web_fetch', 'fetch', 'open_page'],
  agent: ['agent', 'task', 'spawn_agent'],
  ask: ['askuserquestion', 'exitplanmode', 'request_user_input'],
}
const KINDS = new Map(
  Object.entries(TOOLS).flatMap(([kind, names]) => names.map((name) => [name, kind as ToolKind])),
)

/** What a tool does, by the names the clients give theirs. */
export const toolKind = (name = ''): ToolKind => KINDS.get(name.toLowerCase()) ?? 'other'

/** A tool of the Model Context Protocol is named by its server and its own name there. */
function served(name: string) {
  const found = /^mcp__(.+?)__(.+)$/u.exec(name)
  return found ? { server: found[1], tool: found[2] } : null
}
export const toolServer = (name = '') => served(name)?.server ?? ''

/** `mcp__valkama__get_work_item` reads as «valkama · get_work_item». */
export function toolName(name = '') {
  const found = served(name)
  return found ? `${found.server} · ${found.tool}` : name
}
