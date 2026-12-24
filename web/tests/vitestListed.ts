import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Vitest with the files a list names, one a line, after its other arguments:
 *
 *   node tests/vitestListed.ts <list> run --config vitest.config.ts
 *
 * Vitest takes its files from its command line alone, and Windows takes no command line over
 * 32 767 characters, which the absolute paths of some 250 files pass. So `unitFiles.ts` names the
 * list on it, and the files join the arguments here, inside the process Vitest runs in.
 */
const [node = '', , list = '', ...options] = process.argv
const vitest = new URL('../node_modules/vitest/vitest.mjs', import.meta.url)
const files = readFileSync(list, 'utf8').split('\n').filter(Boolean)
process.argv = [node, fileURLToPath(vitest), ...options, ...files]
await import(vitest.href)
