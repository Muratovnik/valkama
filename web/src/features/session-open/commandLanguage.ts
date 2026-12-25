/**
 * The shell a tool runs its command in, by the tool's name, or null for a tool that runs none.
 * Neither a tool's description nor a result is a command, even one that shows a shell's prompt.
 */
export function commandLanguage(tool = '', text = ''): 'powershell' | 'shell' | null {
  switch (tool.toLowerCase()) {
    case 'powershell':
    case 'pwsh': {
      return 'powershell'
    }
    case 'bash':
    case 'sh':
    case 'zsh': {
      return 'shell'
    }
    case 'exec_command':
    case 'local_shell': {
      return /^(?:pwsh|powershell)(?:\.exe)?\b/iu.test(text.trimStart()) ? 'powershell' : 'shell'
    }
    default: {
      return null
    }
  }
}
