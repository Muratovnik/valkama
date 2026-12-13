/**
 * The router's half of the draft guard: which moves ask, and what a refused move
 * leaves behind.
 *
 * The real router and the real navigation composable run here; only the
 * surface holding a draft is a registered check, which is the whole interface
 * between them.
 */
import { effectScope } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { usePlatformNavigation } from '@/app/composables/usePlatformNavigation.ts'
import { router } from '@/app/router.ts'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { registerLeaveCheck } from '@/shared/lib/leaveGuard.ts'

import { deferred } from '../fixtures/workItem.ts'

const space = { data_scope_id: '123e4567-e89b-42d3-a456-426614174000', space_key: 'MAIN' }
const board: PlatformRoute = {
  module_id: 'planning',
  scope: {
    kind: 'space',
    space_ref: space,
    project_ref: { project_id: 'sample' },
  },
}
const listView: PlatformRoute = { ...board, state: { view: 'list' } }
const settings: PlatformRoute = { module_id: 'settings', scope: { kind: 'global' } }

let unregister: (() => void) | null = null

function holdLeave(answer: boolean) {
  const check = vi.fn(() => Promise.resolve(answer))
  unregister = registerLeaveCheck(check)
  return check
}

function desktop() {
  let handOver: ((href: string) => void) | undefined
  vi.stubGlobal('valkamaDesktop', {
    onOpenRoute(listener: (href: string) => void) {
      handOver = listener
    },
  })
  return (href: string) => handOver?.(href)
}

describe('the router leave guard', () => {
  beforeAll(async () => {
    await router.push(serializePlatformRoute(board))
  })
  afterEach(async () => {
    unregister?.()
    unregister = null
    vi.unstubAllGlobals()
    await router.replace(serializePlatformRoute(board))
  })

  it('asks before a move that changes what is open and stays put on a refusal', async () => {
    const check = holdLeave(false)
    const scope = effectScope()
    const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
    navigation?.writeRoute(settings)
    await flushPromises()

    expect(check).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(board))
    // The shell's own route did not move ahead of the router, so the open item
    // was never unmounted while the question stood.
    expect(navigation?.activeModule.value).toBe('planning')
    scope.stop()
  })

  it('moves once the answer is to go', async () => {
    const check = holdLeave(true)
    const scope = effectScope()
    const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
    navigation?.writeRoute(settings)
    await flushPromises()

    expect(check).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(settings))
    expect(navigation?.activeModule.value).toBe('settings')
    scope.stop()
  })

  it('does not ask when only the view state changes, nor when nothing holds a draft', async () => {
    const check = holdLeave(false)
    await router.replace(serializePlatformRoute(listView))
    expect(check).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(listView))

    unregister?.()
    unregister = null
    await router.push(serializePlatformRoute(settings))
    expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(settings))
  })

  it('keeps the second notification when the first finds its card last', async () => {
    const open = desktop()
    const first = deferred<Response>()
    const second = deferred<Response>()
    const fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    vi.stubGlobal('fetch', fetch)
    const scope = effectScope()
    const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
    function card(reference: string) {
      const entity = planningWorkItemEntity({ reference, space_ref: space })
      const path = serializePlatformRoute({ ...board, entity })
      const response = Object.defineProperties(new Response(), {
        redirected: { value: true },
        url: { value: new URL(path, location.origin).href },
      })
      return { entity, path, response }
    }
    try {
      open('/open/MAIN-2?in=browser')
      open('/open/MAIN-3?in=browser')
      expect(fetch).toHaveBeenCalledTimes(2)
      const last = card('MAIN-3')
      second.resolve(last.response)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(last.path)
      first.resolve(card('MAIN-2').response)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(last.path)
      expect(navigation?.route.value.entity).toEqual(last.entity)
      expect(navigation?.workItemLink.value).toBeNull()
    } finally {
      scope.stop()
    }
  })

  it('keeps the newer navigation when a toast lookup fails late', async () => {
    const open = desktop()
    const lookup = deferred<Response>()
    const fetch = vi.fn(() => lookup.promise)
    vi.stubGlobal('fetch', fetch)
    const scope = effectScope()
    const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
    try {
      open('/open/MAIN-2?in=browser')
      expect(fetch).toHaveBeenCalledTimes(1)
      navigation?.writeRoute(settings)
      await flushPromises()
      expect(navigation?.activeModule.value).toBe('settings')

      lookup.resolve(new Response(null, { status: 404 }))
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(settings))
      expect(navigation?.workItemLink.value).toBeNull()
    } finally {
      scope.stop()
    }
  })
})
