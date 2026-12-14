/**
 * The kind the work model retired for the goal and the stage is no word of the web app: no file
 * of its source or of its tests spells it, in any case, with no exception. Every place it lived —
 * the contract, the address keys, the lanes and frames, the colours, the texts — reads its
 * replacement, and a value of it an old address or a saved view still holds goes by the rule for
 * any value this build does not know, which needs no copy of the word.
 *
 * The word is put together here rather than written, so this file is read like any other.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const WEB = fileURLToPath(new URL('..', import.meta.url))
const RETIRED = new RegExp(['e', 'p', 'i', 'c'].join(''), 'iu')

/** Check the same bytes for the binary marker and the spelling. */
function scan(directory: string): { file: string; retired: boolean }[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return scan(path)
    if (!entry.isFile()) return []
    const bytes = readFileSync(path)
    if (bytes.includes(0)) return []
    return [
      {
        file: relative(WEB, path).replaceAll('\\', '/'),
        retired: RETIRED.test(bytes.toString('utf8')),
      },
    ]
  })
}

const files = ['src', 'tests'].flatMap((part) => scan(join(WEB, part)))

describe('the retired kind of the goal and the stage', () => {
  it('is spelled by no file of the web source or its tests', () => {
    expect(files.length).toBeGreaterThan(1000)
    expect(files.map(({ file }) => file)).toContain('tests/retiredWord.test.ts')
    expect(files.filter(({ retired }) => retired).map(({ file }) => file)).toEqual([])
  })
})
