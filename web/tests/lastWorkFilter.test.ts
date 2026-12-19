import assert from 'node:assert/strict'

import { Storage } from 'happy-dom'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { rememberWorkFilter, restoreWorkFilter } from '@/pages/planning/utils/lastWorkFilter.ts'

import { moduleRegistrations } from './support/moduleRegistrations.ts'
import { present } from './support/present.ts'

const alpha = { data_scope_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', space_key: 'ALPHA' }
beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const manifest = present(
  moduleRegistrations()
    .map((item) => item.manifest)
    .find((item) => item.module_id === 'planning'),
  'planning manifest',
)
const scope = { kind: 'space' as const, space_ref: alpha }
const board = { module_id: 'planning' as const, scope }
const restore = () => restoreWorkFilter(board, manifest).route.state

test('only visible layout choices survive entry and opening a card or chain does not replace them', () => {
  const state = { view: 'list', query: 'narrow', group: 'project', sort: 'created', desc: true }
  rememberWorkFilter({ ...board, state }, manifest)
  rememberWorkFilter(
    { ...board, entity: { kind: 'work-item', resource_id: 'opaque-resource' } },
    manifest,
  )
  rememberWorkFilter({ ...board, state: { chain: 'EX-11' } }, manifest)
  assert.deepEqual(restore(), state)
  const direct = { ...board, state: { ready: true } }
  assert.deepEqual(restoreWorkFilter(direct, manifest).route, direct)
  rememberWorkFilter({ ...board, state: { ...state, group: 'stage' } }, manifest)
  assert.deepEqual(restore(), {
    view: 'list',
    query: 'narrow',
    sort: 'created',
    desc: true,
  })
  rememberWorkFilter({ ...board, state: { ...state, view: 'graph' } }, manifest)
  assert.deepEqual(restore(), {
    view: 'graph',
    query: 'narrow',
  })
})

test('old filter-only slots still work but an obsolete layout cannot hide tasks', () => {
  const key = `valkama.work-filter.v1:${JSON.stringify([alpha.data_scope_id, alpha.space_key, null])}`
  localStorage.setItem(key, 'list')
  localStorage.setItem(`${key}:list`, '{"query":"legacy"}')
  assert.deepEqual(restore(), {
    view: 'list',
    query: 'legacy',
  })
  for (const stale of [
    { sort: 'removed' },
    { group: 'stage' },
    { desc: 'true' },
    { chain: 'EX-11' },
  ]) {
    localStorage.setItem(`${key}:list`, JSON.stringify({ query: 'narrow', ...stale }))
    assert.equal(restore(), undefined)
  }
})

test('when storage is unavailable, the current selection remains usable', () => {
  const direct = { ...board, state: { query: 'current' } }
  vi.stubGlobal('localStorage', {
    getItem() {
      throw new Error('denied')
    },
    setItem() {
      throw new Error('full')
    },
  })
  rememberWorkFilter(direct, manifest)
  assert.deepEqual(restoreWorkFilter(direct, manifest), { route: direct })
  assert.deepEqual(restoreWorkFilter(board, manifest), { route: board })
})
