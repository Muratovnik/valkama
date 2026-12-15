/**
 * A report for one space reads the local store. A key, even one
 * with no duplicate in the picker, cannot prove a space belongs to that store.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import AppModuleStage from '@/app/components/AppModuleStage.vue'
import { analyticsView, decisionsView, volumesView } from '@/app/moduleViews.ts'

import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import {
  attachedSpaceRef,
  dataScopeId,
  shellSpaceFor,
  spaceRef,
} from '../browser/planningFixtures.ts'
import { serveUsage } from '../fixtures/analytics.ts'
import { NOW, WORLD } from '../fixtures/analyticsModule.ts'
import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'

vi.mock('@/pages/analytics/composables/useRailReads.ts', () => import('../support/quietRail.ts'))
vi.mock('@/shared/api/analyticsUses.ts', () => ({ reportAnalyticsUse: vi.fn() }))

const away = { ...attachedSpaceRef, space_key: 'AWAY' }
const context: PlatformContextReady = {
  primary: { data_scope_id: dataScopeId, is_writable: true },
  spaces: [
    { ...shellSpaceFor(spaceRef), name: 'Local' },
    { ...shellSpaceFor(attachedSpaceRef), name: 'Archive' },
    { ...shellSpaceFor(away), name: 'Remote' },
  ],
  ui_prefs: null,
}

const reports = {
  analytics: /3\sh/u,
  decisions: /Decided work 1/u,
  volumes: /137/u,
}
type Report = keyof typeof reports

function routeTo(moduleId: Report, space: PlanningSpaceRef) {
  const scope = { kind: 'space' as const, space_ref: space }
  return { scope, route: { module_id: moduleId, scope } }
}

function openReport(
  moduleId: Report,
  space: PlanningSpaceRef,
  source: PlatformContextReady | null,
) {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  const decisions = decisionsDouble(decisionsBack(1, new Date(NOW.getTime() - 60_000)))
  const queries: URL[] = []
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://127.0.0.1')
    queries.push(url)
    if (url.pathname === '/api/planning/decisions')
      return Response.json(decisions.read(url.searchParams))
    if (url.pathname === '/api/analytics/usage')
      return Response.json(serveUsage(WORLD, url.searchParams))
    if (url.pathname === '/api/planning/volumes')
      return Response.json(volumesAnswer({ categories: { ready: 137 } }))
    return new Response('{}', { status: 404 })
  })
  const stage = mount(AppModuleStage, {
    props: {
      activeModule: moduleId,
      context: source,
      locale: 'en',
      moduleTitle: moduleId,
      primaryWriteScopeId: dataScopeId,
      questionAsked: false,
      stateBytes: 2048,
      ...routeTo(moduleId, space),
    },
    global: { plugins: [createAppI18n('en')] },
  })
  return { queries, stage }
}

// A loaded module can start a read in its first frame, even on a direct link.
beforeAll(async () => {
  await Promise.all([analyticsView.load(), decisionsView.load(), volumesView.load()])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe.each(['analytics', 'decisions', 'volumes'] as const)('the source of %s', (moduleId) => {
  it('refuses another store before a first read and removes local data on a switch', async () => {
    const { queries, stage } = openReport(moduleId, attachedSpaceRef, context)
    await flushPromises()
    expect(queries).toHaveLength(0)
    expect(stage.text()).toContain('main store')

    await stage.setProps(routeTo(moduleId, spaceRef))
    await flushPromises()
    const key = moduleId === 'volumes' ? 'space_key' : 'space'
    const primary = queries.filter((url) => url.searchParams.get(key) === 'MAIN')
    expect(primary.length).toBeGreaterThan(0)
    const result = reports[moduleId]
    expect(stage.text()).toMatch(result)

    queries.length = 0
    await stage.setProps(routeTo(moduleId, attachedSpaceRef))
    await flushPromises()
    expect(stage.text()).not.toMatch(result)
    expect(stage.text()).toContain('main store')
    await stage.setProps(routeTo(moduleId, away))
    await flushPromises()
    expect(stage.text()).toContain('main store')
    expect(queries).toHaveLength(0)
    await stage.setProps(routeTo(moduleId, spaceRef))
    await flushPromises()
    expect(stage.text()).toMatch(result)
    stage.unmount()
  })

  it('waits for the store identity even on a direct link to a local space', async () => {
    const { queries, stage } = openReport(moduleId, spaceRef, null)
    await flushPromises()
    expect(queries).toHaveLength(0)
    expect(stage.text()).toContain('Could not verify')
    await stage.setProps({ context: { ...context, spaces: [shellSpaceFor(attachedSpaceRef)] } })
    await flushPromises()
    expect(stage.text()).toContain('This space is unavailable')
    expect(queries).toHaveLength(0)
    await stage.setProps({ context })
    await flushPromises()
    expect(queries.length).toBeGreaterThan(0)
    await stage.setProps({ context: null, contextLoading: true })
    await flushPromises()
    const count = queries.length
    await stage.setProps(routeTo(moduleId, attachedSpaceRef))
    await stage.setProps({ context, contextLoading: false })
    await flushPromises()
    expect(stage.text()).toContain('main store')
    expect(queries).toHaveLength(count)
    stage.unmount()
  })
})
