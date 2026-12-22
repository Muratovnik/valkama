import { expect, it } from 'vitest'

import { oneReadAtATime } from '@/pages/planning/utils/oneReadAtATime.ts'

import { deferred } from './fixtures/workItem.ts'

it('makes one more read for any number asked while one runs, and starts afresh after', async () => {
  const reads: ReturnType<typeof deferred<void>>[] = []
  const ask = oneReadAtATime(() => {
    const read = deferred<void>()
    reads.push(read)
    return read.promise
  })
  const asked = [ask(), ask(), ask()]
  expect(reads).toHaveLength(1)
  reads[0].resolve()
  await expect.poll(() => reads.length).toBe(2)
  reads[1].resolve()
  await Promise.all(asked)
  expect(reads).toHaveLength(2)

  void ask()
  expect(reads).toHaveLength(3)
})
