import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { scanUiTree } from '../../scripts/check-ui-system.mjs'

export function scanFixture(relativePath: string, source: string) {
  return scanFixtures({ [relativePath]: source })
}

/** A tree, for the rules that need more than one file to have a subject. */
export function scanFixtures(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'valkama-ui-guard-'))
  try {
    for (const [relativePath, source] of Object.entries(files)) {
      const target = join(root, relativePath)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, source, 'utf8')
    }
    return scanUiTree(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
