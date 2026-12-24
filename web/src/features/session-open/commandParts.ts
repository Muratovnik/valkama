type Language = 'shell' | 'powershell'
type Kind = 'string' | 'option' | 'operator' | 'comment'
type Part = { text: string; kind?: Kind }

// A command block has already been extracted by its driver. Neither a tool
// description nor a result is a command, even when it contains a shell prompt.
function language(tool: string, text: string): Language | null {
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

/** Whether what a tool was given is a command, to stand behind a prompt. */
export const isCommand = (tool = '') => Boolean(language(tool, ''))

function quoted(text: string, start: number, shell: Language, escape: string) {
  const quote = text[start]
  let i = start + 1
  while (i < text.length) {
    if (text[i] === quote) {
      if (shell !== 'powershell' || text[i + 1] !== quote) return i + 1
      i += 2
    } else i += quote === '"' && text[i] === escape ? 2 : 1
  }
  return text.length
}

const operator = /[|&;=<>]/u
function token(
  text: string,
  start: number,
  shell: Language,
  escape: string,
): [Kind, number] | null {
  const char = text[start]
  if (char === '"' || char === "'") return ['string', quoted(text, start, shell, escape)]
  let i = start + 1
  if (operator.test(char)) {
    while (i < text.length && operator.test(text[i])) i++
    return ['operator', i]
  }
  if (start && !/[\s|&;(<>=]/u.test(text[start - 1])) return null
  if (char === '#') {
    const end = text.indexOf('\n', start)
    return ['comment', end < 0 ? text.length : end]
  }
  if (char !== '-') return null
  if (text[i] === '-') i++
  if (i === text.length || !/[a-z_]/iu.test(text[i])) return null
  while (i < text.length && /[\w-]/u.test(text[i])) i++
  return ['option', i]
}

// One forward pass over the already visible source. The limit bounds DOM
// nodes for a noisy input without shortening the source or its clipboard copy.
export function commandParts(text: string, tool?: string): Part[] {
  const shell = tool && language(tool, text)
  if (!shell) return [{ text }]
  const escape = shell === 'shell' ? '\\' : '\x60'
  const parts: Part[] = []
  let plain = 0
  let i = 0
  while (i < text.length && parts.length < 2048) {
    const match = token(text, i, shell, escape)
    if (!match) {
      i += text[i] === escape ? 2 : 1
      continue
    }
    const [kind, end] = match
    if (plain < i) parts.push({ text: text.slice(plain, i) })
    parts.push({ kind, text: text.slice(i, end) })
    i = end
    plain = end
  }
  if (plain < text.length) parts.push({ text: text.slice(plain) })
  return parts
}
