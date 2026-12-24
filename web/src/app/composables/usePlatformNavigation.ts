/**
 * The URL is the state, and this is the only thing that writes it.
 *
 * Every navigation goes through `writeRoute`, which clears the two failure flags
 * once it has moved — a route that resolved is proof the last one's failure is over.
 * Back, forward and any navigation the shell did not start land in `applyLocation`.
 *
 * A clean entry — "/" with no query, which is how both the desktop shell and a
 * bookmark arrive — is not a failure. It waits for the context read model to say
 * where the operator was, which `usePlatformEntryRestore` then writes.
 */

import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { isNavigationFailure, NavigationFailureType } from 'vue-router'

import { useEventListener } from '@vueuse/core'

import { router } from '@/app/router.ts'

import { decisionsAcrossScopes } from '@/pages/decisions/utils/decisionsView.ts'
import { lookAcrossScopes } from '@/pages/planning/composables/usePlanningChainScope.ts'
import { settingsAcrossScopes } from '@/pages/settings/utils/settingsSections.ts'
import { volumesAcrossScopes } from '@/pages/volumes/utils/volumesView.ts'

import { requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'

import { analyticsAcrossScopes } from '@/shared/api/analyticsAddress.ts'
import { documentPageAddress } from '@/shared/api/documentPage.ts'
import type { DocumentPageAddress } from '@/shared/api/documentPage.ts'
import type { ModuleId } from '@/shared/api/platformModuleContract.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import {
  isPlatformRouteUnavailable,
  resolvePlatformRoute,
  serializePlatformRoute,
  settledRoute,
  withoutQuestionReveal,
  withoutQuestionsAsk,
  workItemLinkText,
} from '@/shared/api/platformRoute.ts'
import type {
  OperatingScope,
  PlatformRoute,
  PlatformRouteResolution,
  PlatformRouteUnavailable,
} from '@/shared/api/platformRoute.ts'
import { secureFetch } from '@/shared/api/secureFetch.ts'

export const DEFAULT_ROUTE: PlatformRoute = { module_id: 'planning', scope: { kind: 'global' } }
const CLEAN_ENTRY_PATHS = new Set(['/', '/index.html'])
/**
 * What a module keeps of its route state when the scope changes. The module knows which of
 * its keys those are; the shell knows only whom to ask.
 */
const STATE_ACROSS_SCOPES = new Map<ModuleId, typeof lookAcrossScopes>([
  ['planning', lookAcrossScopes],
  ['settings', settingsAcrossScopes],
  ['analytics', analyticsAcrossScopes],
  ['decisions', decisionsAcrossScopes],
  ['volumes', volumesAcrossScopes],
])

/**
 * "/" with no query, which is how both the desktop shell and a bookmark arrive.
 *
 * Not a failure: the shell waits for the context read model to say where the
 * operator was rather than reporting a URL it can parse perfectly well.
 */
function isCleanEntry(): boolean {
  const current = router.currentRoute.value
  return CLEAN_ENTRY_PATHS.has(current.path) && !current.fullPath.includes('?')
}

/** What identifies the item a route opens, as a value two routes can be compared by. */
const entityKey = (route: PlatformRoute) => JSON.stringify(route.entity ?? null)

/** What a readable address lost on the way in: its module state, or its whole query. */
export type DroppedRoutePart = 'query' | 'state'

/**
 * Read the address, giving up the least that makes it readable.
 *
 * A path names a module and a scope; the query only says how that module is
 * looked at. A query that does not read — a hand-edited `state`, a link cut
 * short — used to block the whole module behind «invalid URL». Now the state
 * is dropped first, then the whole query, and the module opens; only a path
 * that names nothing fails.
 */
function readLocation(url: URL): {
  dropped: DroppedRoutePart | null
  resolved: PlatformRoute | PlatformRouteUnavailable
} {
  try {
    return { dropped: null, resolved: resolvePlatformRoute(url) }
  } catch (error) {
    const attempts: [DroppedRoutePart, URL][] = []
    if (url.searchParams.has('state')) {
      const withoutState = new URL(url)
      withoutState.searchParams.delete('state')
      attempts.push(['state', withoutState])
    }
    if (url.search || url.hash) attempts.push(['query', new URL(url.pathname, url.origin)])
    for (const [dropped, attempt] of attempts) {
      try {
        return { dropped, resolved: resolvePlatformRoute(attempt) }
      } catch {
        // The next attempt gives up more of the address.
      }
    }
    throw error
  }
}

export function usePlatformNavigation(
  notFoundMessage: () => string,
  dropped: (part: DroppedRoutePart) => void = () => {},
) {
  const route = ref<PlatformRoute>(DEFAULT_ROUTE)
  const routeUnavailable = ref<PlatformRouteUnavailable | null>(null)
  const routeFailure = ref('')
  /** The text of a work item address the server did not redirect, or null on any other. */
  const workItemLink = ref<string | null>(null)
  /** The document a `/doc` address names, or null on any other: the page is then only that. */
  const documentPage = shallowRef<DocumentPageAddress | null>(null)
  const entryRestorePending = ref(false)
  const pendingSession = ref('')
  /** How many times the desktop app has asked for «Needs my answer» while the page is up. */
  const questionsAsked = ref(0)
  /**
   * The card an address asked to be taken to the waiting question of, until that card has
   * taken the order. It is one order and not a place to be in: a move refused, or any other
   * card opened first, ends it, so an ordinary opening later on scrolls nowhere. The route
   * may stand on this card already, and then only this moves, as nothing in the address does.
   */
  // Two moves can target the same entity. Only the move carrying this order
  // may cancel it if its leave check is refused.
  const askedCard = shallowRef<{ request: string | null; route: PlatformRoute } | null>(null)
  // A raw /open link has no entity until the panel finds its card. The order
  // is removed from history immediately and belongs to that panel's reference.
  let questionLink: { reference: string; request: string | null } | null = null
  // False means no order, true preserves the old newest-question link, a UUID targets one request.
  const cardQuestionAsked = computed(() => {
    const ask = askedCard.value
    return ask && entityKey(ask.route) === entityKey(route.value) ? (ask.request ?? true) : false
  })
  function cardQuestionTaken() {
    askedCard.value = null
  }
  /** «Needs my answer» takes the place of the order an address gave a card, if any. */
  function dropCardOrder() {
    questionLink = null
    cardQuestionTaken()
  }
  function askForQuestion(next: PlatformRouteResolution, request: string | null) {
    if (isPlatformRouteUnavailable(next) || next.entity?.kind !== 'work-item') return
    askedCard.value = { route: next, request }
  }
  watch(
    () => entityKey(route.value),
    (now) => {
      if (askedCard.value && entityKey(askedCard.value.route) !== now) cardQuestionTaken()
    },
  )

  // A desktop address may still be resolving while another move or Back takes its place.
  let lookup: AbortController | null = null
  let disposed = false
  function cancelLookup() {
    lookup?.abort()
    lookup = null
  }
  onScopeDispose(() => {
    disposed = true
    cancelLookup()
  })

  // Back and Forward supersede a lookup when they start. A route finishing
  // its leave check may have started before the current desktop address.
  useEventListener(window, 'popstate', cancelLookup)

  function applyLocation() {
    // The window's address and not the router's: the first read comes before the router has
    // read it, and the shell would stand here for a moment, with everything it starts.
    documentPage.value = documentPageAddress(new URL(location.href))
    if (documentPage.value === null) {
      applyShellLocation()
      return
    }
    routeFailure.value = ''
    workItemLink.value = null
    entryRestorePending.value = false
    routeUnavailable.value = null
    route.value = DEFAULT_ROUTE
  }

  /**
   * An order is taken out of the address. That moves it, and the move comes back without it. The
   * order for the questions that wait gives way to the address of their own section.
   */
  function obeyAddressOrder() {
    const address = new URL(router.currentRoute.value.fullPath, location.origin)
    const asks = withoutQuestionsAsk(address) !== null
    const card = withoutQuestionReveal(address)
    const link = workItemLinkText(address.pathname)
    const request = address.searchParams.get('request_id')
    if (questionLink?.reference !== link) questionLink = null
    if (asks) dropCardOrder()
    else if (card !== null && link !== null) questionLink = { reference: link, request }
    else if (card !== null) {
      try {
        askForQuestion(resolvePlatformRoute(new URL(card, location.origin)), request)
      } catch {
        // The shell reads what is left once it is back, and says what it finds.
      }
    }
    const left = asks ? serializePlatformRoute(requestsRoute()) : card
    if (left !== null) void router.replace(left)
    return left !== null
  }

  function applyShellLocation() {
    if (obeyAddressOrder()) return
    routeFailure.value = ''
    workItemLink.value = workItemLinkText(router.currentRoute.value.path)
    if (workItemLink.value !== null) {
      entryRestorePending.value = false
      routeUnavailable.value = null
      route.value = DEFAULT_ROUTE
      return
    }
    if (isCleanEntry()) {
      // Desktop and browser entries land on "/": restore the last server-side
      // route once the context read model arrives instead of failing the URL.
      entryRestorePending.value = true
      routeUnavailable.value = null
      route.value = DEFAULT_ROUTE
      return
    }
    entryRestorePending.value = false
    try {
      const { dropped: lost, resolved } = readLocation(
        new URL(router.currentRoute.value.fullPath, location.origin),
      )
      if (lost !== null) {
        dropped(lost)
        if (!isPlatformRouteUnavailable(resolved))
          void router.replace(serializePlatformRoute(settledRoute(resolved)))
      }
      if (isPlatformRouteUnavailable(resolved)) {
        routeUnavailable.value = resolved
        route.value = { module_id: 'planning', scope: resolved.input_scope }
      } else {
        routeUnavailable.value = null
        const recovered = settledRoute(resolved)
        if (recovered === resolved) {
          route.value = resolved
        } else {
          pendingSession.value =
            resolved.entity?.kind === 'session' ? resolved.entity.session_id : ''
          route.value = recovered
          void router.replace(serializePlatformRoute(route.value))
        }
      }
    } catch {
      routeUnavailable.value = null
      routeFailure.value = notFoundMessage()
      route.value = DEFAULT_ROUTE
    }
  }

  applyLocation()

  const activeModule = computed(() => route.value.module_id)
  const operatingScope = computed(() => route.value.scope)
  const routeBlocked = computed(
    () =>
      documentPage.value !== null ||
      workItemLink.value !== null ||
      Boolean(routeFailure.value || routeUnavailable.value),
  )

  /**
   * The route moves once the router has agreed to move. Writing it first
   * unmounted an open item before the leave guard could ask about its draft;
   * a move the guard refused, or a newer one overtook, leaves it as it was.
   */
  async function navigate(
    asked: PlatformRoute,
    mode: 'push' | 'replace' = 'push',
    onRefused?: () => void,
  ) {
    const next = settledRoute(asked)
    const href = serializePlatformRoute(next)
    const failure = await (mode === 'push' ? router.push(href) : router.replace(href))
    if (
      isNavigationFailure(failure, NavigationFailureType.aborted) ||
      isNavigationFailure(failure, NavigationFailureType.cancelled)
    ) {
      if (askedCard.value?.route === asked) cardQuestionTaken()
      onRefused?.()
      return
    }
    routeFailure.value = ''
    routeUnavailable.value = null
    workItemLink.value = null
    documentPage.value = null
    route.value = next
  }

  // A desktop redirect and the move it starts can both await an answer.
  // Keep the latest explicit move separate from automatic entry restoration.
  let moving: Promise<unknown> = Promise.resolve()
  function writeRoute(
    next: PlatformRoute,
    mode: 'push' | 'replace' = 'push',
    onRefused?: () => void,
  ) {
    cancelLookup()
    moving = navigate(next, mode, onRefused)
  }

  /** A fallback result completes the same address. Wait for a newer choice,
   * including its leave check. If refused, the old address still needs its card. */
  async function openLinkedCard(next: PlatformRoute) {
    const from = workItemLink.value
    let current: Promise<unknown>
    do {
      current = moving
      await current
    } while (current !== moving)
    // The panel keeps the same read when the query alone changes, including
    // when the router removes a fresh question order for that very card.
    if (disposed || from === null || workItemLinkText(router.currentRoute.value.path) !== from)
      return
    if (from === questionLink?.reference) {
      const { request } = questionLink
      questionLink = null
      askForQuestion(next, request)
    }
    await navigate(next, 'replace')
  }

  /** A resize must not supersede an explicit navigation or a desktop lookup.
   * Keep the focused pane without adding a Back step for a change of width. */
  async function alignWorkspace(choose: () => PlatformRoute | undefined) {
    const start = route.value
    const pending = moving
    await pending
    if (disposed || moving !== pending || route.value !== start || routeBlocked.value) return
    const next = choose()
    if (!next) return
    writeRoute(next, 'replace')
    await moving
  }

  /** Take the present address again, ahead of a move still awaiting its leave check: in place,
   * or, given a state, as a new step that carries it. */
  function repeatRoute(state?: Record<string, string>) {
    cancelLookup()
    const { path, query, hash, fullPath } = router.currentRoute.value
    moving = state
      ? router.push({ path, query, hash, force: true, state })
      : router.replace(fullPath)
  }

  function switchModule(moduleId: ModuleId) {
    if (moduleId === 'planning') goHome()
    else writeRoute({ module_id: moduleId, scope: operatingScope.value })
  }

  /**
   * A module's place in another scope, with what the module says goes along when the
   * operator is already in it. It starts fresh otherwise: the state is the module's own.
   */
  function inScope(moduleId: ModuleId, scope: OperatingScope, source = route.value): PlatformRoute {
    const carried =
      source.module_id === moduleId ? STATE_ACROSS_SCOPES.get(moduleId)?.(source.state) : undefined
    return carried && Object.keys(carried).length
      ? { module_id: moduleId, scope, state: carried }
      : { module_id: moduleId, scope }
  }

  function switchScope(scope: OperatingScope) {
    writeRoute(inScope(activeModule.value, scope))
  }

  function goHome() {
    writeRoute(inScope(DEFAULT_ROUTE.module_id, DEFAULT_ROUTE.scope))
  }

  /** A space's work, every project of it, from the page of every space. */
  function openSpace(space: PlanningSpaceRef) {
    writeRoute(inScope('planning', { kind: 'space', space_ref: space }))
  }

  /**
   * A module's new state, in place by default; `push` makes it a new place in the history, for
   * a change Back should return from.
   */
  function updateModuleState(
    state: Record<string, string | number | boolean>,
    mode: 'push' | 'replace' = 'replace',
  ) {
    writeRoute({ ...route.value, state: Object.keys(state).length ? state : undefined }, mode)
  }

  /** Moves to a route asked for from outside, with the order it carries. False if it cannot. */
  function moveToAddress(address: URL) {
    const card = withoutQuestionReveal(address)
    const resolved = resolvePlatformRoute(card === null ? address : new URL(card, address.origin))
    if (isPlatformRouteUnavailable(resolved)) return false
    if (card !== null) askForQuestion(resolved, address.searchParams.get('request_id'))
    writeRoute(resolved)
    return true
  }

  /**
   * A toast knows an item's number and not its route, which only the server can work
   * out. Its redirect says where the card is. An address it does not redirect is left
   * to the shell, which reads it and says what is wrong, as it does on any other load.
   */
  async function followWorkItemAddress(address: URL) {
    lookup = new AbortController()
    const { signal } = lookup
    try {
      // Only a deadline should fall back. The caller's signal still names
      // an address the user superseded, which must not move the page.
      const response = await secureFetch(address, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      })
      if (signal.aborted) return
      if (response.ok && response.redirected && moveToAddress(new URL(response.url))) return
    } catch {
      // The shell asks again below, and says what it finds.
    }
    if (!signal.aborted) await router.push(`${address.pathname}${address.search}`)
  }

  /**
   * A card the desktop app was asked for from outside while this page is up. It is
   * a navigation like any other here, so the leave check asks before a draft goes
   * and the page never reloads. The questions that wait open in the tab of
   * their section, as it was left. The app checks the route's shape first; one this page
   * cannot read leaves it where it is. A document's own window holds no card and does not
   * listen: its saying so would tell the app that the main window's page is ready.
   */
  const desktop = documentPage.value === null ? window.valkamaDesktop : undefined
  desktop?.onOpenRoute?.((href) => {
    if (disposed) return
    cancelLookup()
    try {
      const address = new URL(href, location.origin)
      if (withoutQuestionsAsk(address) !== null) {
        dropCardOrder()
        questionsAsked.value += 1
        return
      }
      const link = workItemLinkText(address.pathname)
      if (link !== null) {
        if (link === questionLink?.reference && withoutQuestionReveal(address) === null)
          questionLink = null
        moving = followWorkItemAddress(address)
        return
      }
      moveToAddress(address)
    } catch {
      // Nothing to show for an address nobody here asked for.
    }
  })

  // Back, forward and any navigation the shell did not initiate land here.
  watch(() => router.currentRoute.value.fullPath, applyLocation)

  return {
    activeModule,
    alignWorkspace,
    cardQuestionAsked,
    cardQuestionTaken,
    documentPage,
    entryRestorePending,
    goHome,
    inScope,
    openLinkedCard,
    openSpace,
    operatingScope,
    pendingSession,
    questionsAsked,
    route,
    routeBlocked,
    routeFailure,
    routeUnavailable,
    repeatRoute,
    switchModule,
    switchScope,
    updateModuleState,
    workItemLink,
    writeRoute,
    /** Automatic startup restoration can finish while a desktop address is
     * resolving. Only a new user navigation through writeRoute supersedes it. */
    moveRoute: navigate,
  }
}
