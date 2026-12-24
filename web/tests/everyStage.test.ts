/** `npm run lint`: every stage runs, and the run fails when any of them does. */

import { describe, expect, it } from 'vitest'

import webPackage from '../package.json' with { type: 'json' }
import { runStages } from './everyStage.ts'

/** Runs `stages`, each ending with its code of `codes`, 0 when it has none. */
async function run(stages: readonly string[], codes: Record<string, number> = {}) {
  const started: string[] = []
  const said: string[] = []
  const code = await runStages(stages, {
    npmRun: (words) => {
      started.push(words.join(' '))
      return Promise.resolve(codes[words[0] ?? ''] ?? 0)
    },
    write: (text) => said.push(text),
  })
  return { code, said: said.join(''), started }
}

describe('the stages of a check', () => {
  const stages = ['format', 'css', 'js -- --no-cache']

  it('all run after two of them failed, and the run fails and names both', async () => {
    const { code, said, started } = await run(stages, { format: 2, js: 1 })
    expect(started).toEqual(stages)
    expect(code).toBe(2)
    expect(said).toBe('Failed stages, 2 of 3: format (exit 2), js (exit 1)\n')
  })

  it('fail the run when the last alone does', async () => {
    expect(await run(stages, { js: 1 })).toMatchObject({ code: 1, started: stages })
  })

  it('pass in silence', async () => {
    expect(await run(stages)).toEqual({ code: 0, said: '', started: stages })
  })
})

it('lint hands over its whole set of stages', () => {
  const { lint } = webPackage.scripts
  expect(lint).toBe(
    'node tests/everyStage.ts lint:format lint:css lint:types "lint:js -- --no-cache"',
  )
})
