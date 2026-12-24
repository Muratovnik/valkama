/**
 * Every message of the interface is said somewhere. A screen that goes leaves its words behind:
 * nothing breaks, the catalogue is downloaded with them, and the next reader takes them for words
 * the product still says. The oracle is the source, the interface's and the server's, which names
 * the reason of an empty or a refused answer: a message is said when its key is written out, or
 * built from a part that is written out.
 */
import assert from 'node:assert/strict'

import { test } from 'vitest'

import { messages } from '@/shared/i18n/index.ts'

import { catalogValue } from './support/catalog.ts'
import { serverSource, sourceCode, sourceFiles } from './support/source.ts'

/** The keys the source writes out, and what it builds the others of. */
interface Written {
  /** What stands before a value in a template: `requests.kind.` of `requests.kind.${kind}`. */
  heads: string[]
  keys: Set<string>
  /** What stands after a value: `.title` of `${group}.title`. */
  tails: Set<string>
}

const DOTTED = /['"`]([A-Za-z][\w-]*(?:\.[\w-]+)+)['"`]/gu
const HEAD = /`([A-Za-z][\w-]*\.(?:[\w-]+\.)*[\w-]*)\$\{/gu
const TAIL = /\}((?:\.[\w-]+)+)[`$]/gu

/** A constant that holds the beginning of keys, whose name a template then says for it. */
const HOLDS = /const ([A-Za-z]\w*) = '([A-Za-z][\w-]*(?:\.[\w-]+)+)'/gu

/** One file with each such constant put into its templates. */
function filledIn(source: string) {
  let filled = source
  for (const [, name, held] of source.matchAll(HOLDS))
    filled = filled.replaceAll('$' + `{${name}}`, held)
  return filled
}

function readWritten(source: string): Written {
  const all = (pattern: RegExp) => [...source.matchAll(pattern)].map(([, part]) => part)
  return { heads: [...new Set(all(HEAD))], keys: new Set(all(DOTTED)), tails: new Set(all(TAIL)) }
}

/** Whether `key` is written out, or is a written part and a written ending around a value. */
function isSaid(key: string, { heads, keys, tails }: Written) {
  if (keys.has(key) || heads.some((head) => key.startsWith(head))) return true
  const parts = key.split('.')
  return parts.some(
    (_, at) =>
      at > 0 &&
      keys.has(parts.slice(0, at).join('.')) &&
      parts.some((__, end) => end >= at && tails.has(`.${parts.slice(end).join('.')}`)),
  )
}

/** Each message by the object that holds it, which two keys may name, with every key it has. */
function messagesByHolder(catalog: object) {
  const held = new Map<object, Map<string, string[]>>()
  const walk = (node: object, at: string) => {
    for (const [name, value] of Object.entries(node)) {
      const key = at ? `${at}.${name}` : name
      if (typeof value === 'object') {
        walk(value as object, key)
        continue
      }
      const names = held.get(node) ?? new Map<string, string[]>()
      names.set(name, [...(names.get(name) ?? []), key])
      held.set(node, names)
    }
  }
  walk(catalog, '')
  return [...held.values()].flatMap((names) => [...names.values()])
}

const unsaid = (catalog: object, written: Written) =>
  messagesByHolder(catalog)
    .filter((keys) => !keys.some((key) => isSaid(key, written)))
    .map(([key]) => key)

const SOURCE = sourceFiles()
  .filter((file) => !file.includes('/i18n/'))
  .map((file) => filledIn(sourceCode(file)))
  .concat(serverSource())
  .join('\n')

test('the interface says every message it holds', () => {
  assert.deepEqual(unsaid(messages.en, readWritten(SOURCE)), [])
})

/** The group a translation call builds its key in: `requests.kind` of t(`requests.kind.${kind}`). */
const BUILT_IN = /(?<![\w$])(?:\$t|te|tm|t)\(\s*`([A-Za-z][\w-]*(?:\.[\w-]+)*)\.\$\{/gu

test('a key built at run time is built in a group that stands', () => {
  const groups = [...new Set([...SOURCE.matchAll(BUILT_IN)].map(([, group]) => group))]
  assert.ok(groups.length > 100, `the scan found ${groups.length} built keys`)
  const gone = groups.filter((group) => typeof catalogValue(messages.en, group) !== 'object')
  assert.deepEqual(gone, [])
})

/** A translation call whose key begins with a value, which no reading of the source can follow. */
const HEADLESS = /(?<![\w$])(?:\$t|te|tm|t)\(\s*`\$\{[^)]*/gu

test('a key built at run time begins with words, never with a value', () => {
  assert.deepEqual(
    [...SOURCE.matchAll(HEADLESS)].map(([call]) => call),
    [],
  )
})

test('a message is said by its key, by a built one and by the other name of its holder', () => {
  const shared = { open: 'Open' }
  const catalog = {
    list: { kind: { bug: 'Bug' }, title: 'List', old: 'Old' },
    group: { mine: { title: 'Mine', note: 'Note' } },
    card: { lines: shared },
    lines: shared,
  }
  const written = readWritten(
    "t('list.title'); t(`list.kind.${kind}`); const G = 'group.mine'; t(`${G}.title`); t('lines.open')",
  )
  assert.deepEqual(unsaid(catalog, written), ['list.old', 'group.mine.note'])
})
