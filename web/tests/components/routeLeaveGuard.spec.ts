/**
 * The router's half of the draft guard: which moves ask, and what a refused move
 * leaves behind.
 *
 * The real router and the real navigation composable run here; only the
 * surface holding a draft is a registered check, which is the whole interface
 * between them.
 */
import { effectScope, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { usePlatformEntryRestore } from '@/app/composables/usePlatformEntryRestore.ts'
import { usePlatformNavigation } from '@/app/composables/usePlatformNavigation.ts'
import { router } from '@/app/router.ts'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { registerLeaveCheck } from '@/shared/lib/leaveGuard.ts'

import { finderResponse } from '../support/globalFinder.ts'
import { desktopRoutes, foundCard, foundSpace, LINK, pendingLink } from './desktopRouteHost.ts'

const board: PlatformRoute = {
  module_id: 'planning',
  scope: {
    kind: 'space',
    space_ref: { data_scope_id: '123e4567-e89b-42d3-a456-426614174000', space_key: 'MAIN' },
    project_ref: { project_id: 'sample' },
  },
}
const listView: PlatformRoute = { ...board, state: { view: 'list' } }
const settings: PlatformRoute = { module_id: 'settings', scope: { kind: 'global' } }

const card = (reference: string): PlatformRoute => ({
  ...board,
  entity: planningWorkItemEntity({
    space_ref: { data_scope_id: '123e4567-e89b-42d3-a456-426614174000', space_key: 'MAIN' },
    reference,
  }),
})
const redirect = (route: PlatformRoute): Response =>
  Object.defineProperties(new Response(), {
    redirected: { value: true },
    url: { value: new URL(serializePlatformRoute(route), location.origin).href },
  })

let unregister: (() => void) | null = null

function holdLeave(answer: boolean) {
  const check = vi.fn(() => Promise.resolve(answer))
  unregister = registerLeaveCheck(check)
  return check
}

describe('the router leave guard', () => {
  beforeAll(async () => {
    await router.push(serializePlatformRoute(board))
  })
  afterEach(async () => {
    unregister?.()
    unregister = null
    delete window.valkamaDesktop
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

  it.each([false, true])(
    'keeps a startup desktop lookup through restoration unless the user replaces it (explicit: %s)',
    async (explicit) => {
      await router.replace('/')
      const { open, deliver, navigation } = desktopRoutes()
      if (!navigation) throw new Error('missing navigation')
      const modulesSettled = ref(false)
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      scope.run(() =>
        usePlatformEntryRestore({
          route: navigation.route,
          entryRestorePending: navigation.entryRestorePending,
          blocked: navigation.routeBlocked,
          writeRoute: navigation.moveRoute,
          contextReady: ref(null),
          contextState: ref({ interface_version: 'valkama-ui-state', status: 'empty' }),
          defaultRoute: settings,
          modules: ref([]),
          modulesSettled,
        }),
      )
      expect(navigation.entryRestorePending.value).toBe(true)
      open('/open/MAIN-2?in=browser')
      modulesSettled.value = true
      await flushPromises()
      expect(navigation.route.value).toEqual(settings)
      expect(navigation.entryRestorePending.value).toBe(false)
      if (explicit) navigation.writeRoute(board, 'replace')
      deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
      await flushPromises()
      expect(navigation.route.value).toEqual(explicit ? board : card('MAIN-2'))
    },
  )

  it.each(['lookup', 'guard', 'refused'])(
    'keeps a new desktop move over the pending fallback search (%s)',
    async (order) => {
      const { open, deliver, navigation, answer, panel } = await pendingLink()
      let allow!: (accepted: boolean) => void
      const check = holdLeave(true).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            allow = resolve
          }),
      )
      open('/open/MAIN-2?in=browser')
      if (order !== 'lookup') {
        deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
        await flushPromises()
        expect(check).toHaveBeenCalledOnce()
      }
      answer()
      await flushPromises()
      expect(panel.emitted('found')).toHaveLength(1)
      if (order === 'lookup') {
        deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
        await flushPromises()
      }
      expect(check).toHaveBeenCalledOnce()
      allow(order !== 'refused')
      await flushPromises()
      expect(navigation.route.value).toEqual(order === 'refused' ? foundCard : card('MAIN-2'))
      expect(navigation.workItemLink.value).toBeNull()
    },
  )

  it.each([false, true])(
    'follows the panel result without a newer move (retry: %s)',
    async (retry) => {
      const { answer, navigation, panel } = await pendingLink()
      if (retry) {
        answer({}, 503)
        await flushPromises()
        const button = panel.findAll('button').find((control) => control.text() === 'Retry')
        if (!button) throw new Error('missing Retry')
        await button.trigger('click')
      }
      answer()
      await flushPromises()
      expect(navigation.route.value).toEqual(foundCard)
    },
  )

  it.each([
    { order: '&reveal=question', ask: true },
    { order: '&reveal=question&reveal=question', ask: false },
  ])(
    'passes a single question order to the card after fallback ($order)',
    async ({ order, ask }) => {
      const { answer, navigation } = await pendingLink(order)
      answer()
      await flushPromises()
      expect(navigation.route.value).toEqual(foundCard)
      expect(router.currentRoute.value.query.reveal).toBeUndefined()
      expect(navigation.cardQuestionAsked.value).toBe(ask)
      navigation.cardQuestionTaken()
      expect(navigation.cardQuestionAsked.value).toBe(false)
    },
  )

  it('keeps the active search when another link to the same card asks to reveal a question', async () => {
    const { open, deliver, navigation, answer, panel } = await pendingLink()
    open(`${LINK}?in=browser&reveal=question`)
    answer()
    await flushPromises()
    expect(panel.emitted('found')).toHaveLength(1)
    expect(deliver.has(LINK)).toBe(true)
    deliver.get(LINK)?.(new Response(null, { status: 404 }))
    await flushPromises()
    expect(navigation.workItemLink.value).toBeNull()
    expect(navigation.route.value).toEqual(foundCard)
    expect(navigation.cardQuestionAsked.value).toBe(true)
  })

  it('keeps the latest question order when the earlier check for the same card refuses', async () => {
    const { open, navigation } = desktopRoutes()
    const address = serializePlatformRoute(card('MAIN-1'))
    let allow!: (accepted: boolean) => void
    const check = holdLeave(true).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          allow = resolve
        }),
    )
    open(address)
    await flushPromises()
    open(`${address}&reveal=question`)
    await flushPromises()
    expect(check).toHaveBeenCalledTimes(2)
    expect(navigation?.cardQuestionAsked.value).toBe(true)
    allow(false)
    await flushPromises()
    expect(navigation?.route.value).toEqual(card('MAIN-1'))
    expect(navigation?.cardQuestionAsked.value).toBe(true)
  })

  it.each(['questions', 'plain'])(
    'does not replay the earlier question after choosing %s',
    async (choice) => {
      const { open, deliver, navigation, answer } = await pendingLink('&reveal=question')
      if (choice === 'questions') open('/modules/planning/global?panel=questions')
      else {
        open(`${LINK}?in=browser`)
        expect(deliver.has(LINK)).toBe(true)
        deliver.get(LINK)?.(new Response(null, { status: 404 }))
      }
      await flushPromises()
      answer()
      await flushPromises()
      expect(navigation.questionsAsked.value).toBe(choice === 'questions' ? 1 : 0)
      expect(navigation.route.value).toEqual(foundCard)
      expect(navigation.cardQuestionAsked.value).toBe(false)
    },
  )

  it('lets an explicit panel choice replace a desktop lookup', async () => {
    const { open, deliver, answer, panel, navigation } = await pendingLink()
    answer({ ...finderResponse('TASK-7'), items: [] })
    await flushPromises()
    open('/open/MAIN-2?in=browser')
    const button = panel.findAll('button').find((control) => control.text() === 'Open space TASK')
    if (!button) throw new Error('no space choice')
    await button.trigger('click')
    deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
    await flushPromises()
    expect(navigation.route.value).toEqual(foundSpace)
  })

  it.each([false, true])(
    'falls back after the redirect deadline unless superseded (%s)',
    async (superseded) => {
      const deadline = new AbortController()
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
      onTestFinished(() => timeout.mockRestore())
      const { open, navigation } = desktopRoutes()
      const aborted = vi.fn()
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(
          (_, init) =>
            new Promise((_, reject) => {
              init?.signal?.addEventListener('abort', () => {
                aborted()
                reject(new DOMException('aborted', 'AbortError'))
              })
            }),
        ),
      )
      open(`${LINK}?in=browser`)
      expect(timeout).toHaveBeenCalledWith(15_000)
      if (superseded) navigation?.writeRoute(settings)
      deadline.abort()
      await flushPromises()
      expect(aborted).toHaveBeenCalledOnce()
      expect(navigation?.workItemLink.value).toBe(superseded ? null : 'TASK-7')
      if (superseded) expect(navigation?.route.value).toEqual(settings)
    },
  )

  it.each(['settings', 'redirect'])(
    'keeps the newer lookup when the earlier %s guard finishes first',
    async (first) => {
      const { open, deliver, navigation } = desktopRoutes()
      let allow!: (value: boolean) => void
      const check = holdLeave(true).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            allow = resolve
          }),
      )
      if (first === 'settings') open(serializePlatformRoute(settings))
      else {
        open('/open/MAIN-1?in=browser')
        deliver.get('/open/MAIN-1')?.(redirect(card('MAIN-1')))
      }
      await flushPromises()
      expect(check).toHaveBeenCalledOnce()
      open('/open/MAIN-2?in=browser')
      allow(true)
      await flushPromises()
      expect(navigation?.route.value).toEqual(first === 'settings' ? settings : card('MAIN-1'))
      deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
      await flushPromises()
      expect(navigation?.route.value).toEqual(card('MAIN-2'))
      expect(check).toHaveBeenCalledTimes(2)
    },
  )

  it('keeps the newer card if its lookup finishes before the earlier guard', async () => {
    const { open, deliver, navigation } = desktopRoutes()
    let allow!: (value: boolean) => void
    const check = holdLeave(true).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          allow = resolve
        }),
    )
    open(serializePlatformRoute(settings))
    await flushPromises()
    open('/open/MAIN-2?in=browser')
    deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
    await flushPromises()
    expect(check).toHaveBeenCalledTimes(2)
    allow(true)
    await flushPromises()
    expect(navigation?.route.value).toEqual(card('MAIN-2'))
  })

  it.each(['history', 'dispose'])(
    'discards a lookup on %s without waiting for a route change',
    async (move) => {
      const { open, deliver, dispose } = desktopRoutes()
      open('/open/MAIN-1?in=browser')
      if (move === 'history')
        window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
      else dispose()
      deliver.get('/open/MAIN-1')?.(redirect(card('MAIN-1')))
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(board))
    },
  )

  it.each(['redirect', 'failure'])(
    'ignores a late %s after the next desktop address',
    async (outcome) => {
      const { open, deliver, navigation } = desktopRoutes()
      const check = holdLeave(true)
      open('/open/MAIN-1?in=browser')
      open('/open/MAIN-2?in=browser')
      expect([...deliver.keys()]).toEqual(['/open/MAIN-1', '/open/MAIN-2'])
      deliver.get('/open/MAIN-2')?.(redirect(card('MAIN-2')))
      await flushPromises()
      expect(navigation?.route.value).toEqual(card('MAIN-2'))
      deliver.get('/open/MAIN-1')?.(
        outcome === 'redirect' ? redirect(card('MAIN-1')) : new Response(null, { status: 404 }),
      )
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(serializePlatformRoute(card('MAIN-2')))
      expect(navigation?.workItemLink.value).toBeNull()
      expect(check).toHaveBeenCalledTimes(1)
    },
  )

  it('keeps a refused draft and never follows an older lookup after the panel opens', async () => {
    let reply!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          reply = resolve
        }),
    )
    let open!: (route: string) => void
    window.valkamaDesktop = {
      onOpenRoute: (listener) => {
        open = listener
      },
    }
    const check = holdLeave(false)
    const scope = effectScope()
    const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
    try {
      open(serializePlatformRoute(settings))
      await flushPromises()
      expect(check).toHaveBeenCalledTimes(1)
      expect(navigation?.route.value).toEqual(board)
      open('/open/MAIN-1?in=browser')
      open('/modules/planning/global?panel=questions')
      reply(new Response(null, { status: 404 }))
      await flushPromises()
      expect(navigation?.questionsAsked.value).toBe(1)
      expect(navigation?.route.value).toEqual(board)
      expect(check).toHaveBeenCalledTimes(1)
    } finally {
      scope.stop()
    }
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
})
