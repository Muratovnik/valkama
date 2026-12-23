/**
 * What the shell takes to another scope. The module says what goes along, so the real router
 * and navigation run here on routes a hand cannot make: a card's drawer stands over the
 * scope picker, so a card open at the moment of the move is reached only from here.
 */
import { effectScope } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { usePlatformNavigation } from '@/app/composables/usePlatformNavigation.ts'
import { router } from '@/app/router.ts'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { resolvePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { registerLeaveCheck } from '@/shared/lib/leaveGuard.ts'

import { attachedSpaceRef, spaceScope, workItemRef } from '../browser/planningFixtures.ts'

const other = { kind: 'space' as const, space_ref: attachedSpaceRef }

const looked = { view: 'graph', group: 'goal', query: 'gateway', chain: 'MAIN-264', ready: true }

/** The navigation standing on this route, and what the address says after a move. */
async function standingOn(route: PlatformRoute | string) {
  await router.push(typeof route === 'string' ? route : serializePlatformRoute(route))
  const scope = effectScope()
  const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
  if (!navigation) throw new Error('the navigation did not start')
  const address = () =>
    resolvePlatformRoute(new URL(router.currentRoute.value.fullPath, location.origin))
  return { address, navigation, stop: () => scope.stop() }
}

describe('a change of scope', () => {
  it.each([
    ['choosing a space', (nav: Navigation) => nav.switchScope(other)],
    ['opening a space', (nav: Navigation) => nav.openSpace(attachedSpaceRef)],
  ])('by %s takes the way of looking and leaves the open card and the rest', async (_, move) => {
    const { address, navigation, stop } = await standingOn({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
      state: looked,
    })
    move(navigation)
    await flushPromises()
    expect(address()).toEqual({
      module_id: 'planning',
      scope: other,
      state: { view: 'graph', group: 'goal' },
    })
    stop()
  })

  it('by choosing a project of the same space takes the way of looking as well', async () => {
    const { address, navigation, stop } = await standingOn({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
      state: looked,
    })
    const narrowed = { ...spaceScope, project_ref: { project_id: 'other' } }
    navigation.switchScope(narrowed)
    await flushPromises()
    expect(address()).toEqual({
      module_id: 'planning',
      scope: narrowed,
      state: { view: 'graph', group: 'goal' },
    })
    stop()
  })

  it('going home takes it to all spaces as well', async () => {
    const { address, navigation, stop } = await standingOn({
      module_id: 'planning',
      scope: spaceScope,
      state: looked,
    })
    navigation.goHome()
    await flushPromises()
    expect(address()).toEqual({
      module_id: 'planning',
      scope: { kind: 'global' },
      state: { view: 'graph', group: 'goal' },
    })
    stop()
  })

  it.each(['general', 'alerts', 'accounts', 'prices', 'participation', 'diagnostics'])(
    'keeps only the Settings section %s across stores and all spaces',
    async (section) => {
      const { address, navigation, stop } = await standingOn({
        module_id: 'settings',
        scope: spaceScope,
        state: { section, query: 'quota' },
      })
      for (const scope of [other, { kind: 'global' } as const, spaceScope]) {
        navigation.switchScope(scope)
        await flushPromises()
        expect(address()).toEqual({ module_id: 'settings', scope, state: { section } })
      }
      stop()
    },
  )

  it('takes an address of the quota switch from when General held it to its own tab', async () => {
    const { address, navigation, stop } = await standingOn({
      module_id: 'settings',
      scope: spaceScope,
      state: { section: 'general', query: 'quota-poll' },
    })
    navigation.switchScope(other)
    await flushPromises()
    expect(address()).toEqual({
      module_id: 'settings',
      scope: other,
      state: { section: 'accounts' },
    })
    stop()
  })

  it('starts fresh when recovering an unavailable Settings address', async () => {
    const state = btoa(JSON.stringify({ section: 'participation' }))
    const { navigation, address, stop } = await standingOn(
      `/modules/settings/project/retired?state=${state}`,
    )
    expect(navigation.routeUnavailable.value?.reason).toBe('retired-scope')
    navigation.switchScope(other)
    await flushPromises()
    expect(address()).toEqual({ module_id: 'planning', scope: other })
    expect(navigation.routeBlocked.value).toBe(false)
    stop()
  })

  it('leaves an unknown section and never carries state between modules', async () => {
    const settings = await standingOn({
      module_id: 'settings',
      scope: spaceScope,
      state: { query: 'theme', section: 'unknown' },
    })
    settings.navigation.switchScope({ kind: 'global' })
    await flushPromises()
    expect(settings.address()).toEqual({ module_id: 'settings', scope: { kind: 'global' } })
    settings.stop()

    // Into Planning from another module: its state was never Planning's.
    const fromSettings = await standingOn({
      module_id: 'settings',
      scope: { kind: 'global' },
      state: { view: 'graph' },
    })
    fromSettings.navigation.openSpace(attachedSpaceRef)
    await flushPromises()
    expect(fromSettings.address()).toEqual({ module_id: 'planning', scope: other })
    fromSettings.stop()
  })
})

describe('fitting the focused pane', () => {
  const board: PlatformRoute = { module_id: 'planning', scope: spaceScope }
  const neighbor: PlatformRoute = { module_id: 'planning', scope: other }

  it.each([true, false])('respects the active draft guard (%s)', async (accept) => {
    const { address, navigation, stop } = await standingOn(board)
    const release = registerLeaveCheck(() => Promise.resolve(accept))
    try {
      await navigation.alignWorkspace(() => neighbor)
      expect(address()).toEqual(accept ? neighbor : board)
      expect(navigation.route.value).toEqual(accept ? neighbor : board)
    } finally {
      release()
      stop()
    }
  })

  it('keeps an explicit move that reaches the router while the window folds', async () => {
    const { address, navigation, stop } = await standingOn(board)
    const moving = navigation.alignWorkspace(() => neighbor)
    const settings = { module_id: 'settings', scope: { kind: 'global' } } as const
    navigation.writeRoute(settings)
    await moving
    await flushPromises()
    expect(address()).toEqual(settings)
    stop()
  })
})

type Navigation = ReturnType<typeof usePlatformNavigation>
