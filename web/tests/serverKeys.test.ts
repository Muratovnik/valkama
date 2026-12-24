/**
 * The other way of the server's contract. `serverFixtures.test.ts` refuses a key the server sends
 * and no schema of the web declares; here every key a schema under `src/shared/api` declares is
 * one the server's kept answers carry. A key the server renamed or dropped stays declared as an
 * optional one with nothing left to send it, and the screen reads its absence as a fact.
 *
 * What no kept answer carries yet stands in `support/serverKeysUnread.ts`, held both ways: a key
 * that joins it by a change fails until a scenario of `tests/test_web_contract_fixtures.py`
 * sends it or the change lists it, and one an answer has come to carry comes off.
 *
 * It watches the two makers of a strict shape, `strictObject` and `exactKeys`. The second tells
 * its keys only as it checks a value, so a hand-written validator no answer reaches is not seen.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { expect, it, vi } from 'vitest'

import { FIXTURE_READERS } from './support/serverFixtureReaders.ts'
import { readServerFixture } from './support/serverFixtures.ts'
import { UNREAD_KEYS } from './support/serverKeysUnread.ts'

/** A strict shape as one place in the source makes it: its keys, and those an answer carried. */
interface Shape {
  carried: Set<string>
  keys: Set<string>
  read: boolean
}

const watched = vi.hoisted(() => {
  const shapes = new Map<string, Shape>()
  return {
    shapes,
    /** The line of `src/shared/api` that asked for the shape: `planningModel.ts:263:20`. */
    place(): string {
      const asked = (new Error('place').stack ?? '')
        .split('\n')
        .map((line) => /\/src\/shared\/api\/(\w+\.ts:\d+:\d+)/.exec(line)?.[1] ?? '')
        .find((at) => at !== '' && !/^contract(?:Guards)?\.ts/.test(at))
      if (!asked) throw new Error('a strict shape made outside src/shared/api')
      return asked
    },
    declare(place: string, keys: readonly string[]): Shape {
      const shape = shapes.get(place) ?? { carried: new Set(), keys: new Set(), read: false }
      shapes.set(place, shape)
      for (const key of keys) shape.keys.add(key)
      return shape
    },
    carry(shape: Shape, value: object): void {
      shape.read = true
      for (const key of Object.keys(value)) shape.carried.add(key)
    },
  }
})

vi.mock('@/shared/api/contract.ts', async (original) => {
  const real = await original<typeof import('@/shared/api/contract.ts')>()
  return {
    ...real,
    strictObject: (shape: Parameters<typeof real.strictObject>[0]) => {
      const made = watched.declare(watched.place(), Object.keys(shape))
      // After the shape accepted the value, so a union's refused option carries nothing.
      return real.strictObject(shape).transform((value) => {
        watched.carry(made, value)
        return value
      })
    },
  }
})

vi.mock('@/shared/api/contractGuards.ts', async (original) => {
  const real = await original<typeof import('@/shared/api/contractGuards.ts')>()
  return {
    ...real,
    contractGuards: (invalid: Parameters<typeof real.contractGuards>[0]) => {
      const guards = real.contractGuards(invalid)
      return {
        ...guards,
        exactKeys: (value: Record<string, unknown>, keys: readonly string[], path: string) => {
          guards.exactKeys(value, keys, path)
          watched.carry(watched.declare(watched.place(), keys), value)
        },
      }
    },
  }
})

const api = fileURLToPath(new URL('../src/shared/api/', import.meta.url))
const sources = new Map<string, string[]>()

/** The declaration a place stands in: the nearest one at the margin at or above its line. */
function declaration(file: string, line: number): string {
  const lines = sources.get(file) ?? readFileSync(`${api}${file}`, 'utf8').split('\n')
  sources.set(file, lines)
  const names = lines
    .slice(0, line)
    .map((text) => /^(?:export )?(?:const|function) (\w+)/.exec(text)?.[1])
    .filter((name) => name !== undefined)
  return names.at(-1) ?? 'none'
}

/** What no answer carried, by file and declaration: `*` for a shape no answer reached at all. */
function unread(): Record<string, Record<string, string[]>> {
  const found: Record<string, Record<string, Set<string>>> = {}
  for (const [place, shape] of watched.shapes) {
    const [file = '', line = ''] = place.split(':')
    const missing = shape.read ? [...shape.keys].filter((key) => !shape.carried.has(key)) : ['*']
    if (missing.length === 0) continue
    const names = (found[file] ??= {})
    const keys = (names[declaration(file, Number(line))] ??= new Set())
    for (const key of missing) keys.add(key)
  }
  return Object.fromEntries(
    Object.entries(found).map(([file, names]) => [
      file,
      Object.fromEntries(Object.entries(names).map(([name, keys]) => [name, [...keys].toSorted()])),
    ]),
  )
}

it('every key a schema of the web declares is one a kept answer carries, or is listed', async () => {
  // Every module of the layer, so a schema no fixture is read by is seen as one.
  await Promise.all(Object.values(import.meta.glob('../src/shared/api/*.ts')).map((load) => load()))
  for (const [name, read] of Object.entries(FIXTURE_READERS)) read(readServerFixture(name))
  const read = [...watched.shapes.values()].filter((shape) => shape.read)
  expect(read.length).toBeGreaterThan(200)
  expect(unread()).toEqual(UNREAD_KEYS)
})
