type CodeKind =
  'added' | 'comment' | 'keyword' | 'name' | 'operator' | 'option' | 'removed' | 'string' | 'value'
export interface CodePart {
  text: string
  kind?: CodeKind
}
type Rule = readonly [kind: CodeKind, form: RegExp]
interface Grammar {
  /** What is passed over whole, so that nothing inside it is read as a token of its own. */
  plain: RegExp
  rules: readonly Rule[]
}

const WORD = /[\w$]+|[\s\S]/uy
const LINE = /[^\n]+|\n/uy
const NUMBER: Rule = ['value', /-?\d[\d._]*(?:e[+-]?\d+)?\b/iuy]
const QUOTED: Rule = ['string', /"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/uy]
const HASH: Rule = ['comment', /(?<=^|\s)#[^\n]*/uy]
const words = (list: string): Rule => [
  'keyword',
  new RegExp(String.raw`(?:${list.replaceAll(' ', '|')})\b`, 'uy'),
]

const JSON_TEXT: Grammar = {
  plain: WORD,
  rules: [
    ['name', /"(?:\\[\s\S]|[^"\\])*"(?=\s*:)/uy],
    ['string', /"(?:\\[\s\S]|[^"\\])*"?/uy],
    NUMBER,
    ['value', /(?:true|false|null)\b/uy],
  ],
}
const DIFF: Grammar = {
  plain: LINE,
  rules: [
    ['comment', /(?<=^|\n)(?:diff --git|index |@@|--- |\+\+\+ )[^\n]*/uy],
    ['added', /(?<=^|\n)\+[^\n]*/uy],
    ['removed', /(?<=^|\n)-[^\n]*/uy],
  ],
}

/** Where a word of a command starts: what stands inside one is a part of it. */
const COMMAND: readonly Rule[] = [
  ['operator', /[|&;=<>]+/uy],
  ['comment', /(?<=^|[\s|&;(<>=])#[^\n]*/uy],
  ['option', /(?<=^|[\s|&;(<>=])--?[a-z_][\w-]*/iuy],
]
const SHELL: Grammar = {
  plain: /\\[\s\S]|\w+|[\s\S]/uy,
  rules: [['string', /"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?/uy], ...COMMAND],
}
const POWERSHELL: Grammar = {
  plain: /`[\s\S]|\w+|[\s\S]/uy,
  rules: [['string', /"(?:`[\s\S]|""|[^"`])*"?|'(?:''|[^'])*'?/uy], ...COMMAND],
}

const BRACED: Grammar = {
  plain: WORD,
  rules: [
    ['comment', /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/uy],
    ['string', /`(?:\\[\s\S]|[^\\`])*`?/uy],
    QUOTED,
    NUMBER,
    words(
      'as async await break case catch class const continue default do else enum export extends false final finally fn for from func function if implements import in instanceof interface let match new null private protected public return static struct super switch this throw true try type typeof undefined using var void while yield',
    ),
  ],
}
const PYTHON: Grammar = {
  plain: WORD,
  rules: [
    ['string', /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/uy],
    HASH,
    QUOTED,
    NUMBER,
    words(
      'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
    ),
  ],
}
const SETTINGS: Grammar = {
  plain: WORD,
  rules: [
    HASH,
    ['name', /(?<=^|\n)[ \t]*(?:- )?[\w."-]+(?=\s*(?:=|:(?:\s|$)))|(?<=^|\n)\[[^\n\]]*\]+/uy],
    QUOTED,
    NUMBER,
    ['value', /(?:true|false|null)\b/uy],
  ],
}
const MARKUP: Grammar = {
  plain: WORD,
  rules: [
    ['comment', /<!--[\s\S]*?(?:-->|$)/uy],
    ['name', /<\/?[a-z][\w.:-]*|\/?>/iuy],
    ['string', /(?<==)"[^"]*"?|(?<==)'[^']*'?/uy],
  ],
}

const GRAMMARS = new Map<string, Grammar>(
  (
    [
      [JSON_TEXT, 'json jsonc json5'],
      [DIFF, 'diff patch'],
      [SHELL, 'sh bash shell zsh console'],
      [POWERSHELL, 'powershell pwsh ps1 ps'],
      [
        BRACED,
        'ts tsx js jsx typescript javascript mjs java c cpp cs csharp go rust rs kotlin css',
      ],
      [PYTHON, 'py python'],
      [SETTINGS, 'yaml yml toml ini'],
      [MARKUP, 'html xml svg vue'],
    ] as const
  ).flatMap(([grammar, names]) => names.split(' ').map((name) => [name, grammar] as const)),
)

/** Bounds the elements a long text is drawn as; what comes after stands in one plain part. */
const MOST = 2048

function match(form: RegExp, text: string, at: number) {
  form.lastIndex = at
  return form.exec(text)?.[0].length ?? 0
}
function tokenAt({ rules }: Grammar, text: string, at: number) {
  for (const [kind, form] of rules) {
    const length = match(form, text, at)
    if (length) return { kind, end: at + length }
  }
  return null
}

/**
 * Code in the parts it is coloured by, for the languages an agent writes in most; a text in any
 * other is one plain part. It reads tokens and not a grammar, so a text cut in the middle or
 * wrong in itself is coloured as far as it goes, and no letter of it is lost or changed.
 */
export function codeParts(text: string, language = ''): CodePart[] {
  const grammar = GRAMMARS.get(language.toLowerCase())
  if (!grammar) return [{ text }]
  const parts: CodePart[] = []
  let plain = 0
  let at = 0
  while (at < text.length && parts.length < MOST) {
    const token = tokenAt(grammar, text, at)
    if (!token) {
      at += match(grammar.plain, text, at) || 1
      continue
    }
    if (plain < at) parts.push({ text: text.slice(plain, at) })
    parts.push({ kind: token.kind, text: text.slice(at, token.end) })
    at = token.end
    plain = at
  }
  if (plain < text.length) parts.push({ text: text.slice(plain) })
  return parts
}
